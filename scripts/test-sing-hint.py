#!/usr/bin/env python3
"""The singing level's help steps up with the failed tries: nothing, then do
(2), then do re mi (5), then do re mi and la ti do (10).

A stand-in microphone sings the given semitones (a stream from WebAudio), and
every tone the page itself starts is recorded. Runs the direct link and the
level inside the full game.
Usage: python3 scripts/test-sing-hint.py [baseUrl] [shotDir]   (default: wrangler dev)
"""
import sys
from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8787').rstrip('/')
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
RIGHT = [0, 2, 4, 5, 7, 9, 11, 12]
WRONG = [0, 2, 4, 5, 7, 9, 11, 14]
REST = [5, 7, 9, 11, 12]
MIDDLE = [5, 7]
ASK = 'Please sing do re mi fa so la ti do.'

STUB = """
window.__tones=[];window.__sing={semis:[],do:261.63};
const realStart=OscillatorNode.prototype.start;
OscillatorNode.prototype.start=function(...a){window.__tones.push([Math.round(this.frequency.value),a[0]||0]);return realStart.apply(this,a)};
navigator.mediaDevices.getUserMedia=async()=>{
  const c=new AudioContext();await c.resume();
  const o=c.createOscillator(),g=c.createGain(),d=c.createMediaStreamDestination();
  g.gain.value=0;o.connect(g).connect(d);let t=c.currentTime+.3;
  for(const s of window.__sing.semis){o.frequency.setValueAtTime(window.__sing.do*2**(s/12),t);
    g.gain.setValueAtTime(.3,t);g.gain.setValueAtTime(0,t+.4);t+=.55}
  realStart.call(o);return d.stream};
"""

failed = 0


def check(label, ok, detail=''):
    global failed
    failed += not ok
    print(f"{'ok  ' if ok else 'FAIL'} {label}{'' if ok else f' {detail}'}")


def attempt(pg, semis, do=261.63):
    pg.evaluate('([s, d]) => { window.__sing = { semis: s, do: d } }', [semis, do])
    pg.click('#mic')
    pg.wait_for_selector('#mic.on')
    pg.wait_for_timeout(int(len(semis) * 550 + 700))
    pg.click('#mic')
    pg.wait_for_timeout(300)


def tones(pg):
    return [f for f, _ in pg.evaluate('window.__tones')]


DO = [262]
LEAD = [262, 294, 330]
BOTH = LEAD + [440, 494, 523]


def shot(pg, name):
    if SHOTS:
        pg.wait_for_timeout(200)
        pg.screenshot(path=f'{SHOTS}/{name}.png')


def stored(pg):
    return pg.evaluate('localStorage.getItem("cp_sing_fails")')


def fail_times(pg, n):
    for _ in range(n):
        attempt(pg, [1])


def new_tones(pg):
    heard = tones(pg)
    pg.evaluate('window.__tones = []')
    return heard


def to_five(pg, where):
    check(f'{where}: header names the scale', 'do re mi fa so la ti do' in pg.inner_text('#card'))
    check(f'{where}: no replay button at first', not pg.is_visible('#hear'))
    attempt(pg, WRONG)
    check(f'{where}: no note before 2 failures', tones(pg) == [] and not pg.is_visible('#hear'), tones(pg))
    check(f'{where}: the re-ask is plain', pg.get_by_text(ASK).is_visible())
    pg.click('#verify')  # Verify with nothing recorded is not an attempt
    pg.wait_for_timeout(200)
    attempt(pg, [1])
    check(f'{where}: 2 failures play only do', new_tones(pg) == DO)
    check(f'{where}: and offer it again', 'starting note' in pg.inner_text('#hearw'))
    shot(pg, f'{where}-2-failures')
    pg.click('#hear')
    check(f'{where}: the button plays do again', new_tones(pg) == DO)
    fail_times(pg, 1)
    attempt(pg, REST)  # 4th failure: all eight are still asked for
    check(f'{where}: 3rd and 4th failure play nothing on their own', tones(pg) == [], tones(pg))
    attempt(pg, [1])
    check(f'{where}: 5 failures play do re mi', new_tones(pg) == LEAD)
    check(f'{where}: the button now names given notes', 'given notes' in pg.inner_text('#hearw'))
    check(f'{where}: the re-ask stays plain', pg.get_by_text(ASK).is_visible())
    shot(pg, f'{where}-5-failures')


