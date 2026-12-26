#!/usr/bin/env python3
"""A refresh keeps the player's place in the run, and the cheap per-level counters.

Plays the real levels up to the sloth, refreshes, plays on to the count level.
Also: finishing clears the run, the 301 link starts over on the other domain,
direct level links ignore the run.
Usage: python3 scripts/test-run-persist.py [baseUrl]   (default: wrangler dev)
"""
import re
import sys
from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8787').rstrip('/')
LOCAL = 'localhost' in BASE or '127.0.0.1' in BASE
failed = 0
errors = []


def check(label, ok, detail=''):
    global failed
    failed += not ok
    print(f"{'ok  ' if ok else 'FAIL'} {label}{'' if ok else f' {detail}'}", flush=True)


def title(pg):
    return pg.inner_text('#hd').replace('\n', ' ')


def wait_title(pg, text, ms=8000):
    try:
        pg.wait_for_function('t => document.querySelector("#hd")?.textContent.includes(t)', arg=text, timeout=ms)
        return True
    except Exception:
        return False


def stored(pg, key):
    return pg.evaluate('k => JSON.parse(localStorage.getItem(k) || "null")', key)


def on_list(pg):
    try:
        pg.wait_for_function('() => location.pathname === "/levels" && document.querySelector(".grid .tile")',
                             timeout=30000)
        return True
    except Exception:
        return False


def seed(pg, level, extra=None):
    """Put the run on a level the way the page itself stores it, then load it."""
    pg.goto(f'{BASE}/favicon.svg')
    pg.evaluate('([id, x]) => { localStorage.clear(); localStorage.setItem("cp-run", JSON.stringify({id}));'
                'for (const [k, v] of Object.entries(x)) localStorage.setItem(k, JSON.stringify(v)) }',
                [level, extra or {}])
    pg.goto(f'{BASE}/')


def solve_sloth(pg):
    """Move the slider in small steps, slowly enough that the sloth does not coast."""
    return pg.evaluate('''async () => {
      const r = document.getElementById('r6'), rot = document.getElementById('rot');
      for (let v = 0; v <= 1000; v += 5) {
        r.value = v; r.dispatchEvent(new Event('input'));
        await new Promise(ok => setTimeout(ok, 170));
        const a = ((parseFloat(rot.style.transform.slice(7)) % 360) + 360) % 360;
        if (Math.min(a, 360 - a) <= 4) return true;
      }
      return false }''')


def play_to_sloth(pg):
    pg.click('#c1')
    wait_title(pg, 'traffic lights')
    for i in (1, 5, 7):
        pg.click(f'.tile[data-i="{i}"]')
    pg.click('#verify')
    wait_title(pg, 'characters')
    pg.fill('#t3', 'flumph')
    pg.click('#verify')
    wait_title(pg, 'loaves')
    for i in (0, 3, 5, 8):
        pg.click(f'.tile[data-i="{i}"]')
    pg.click('#verify')
    return wait_title(pg, 'upright')


def test_run(pg):
    pg.goto(f'{BASE}/')
    check('a new player starts at level 1', pg.is_visible('#c1'))
    check('play reaches level 5', play_to_sloth(pg), title(pg))
    pg.reload()
    check('refresh stays on level 5', wait_title(pg, 'upright', 3000), pg.inner_text('#card')[:80])
    if 'upright' not in title(pg):
        return
    rem = pg.inner_text('#rem')
    check('refresh keeps the remaining count', re.fullmatch(r'\d+ remaining', rem) is not None, rem)
    check('the sloth can be solved after the refresh', solve_sloth(pg))
    pg.click('#verify')
    check('next is the count level', wait_title(pg, 'How many'), title(pg))
    pg.reload()
    check('refresh stays on the count level', wait_title(pg, 'How many', 3000), title(pg))
    pg.fill('#h13', '5')
    pg.click('#verify')
    check('the count answer 5 is still correct', wait_title(pg, 'Complete the picture'), title(pg))


