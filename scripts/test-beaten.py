#!/usr/bin/env python3
"""Beating the full game on one domain is known on the other.

Beats the game on each domain in turn, follows the ending's 301 link (?human=1),
and checks that the other domain holds the mark, shows only the "I'm not a robot"
checkbox, goes to the list of every CAPTCHA once it is ticked, and can still
start the full game over on purpose.
Usage: python3 scripts/test-beaten.py [baseUrl] [--shots DIR]
Default base is wrangler dev, with both domains routed to it. With --live the
real domains are used.
"""
import re
import sys
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

args = sys.argv[1:]
SHOTS = args.pop(args.index('--shots') + 1) if '--shots' in args else None
if SHOTS:
    args.remove('--shots')
LIVE = '--live' in args
if LIVE:
    args.remove('--live')
BASE = (args[0] if args else 'http://localhost:8787').rstrip('/')
DOMAINS = ('https://hypercaptcha.com', 'https://captchapocalypse.com')
failed = 0
errors = []


def check(label, ok, detail=''):
    global failed
    failed += not ok
    print(f"{'ok  ' if ok else 'FAIL'} {label}{'' if ok else f' {detail}'}", flush=True)


def stored(pg, key):
    return pg.evaluate('k => JSON.parse(localStorage.getItem(k) || "null")', key)


def ready(pg):
    """The game or the list has drawn."""
    pg.wait_for_selector('#bd > *, .grid .tile', timeout=30000)


def path(pg):
    u = urlsplit(pg.url)
    return u.path + (f'?{u.query}' if u.query else '')


def waits(pg, fn, arg=None, ms=8000):
    try:
        pg.wait_for_function(fn, arg=arg, timeout=ms)
        return True
    except Exception:
        return False


def on_list(pg):
    return waits(pg, '() => location.pathname === "/levels" && document.querySelector(".grid .tile")')


def on_level_1(pg):
    return waits(pg, '() => location.pathname === "/" && document.querySelector("#c1")')


def checkbox_alone(pg):
    """The first level's checkbox and nothing that leads elsewhere."""
    return waits(pg, """() => location.pathname === "/" && document.querySelector("#c1")
        && !document.querySelector("#lvfooter").checkVisibility()
        && document.querySelector("#rem").hidden && document.querySelector("#share").hidden""", ms=3000)


def to_local(domain):
    def handle(route):
        try:
            route.fulfill(response=route.fetch(url=BASE + route.request.url[len(domain):]))
        except Exception:
            try:  # a picture still loading when the page moves on, or a reset from wrangler dev
                route.abort()
            except Exception:
                pass
    return handle


def new_context(browser, size):
    ctx = browser.new_context(viewport={'width': size[0], 'height': size[1]}, has_touch=size[0] < 600)
    if not LIVE:
        for d in DOMAINS:
            ctx.route(f'{d}/**', to_local(d))
    return ctx


def shot(pg, name):
    if SHOTS:
        pg.wait_for_load_state('networkidle')
        pg.screenshot(path=f'{SHOTS}/{name}.png')


