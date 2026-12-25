#!/usr/bin/env python3
"""The singing level gives the starting note after 2 failed tries, and not before.

A stand-in microphone sings the given semitones (a stream from WebAudio), and
every tone the page itself starts is recorded. Runs the direct link and the
level inside the full game.
Usage: python3 scripts/test-sing-hint.py [baseUrl]   (default: wrangler dev)
"""
import sys
from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8787').rstrip('/')
RIGHT = [0, 2, 4, 5, 7, 9, 11, 12]
WRONG = [0, 2, 4, 5, 7, 9, 11, 14]
ASK = 'Please sing do re mi fa so la ti do.'

STUB = """
window.__tones=[];window.__sing={semis:[],do:261.63};
const realStart=OscillatorNode.prototype.start;
OscillatorNode.prototype.start=function(...a){window.__tones.push(Math.round(this.frequency.value*100)/100);return realStart.apply(this,a)};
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
    return pg.evaluate('window.__tones')


def run(pg, where):
    check(f'{where}: header names the scale', 'do re mi fa so la ti do' in pg.inner_text('#card'))
    check(f'{where}: no replay button at first', not pg.is_visible('#hear'))
    attempt(pg, WRONG)
    check(f'{where}: 1st failure plays no note', tones(pg) == [], tones(pg))
    check(f'{where}: 1st failure offers none', not pg.is_visible('#hear'))
    check(f'{where}: the re-ask is plain', pg.get_by_text(ASK).is_visible())
    pg.click('#verify')  # Verify with nothing recorded is not an attempt
    pg.wait_for_timeout(200)
    check(f'{where}: Verify without singing plays nothing', tones(pg) == [], tones(pg))
    attempt(pg, WRONG)
    check(f'{where}: 2nd failure plays do once', tones(pg) == [261.63], tones(pg))
    check(f'{where}: 2nd failure offers to hear it again', pg.is_visible('#hear'))
    check(f'{where}: the re-ask stays plain', pg.get_by_text(ASK).is_visible())
    pg.click('#hear')
    check(f'{where}: the button plays do again', tones(pg) == [261.63] * 2, tones(pg))
    attempt(pg, WRONG)
    check(f'{where}: 3rd failure does not play on its own', len(tones(pg)) == 2, tones(pg))


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        ctx.add_init_script(STUB)
        errors = []

        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.goto(f'{BASE}/sing-solfege')
        run(pg, 'direct link')
        pg.click('#reload')
        pg.wait_for_timeout(300)
        check('reload keeps the button and plays nothing', pg.is_visible('#hear') and len(tones(pg)) == 2, tones(pg))
        attempt(pg, RIGHT, do=174.61)  # the player's own key, not the given one
        pg.wait_for_timeout(2000)
        check('direct link: right run in another key passes', pg.get_by_text('Verified.').is_visible())

        # the same level inside the full game: start the run at it
        def start_here(route):
            body = route.fetch().text()
            mark = 'if(SOLO)lv=L.findIndex(l=>l.id===slug);'
            assert mark in body
            route.fulfill(body=body.replace(mark, "lv=L.findIndex(l=>l.id==='sing-solfege');"),
                          content_type='text/html')
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.route(f'{BASE}/', start_here)
        pg.goto(f'{BASE}/')
        pg.wait_for_selector('#mic', timeout=10000)
        check('full game has the level, with a remaining count', 'remaining' in pg.inner_text('#card'))
        run(pg, 'full game')
        attempt(pg, RIGHT)
        pg.wait_for_timeout(2000)
        check('full game: right run moves to the next level', pg.locator('#mic').count() == 0)

        check('no page errors', not errors, errors)
        b.close()
    print(f'{failed} FAILED' if failed else 'all passed')
    sys.exit(1 if failed else 0)


main()