def test_finish(pg, ctx):
    seed(pg, 'golf', {'cp-lv-audio': {'wrong': 2}})
    check('a stored run on the last level opens it', wait_title(pg, 'hole-in-one', 20000), title(pg))
    if 'hole-in-one' not in title(pg):
        return
    pg.evaluate('window.postMessage({golf: 1, win: 1}, location.origin)')
    pg.wait_for_selector('text=301 Moved Permanently', timeout=45000)
    check('finishing clears the stored run', stored(pg, 'cp-run') is None, stored(pg, 'cp-run'))
    check('finishing clears the level counters', stored(pg, 'cp-lv-audio') is None)
    href = pg.get_attribute('a', 'href')
    check('the 301 goes to the other domain', re.match(r'https://(hypercaptcha|captchapocalypse)\.com/', href or '') and
          href.split('/')[2] != BASE.split('/')[2], href)
    pg.reload()
    check('refresh after finishing opens the list, not level 1', on_list(pg), pg.url)

    # the other domain already holds a half-played run: the 301 must still drop it
    other = href.split('?')[0].rstrip('/')
    if LOCAL:
        ctx.route(f'{other}/**', lambda route: route.fulfill(
            response=route.fetch(url=BASE + route.request.url[len(other):])))
    o = ctx.new_page()
    o.on('pageerror', lambda e: errors.append(str(e)))
    o.goto(f'{other}/favicon.svg')
    o.evaluate('localStorage.setItem("cp-run", JSON.stringify({id: "bees"}))')
    seed(pg, 'golf')
    pg.evaluate('window.postMessage({golf: 1, win: 1}, location.origin)')
    pg.wait_for_selector('text=Click here', timeout=45000)
    pg.click('a')
    check('the 301 shows the checkbox on the other domain', wait_title(pg, 'Confirm', 8000) and pg.is_visible('#c1'), pg.url)
    pg.click('#c1')
    check('ticking it opens the list', on_list(pg), pg.url)
    check('the half-played run there is dropped', stored(pg, 'cp-run') is None, stored(pg, 'cp-run'))
    pg.click('header a.back')
    check('playing again starts at level 1', wait_title(pg, 'Confirm', 8000) and pg.is_visible('#c1'), pg.url)
    check('the start-over mark leaves the address', '?' not in pg.url, pg.url)
    pg.click('#c1')
    wait_title(pg, 'traffic lights')
    pg.reload()
    check('after starting over, a refresh keeps the new place', wait_title(pg, 'traffic lights', 3000), title(pg))
    o.close()


def test_links(pg):
    seed(pg, 'bees')
    pg.goto(f'{BASE}/loaves')
    check('a direct level link opens the level it names', wait_title(pg, 'loaves', 3000), title(pg))
    check('a direct link leaves the run alone', (stored(pg, 'cp-run') or {}).get('id') == 'bees', stored(pg, 'cp-run'))
    pg.goto(f'{BASE}/?verified=1')
    check('?verified=1 loads the run where it was', wait_title(pg, 'bees', 3000), title(pg))
    seed(pg, 'no-such-level')
    check('an unknown stored level still loads a level', pg.is_visible('#card') and pg.inner_text('#card') != '')


def test_counters(pg):
    seed(pg, 'terms')
    pg.click('#tck')
    check('terms: first nag', pg.get_by_text('Please read all the terms of service before accepting.').is_visible())
    pg.reload()
    pg.click('#tck')
    check('terms: the nags carry on after a refresh',
          pg.get_by_text('Please read all of the terms of service.').is_visible(), pg.inner_text('#msg'))

    for _ in range(6):  # a random key is right 1 time in 7: start again then
        seed(pg, 'audio')
        pg.click('#play')
        pg.click('#keys button[data-n="C"]')
        if not pg.inner_text('#msg').startswith('Correct'):
            break
    check('tap the note: one wrong try is stored', (stored(pg, 'cp-lv-audio') or {}).get('wrong') == 1,
          stored(pg, 'cp-lv-audio'))
    pg.evaluate('localStorage.setItem("cp-lv-audio", JSON.stringify({wrong: 2}))')
    pg.reload()
    pg.click('#play')
    pg.click('#keys button[data-n="C"]')
    said = pg.inner_text('#msg')
    check('tap the note: the count carries on after a refresh',
          said == 'Incorrect. Listen carefully.' or 'Took you 3 tries' in said, said)

    seed(pg, 'golf')
    f = pg.frame_locator('#gf')
    f.locator('#hud').wait_for()
    pg.wait_for_selector('#gf.on', timeout=30000)
    box = pg.locator('#gf').bounding_box()
    x, y = box['x'] + box['width'] * .15, box['y'] + box['height'] * .45
    pg.mouse.move(x, y)
    pg.mouse.down()
    pg.mouse.move(x + 10, y + 70, steps=6)
    pg.mouse.up()
    for _ in range(60):
        if stored(pg, 'cp-lv-golf'):
            break
        pg.wait_for_timeout(500)
    check('golf: a missed putt is stored', (stored(pg, 'cp-lv-golf') or {}).get('attempts') == 2,
          stored(pg, 'cp-lv-golf'))
    pg.reload()
    pg.wait_for_selector('#gf.on', timeout=30000)
    check('golf: the attempt number carries on', f.locator('#hud').inner_text() == 'Attempt 2',
          f.locator('#hud').inner_text())

    seed(pg, 'spoon', {'cp-lv-spoon': {'best': 2.5}})
    pg.wait_for_selector('#pf.on', timeout=30000)
    best = pg.frame_locator('#pf').locator('#best')
    check('spoon: the best time is kept', best.inner_text() == 'Best: 2.5 s.', best.inner_text())