def beat_then_cross(pg, here, there, tag):
    name = urlsplit(here).hostname.split('.')[0]
    # the other domain already holds a half-played run
    pg.goto(f'{there}/favicon.svg')
    pg.evaluate('localStorage.setItem("cp-run", JSON.stringify({id: "bees"}))')

    pg.goto(f'{here}/')
    ready(pg)
    check(f'{name}: a new player starts at level 1', pg.is_visible('#c1'))
    pg.goto(f'{here}/levels')
    check(f'{name}: the list says nothing about winning before a win',
          pg.locator('#beaten').count() == 0 or not pg.is_visible('#beaten'))

    pg.evaluate('localStorage.setItem("cp-run", JSON.stringify({id: "golf"}))')
    pg.goto(f'{here}/')
    pg.wait_for_selector('#gf.on', timeout=45000)
    pg.evaluate('window.postMessage({golf: 1, win: 1}, location.origin)')
    pg.wait_for_selector('text=Click here', timeout=45000)
    check(f'{name}: the win is recorded here', bool(stored(pg, 'cp-human')), stored(pg, 'cp-human'))
    href = pg.get_attribute('a', 'href') or ''
    check(f'{name}: the 301 link goes to the other domain', href.startswith(f'{there}/'), href)
    check(f'{name}: the 301 link says ?human=1', href == f'{there}/?human=1', href)

    pg.click('a')
    check(f'{name} -> other: the link lands on the checkbox alone', checkbox_alone(pg), pg.url)
    check(f'{name} -> other: the mark is recorded there', bool(stored(pg, 'cp-human')), stored(pg, 'cp-human'))
    shot(pg, f'{tag}-checkbox')
    pg.reload()
    check(f'{name} -> other: a refresh before ticking keeps the checkbox', checkbox_alone(pg), pg.url)
    if not checkbox_alone(pg):
        return
    pg.click('#c1')
    check(f'{name} -> other: ticking it opens the list of all CAPTCHAs', on_list(pg), pg.url)
    check(f'{name} -> other: the mark leaves the address', path(pg) == '/levels', pg.url)
    if not on_list(pg):
        return
    tiles = pg.locator('a.tile').count()
    check(f'{name} -> other: every listed CAPTCHA is there', tiles == 28 and pg.is_visible('a.tile[href="/golf"]'), tiles)
    check(f'{name} -> other: it says they are human, not that they won',
          pg.is_visible('#beaten') and 'human' in pg.inner_text('#beaten')
          and not re.search(r'beat|won|win', pg.inner_text('#beaten'), re.I))
    shot(pg, f'{tag}-list')

    for domain, label in ((there, 'other domain'), (here, 'winning domain')):
        pg.goto(f'{domain}/')
        check(f'{name}: visiting the {label} again opens the list, not level 1', on_list(pg), pg.url)

    # any CAPTCHA opens
    pg.goto(f'{there}/levels')
    pg.click('a.tile[href="/jenga"]')
    ready(pg)
    check(f'{name}: a late CAPTCHA opens from the list', 'Jenga' in pg.inner_text('#card') or
          'traffic lights' in pg.inner_text('#hd'), pg.inner_text('#hd'))

    # playing again is a choice
    pg.goto(f'{there}/levels')
    again = pg.locator('header a.back')
    check(f'{name}: the list offers the full game again', 'again' in again.inner_text(), again.inner_text())
    again.click()
    check(f'{name}: playing again starts at level 1', on_level_1(pg), pg.url)
    if not on_level_1(pg):
        return
    check(f'{name}: the All captchas link stays during a replay', pg.is_visible('#lvfooter'))
    shot(pg, f'{tag}-replay')
    pg.click('#c1')
    waits(pg, '() => document.querySelector("#hd").textContent.includes("traffic lights")')
    pg.reload()
    check(f'{name}: a refresh keeps the place in the replay',
          waits(pg, '() => document.querySelector("#hd")?.textContent.includes("traffic lights")', ms=3000), pg.url)
    pg.click('#lvfooter a')
    on_list(pg)
    back = pg.locator('header a.back')
    check(f'{name}: the list leads back into the replay without restarting it',
          back.get_attribute('href') == '/' and 'again' not in back.inner_text(), back.get_attribute('href'))
    back.click()
    check(f'{name}: the replay is where it was',
          waits(pg, '() => document.querySelector("#hd")?.textContent.includes("traffic lights")'), pg.url)


def solo_full_button(pg):
    """'Play the full game' after a single CAPTCHA starts the game for a winner."""
    here = DOMAINS[0]
    pg.goto(f'{here}/favicon.svg')
    pg.evaluate('localStorage.setItem("cp-human", "1")')
    pg.goto(f'{here}/confirm')
    pg.click('#c1')
    pg.click('#s-full')
    check('solo page: Play the full game starts level 1 for a winner', on_level_1(pg), pg.url)


def first_name_of_the_mark(pg):
    """A mark saved as cp-beaten (the first release, 2026-12-26) still counts."""
    here = DOMAINS[0]
    pg.goto(f'{here}/favicon.svg')
    pg.evaluate('localStorage.setItem("cp-beaten", "1")')
    pg.goto(f'{here}/')
    check('a win saved as cp-beaten still opens the list', on_list(pg), pg.url)
    check('it is saved as cp-human now', stored(pg, 'cp-human') == 1 and stored(pg, 'cp-beaten') is None)


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        a, c = DOMAINS
        runs = [('phone-from-hypercaptcha', (390, 844), lambda pg: beat_then_cross(pg, a, c, 'phone-from-hypercaptcha')),
                ('desktop-from-captchapocalypse', (1440, 900),
                 lambda pg: beat_then_cross(pg, c, a, 'desktop-from-captchapocalypse')),
                ('solo', (390, 844), solo_full_button),
                ('first-name', (390, 844), first_name_of_the_mark)]
        for name, size, fn in runs:
            ctx = new_context(b, size)
            pg = ctx.new_page()
            pg.on('pageerror', lambda e: errors.append(str(e)))
            try:
                fn(pg)
            except Exception as e:
                check(f'{name} ran to the end', False, str(e).split('\n')[0])
            ctx.close()
        if SHOTS:
            for tag, size in (('ultrawide-list', (3440, 1440)), ('portrait-list', (1080, 1920)),
                              ('narrow-list', (320, 700))):
                ctx = new_context(b, size)
                pg = ctx.new_page()
                pg.goto(f'{a}/?human=1')
                if checkbox_alone(pg):
                    wide = pg.evaluate('document.documentElement.scrollWidth')
                    check(f'{tag}: no sideways scroll on the checkbox', wide <= size[0], wide)
                    shot(pg, tag.replace('list', 'checkbox'))
                    pg.click('#c1')
                if on_list(pg):
                    wide = pg.evaluate('document.documentElement.scrollWidth')
                    check(f'{tag}: no sideways scroll', wide <= size[0], wide)
                    shot(pg, tag)
                ctx.close()
        check('no page errors', not errors, errors)
        b.close()
    print(f'{failed} FAILED' if failed else 'all passed')
    sys.exit(1 if failed else 0)


main()