def to_ten(pg, where):
    fail_times(pg, 4)
    check(f'{where}: 6th to 9th failure play nothing on their own', tones(pg) == [], tones(pg))
    pg.click('#hear')
    check(f'{where}: at 9 failures still only do re mi', new_tones(pg) == LEAD)
    attempt(pg, MIDDLE)  # 10th failure: fa so alone is not yet enough
    heard = pg.evaluate('window.__tones')
    check(f'{where}: 10 failures play do re mi and la ti do', new_tones(pg) == BOTH, heard)
    starts = [w for _, w in heard]
    if len(starts) == 6:
        step = starts[1] - starts[0]
        check(f'{where}: a gap two notes long sits between them', abs(starts[3] - starts[2] - 3 * step) < .01, starts)
    shot(pg, f'{where}-10-failures')
    attempt(pg, [5, 8])
    check(f'{where}: an off-pitch fa so still fails', pg.get_by_text(ASK).is_visible() and pg.locator('#mic').is_enabled())


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        ctx.add_init_script(STUB)
        errors = []

        def page():
            pg = ctx.new_page()
            pg.on('pageerror', lambda e: errors.append(str(e)))
            return pg

        pg = page()
        pg.goto(f'{BASE}/sing-solfege')
        to_five(pg, 'direct-link')
        attempt(pg, REST, do=174.61)
        check('5 failures: the rest in another key fails', pg.get_by_text(ASK).is_visible())
        attempt(pg, REST)
        pg.wait_for_timeout(2000)
        check('5 failures: fa so la ti do on pitch passes', pg.get_by_text('Verified.').is_visible())

        pg.goto(f'{BASE}/sing-solfege')
        check('after a pass, a reload starts from 0', not pg.is_visible('#hear') and stored(pg) is None, stored(pg))
        fail_times(pg, 6)
        new_tones(pg)
        pg.reload()
        pg.wait_for_timeout(500)
        check('6 failures survive a page reload', pg.is_visible('#hear') and stored(pg) == '6', stored(pg))
        check('the reload itself plays nothing', tones(pg) == [], tones(pg))
        pg.click('#hear')
        check('after the reload do re mi is still played', new_tones(pg) == LEAD)
        attempt(pg, REST)
        pg.wait_for_timeout(2000)
        check('after the reload fa so la ti do passes', pg.get_by_text('Verified.').is_visible())
        pg.reload()
        pg.wait_for_timeout(500)
        check('passed, reloaded: the count is back at 0', not pg.is_visible('#hear') and stored(pg) is None, stored(pg))
        fail_times(pg, 5)
        pg.click('#reload')
        pg.wait_for_timeout(300)
        check('the captcha reload button keeps the count', 'given notes' in pg.inner_text('#hearw'))
        new_tones(pg)
        to_ten(pg, 'direct-link')
        attempt(pg, MIDDLE)
        pg.wait_for_timeout(2000)
        check('10 failures: fa so on pitch passes', pg.get_by_text('Verified.').is_visible())

        # the same level inside the full game: start the run at it
        def start_here(route):
            body = route.fetch().text()
            mark = 'if(SOLO)lv=L.findIndex(l=>l.id===slug);'
            assert mark in body
            route.fulfill(body=body.replace(mark, "lv=L.findIndex(l=>l.id==='sing-solfege');"),
                          content_type='text/html')
        pg = page()
        pg.goto(f'{BASE}/sing-solfege')
        pg.evaluate('localStorage.clear()')
        pg.route(f'{BASE}/', start_here)
        pg.goto(f'{BASE}/')
        pg.wait_for_selector('#mic', timeout=10000)
        check('full game has the level, with a remaining count', 'remaining' in pg.inner_text('#card'))
        to_five(pg, 'full-game')
        to_ten(pg, 'full-game')
        attempt(pg, MIDDLE)
        pg.wait_for_timeout(2000)
        check('full game: fa so moves to the next level', pg.locator('#mic').count() == 0)

        check('no page errors', not errors, errors)
        b.close()
    print(f'{failed} FAILED' if failed else 'all passed')
    sys.exit(1 if failed else 0)


main()