def sing_is_out_of_the_run(pg):
    """The singing level is a link of its own; the run is the other 28 levels."""
    seed(pg, 'loaves')
    check('the run has 28 levels', pg.inner_text('#rem') == '25 remaining', pg.inner_text('#rem'))
    for _ in range(20):  # play Tap the note until a key is right
        if 'Tap the note' not in title(pg):
            seed(pg, 'audio')
        pg.click('#play')
        pg.click('#keys button[data-n="C"]')
        if pg.inner_text('#msg').startswith('Correct'):
            break
    check('Tap the note leads straight to VERIFY', wait_title(pg, 'VERIFY'), title(pg))

    # places saved while the singing level was at index 12 of the run's 29 levels
    for saved, want in (({'id': 'sing-solfege', 'i': 12}, 'VERIFY'), ({'id': 'verify', 'i': 13}, 'VERIFY'),
                        ({'id': 'golf', 'i': 28}, 'hole-in-one'), ({'id': 'gone', 'i': 28}, 'hole-in-one')):
        seed(pg, saved['id'], {'cp-run': saved})
        check(f"saved {saved['id']} at {saved['i']} opens {want}", wait_title(pg, want, 20000), title(pg))
        check(f"saved {saved['id']}: the singing level is not shown", pg.locator('#mic').count() == 0)

    seed(pg, 'bees')
    pg.goto(f'{BASE}/sing-solfege')
    check('the singing level keeps its own link', wait_title(pg, 'Please sing', 3000) and pg.is_visible('#mic'),
          title(pg))
    check('its link leaves the run alone', (stored(pg, 'cp-run') or {}).get('id') == 'bees', stored(pg, 'cp-run'))
    pg.goto(f'{BASE}/levels')
    check('/levels does not list it', pg.locator('a[href="/sing-solfege"]').count() == 0)
    check('/levels still lists other levels', pg.locator('a.tile[href="/audio"]').is_visible())

    # "Try another" on a solo level never leads to it, even when it is the only level not yet solved
    ids = pg.eval_on_selector_all('a.tile', 'els => els.map(e => e.getAttribute("href").slice(1))')
    pg.evaluate('a => localStorage.setItem("cp-passed", JSON.stringify(a))', [x for x in ids if x != 'sing-solfege'])
    pg.goto(f'{BASE}/audio')
    for _ in range(20):  # play Tap the note until a key is right
        pg.click('#play')
        pg.click('#keys button[data-n="C"]')
        if pg.inner_text('#msg').startswith('Correct'):
            break
        pg.goto(f'{BASE}/audio')
    pg.wait_for_selector('#s-another')
    with pg.expect_navigation():  # every listed level is solved, so today the only fresh one is the singing level
        pg.click('#s-another')
    check('Try another skips the singing level', not pg.url.endswith('/sing-solfege'), pg.url)


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        for name, fn in (('run', test_run), ('finish', test_finish), ('links', test_links), ('counters', test_counters),
                         ('singing', sing_is_out_of_the_run)):
            ctx = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True)
            pg = ctx.new_page()
            pg.on('pageerror', lambda e: errors.append(str(e)))
            try:
                fn(pg, ctx) if name == 'finish' else fn(pg)
            except Exception as e:
                check(f'{name} ran to the end', False, str(e).split('\n')[0])
            ctx.close()
        check('no page errors', not errors, errors)
        b.close()
    print(f'{failed} FAILED' if failed else 'all passed')
    sys.exit(1 if failed else 0)


main()
