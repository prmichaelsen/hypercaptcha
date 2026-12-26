#!/usr/bin/env python3
"""The singing level plays like karaoke: a count-in, then each syllable lights on its
beat while the microphone is open. Help steps up with the failed tries and the helper
notes sound on their own beats inside the take: do (2), do re mi (5), do re mi and
la ti do (10). The player sings the other beats.

A stand-in microphone sings the given beats (a stream from WebAudio). Every tone the
page starts is recorded, and can be fed back into that microphone late, as a speaker's
echo would be. Each take runs about ten seconds. Runs on the direct link: the level
is not part of the full game.
Usage: python3 scripts/test-sing-hint.py [baseUrl] [shotDir]   (default: wrangler dev)
"""
import sys
from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8787').rstrip('/')
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
SCALE = [0, 2, 4, 5, 7, 9, 11, 12]
ASK = 'Please sing do re mi fa so la ti do.'
HZ = [262, 294, 330, 349, 392, 440, 494, 523]
GIVEN = {0: [], 2: [0], 5: [0, 1, 2], 10: [0, 1, 2, 5, 6, 7]}
BEAT, COUNT_IN, LEAD = .8, 3, .1

STUB = """
window.__tones=[];window.__lit=[];window.__says=[];
window.__sing={slots:{},do:261.63,late:.1};window.__echo={gain:0,latency:.15};
const realStart=OscillatorNode.prototype.start;let mic=null;
OscillatorNode.prototype.start=function(when=0){
  const wait=when-this.context.currentTime, hz=this.frequency.value;
  window.__tones.push([Math.round(hz),wait-.1]);
  const e=window.__echo;
  if(mic&&e.gain){const o=mic.c.createOscillator(),g=mic.c.createGain(),t=mic.c.currentTime+wait+e.latency;
    o.type=this.type;o.frequency.value=hz;g.gain.value=e.gain;o.connect(g).connect(mic.d);
    realStart.call(o,t);o.stop(t+.45)}
  return realStart.call(this,when)};
navigator.mediaDevices.getUserMedia=async()=>{
  const c=new AudioContext();await c.resume();
  const d=c.createMediaStreamDestination();mic={c,d};
  const o=c.createOscillator(),g=c.createGain(),s=window.__sing;
  g.gain.value=0;o.connect(g).connect(d);
  const t0=c.currentTime+.1;
  for(const [i,semi] of Object.entries(s.slots)){const t=t0+(3+ +i)*.8+s.late;
    o.frequency.setValueAtTime(s.do*2**(semi/12),t);g.gain.setValueAtTime(.3,t);g.gain.setValueAtTime(0,t+.55)}
  realStart.call(o);return d.stream};
addEventListener('DOMContentLoaded',()=>{let was=-1,text='';
  new MutationObserver(()=>{const k=document.getElementById('kar');if(!k)return;
    const i=[...k.children].findIndex(c=>c.classList.contains('lit'));
    if(i!==was){was=i;if(i>=0)window.__lit.push([i,performance.now()])}
    const t=document.getElementById('mict').textContent;if(t!==text){text=t;window.__says.push(t)}
  }).observe(document.body,{subtree:true,attributes:true,childList:true,characterData:true})});
"""

failed = 0


def check(label, ok, detail=''):
    global failed
    failed += not ok
    print(f"{'ok  ' if ok else 'FAIL'} {label}{'' if ok else f' {detail}'}", flush=True)


def stored(pg):
    return pg.evaluate('localStorage.getItem("cp_sing_fails")')


def shot(pg, name):
    if SHOTS:
        pg.screenshot(path=f'{SHOTS}/{name}.png')


def begin(pg, slots, echo=0, latency=.15, do=261.63):
    pg.evaluate('([s, d, g, l]) => { window.__sing = { slots: s, do: d, late: .1 };'
                ' window.__echo = { gain: g, latency: l }; window.__tones = []; window.__lit = []; window.__says = [] }',
                [{str(i): s for i, s in slots.items()}, do, echo, latency])
    pg.click('#mic')
    pg.wait_for_selector('#mic.on')


def take(pg, slots, **kw):
    begin(pg, slots, **kw)
    pg.wait_for_selector('#mic:not(.on)', timeout=20000)  # the take ends by itself
    pg.wait_for_timeout(150)


def gaps(fails):
    return {i: s for i, s in enumerate(SCALE) if i not in GIVEN[fails]}


def played(pg):
    """[(beat, hz)] of the tones the page started in the last take."""
    return [(round((at - COUNT_IN * BEAT) / BEAT), hz) for hz, at in pg.evaluate('window.__tones')]


def marked(pg):
    return pg.eval_on_selector_all('#kar li', 'c => c.map((x, i) => x.classList.contains("given") ? i : -1).filter(i => i >= 0)')


def at_step(pg, fails):
    pg.goto(f'{BASE}/sing-solfege')
    pg.evaluate('n => n ? localStorage.setItem("cp_sing_fails", n) : localStorage.clear()', fails)
    pg.reload()
    pg.wait_for_selector('#kar li')


def lights(pg, label):
    lit = pg.evaluate('window.__lit')
    check(f'{label}: the eight syllables light in order', [i for i, _ in lit] == list(range(8)), lit)
    # each against the first, so a busy machine delaying one repaint does not fail the run
    off = [round(t - lit[0][1] - i * BEAT * 1000) for i, t in lit] if lit else []
    check(f'{label}: one every beat', len(off) == 8 and all(abs(o) < 400 for o in off), off)
    says = pg.evaluate('window.__says')
    check(f'{label}: a count-in first', says[:4] == ['Waiting for the microphone', 'Get ready: 3', 'Get ready: 2', 'Get ready: 1'] or says[:3] == ['Get ready: 3', 'Get ready: 2', 'Get ready: 1'], says[:5])


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        ctx.add_init_script(STUB)
        errors = []
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))

        at_step(pg, 0)
        row = pg.eval_on_selector_all('#kar li', 'c => c.map(x => x.textContent)')
        check('the eight syllables are shown in a row', row == ['do', 're', 'mi', 'fa', 'so', 'la', 'ti', 'do'], row)
        tops = pg.eval_on_selector_all('#kar li', 'c => [...new Set(c.map(x => x.offsetTop))]')
        check('on one line', len(tops) == 1, tops)
        check('nothing marked as played at first', marked(pg) == [] and not pg.is_visible('#karl'))
        shot(pg, '0-failures-before')
        take(pg, {i: s + 2 for i, s in gaps(0).items() if i < 7})
        lights(pg, '0 failures')
        check('0 failures: nothing is played', played(pg) == [], played(pg))
        check('a miss counts and re-asks plainly', stored(pg) == '1' and pg.get_by_text(ASK).is_visible(), stored(pg))

        take(pg, {**gaps(0), 3: 8})  # the 2nd miss
        check('the miss itself plays nothing', len(pg.evaluate('window.__tones')) == 0)
        check('2 failures: do is marked as played for you', marked(pg) == [0] and pg.is_visible('#karl'), marked(pg))
        check('there is no play-before-you-sing button', pg.locator('#hear').count() == 0)

        for n in (2, 5, 10):
            at_step(pg, n)
            check(f'{n} failures: the right beats are marked', marked(pg) == GIVEN[n], marked(pg))
            take(pg, {}, echo=.5)
            want = [(i, HZ[i]) for i in GIVEN[n]]
            check(f'{n} failures: helper notes play during the take, on their beats', played(pg) == want, played(pg))
            lights(pg, f'{n} failures')
            check(f'{n} failures: the speaker alone does not pass', stored(pg) == str(n + 1) and pg.locator('#mic').is_enabled(), stored(pg))
            take(pg, {}, echo=.5, latency=.3)
            check(f'{n} failures: nor does a slow speaker', stored(pg) == str(n + 2) and pg.locator('#mic').is_enabled(), stored(pg))

            at_step(pg, n)
            begin(pg, gaps(n), echo=.3)
            if SHOTS:
                pg.wait_for_function('document.getElementById("mict").textContent === "Get ready: 2"')
                shot(pg, f'{n}-failures-countin')
                for i, name in enumerate(['do', 're', 'mi', 'fa', 'so', 'la', 'ti', 'do2']):
                    pg.wait_for_function('i => document.querySelectorAll("#kar li")[i].classList.contains("lit")', arg=i)
                    shot(pg, f'{n}-failures-beat{i + 1}-{name}')
            pg.wait_for_selector('#mic:not(.on)', timeout=20000)
            pg.wait_for_timeout(1500)
            check(f'{n} failures: singing only the gaps passes', pg.get_by_text('Verified.').is_visible() and stored(pg) is None, stored(pg))

        at_step(pg, 5)
        begin(pg, gaps(5))
        pg.wait_for_timeout(3000)
        pg.click('#mic')
        pg.wait_for_timeout(300)
        check('stopping mid-take is not a try', stored(pg) == '5' and pg.locator('#mic.on').count() == 0, stored(pg))
        check('and leaves nothing lit', pg.locator('#kar li.lit').count() == 0)
        begin(pg, {})
        pg.wait_for_timeout(1000)
        pg.click('#verify')
        pg.wait_for_timeout(300)
        check('nor is Verify mid-take', stored(pg) == '5' and pg.get_by_text(ASK).is_visible(), stored(pg))
        pg.reload()
        pg.wait_for_selector('#kar li')
        check('the count survives a refresh', marked(pg) == GIVEN[5] and stored(pg) == '5', stored(pg))
        for width in (320, 1440, 3440):
            pg.set_viewport_size({'width': width, 'height': 1440 if width > 2000 else 900})
            over = pg.evaluate('document.documentElement.scrollWidth - innerWidth')
            fits = pg.eval_on_selector_all('#kar li', 'c => c.every(x => x.scrollWidth <= x.clientWidth)')
            check(f'{width} wide: no sideways scroll, syllables fit', over <= 0 and fits, over)
        pg.set_viewport_size({'width': 1080, 'height': 1920})
        shot(pg, 'portrait-desktop-5-failures')

        pg.set_viewport_size({'width': 390, 'height': 844})
        pg.evaluate('() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("no", "NotAllowedError") } }')
        pg.click('#mic')
        pg.wait_for_timeout(300)
        check('a blocked microphone says so', 'The microphone is blocked' in pg.inner_text('#card'))

        # ?grade: the originator's readout; players never see one
        at_step(pg, 0)
        take(pg, {**gaps(0), 2: 5})
        check('no readout for a player', pg.locator('#grade').count() == 0)
        pg.goto(f'{BASE}/sing-solfege?grade')
        pg.evaluate('localStorage.clear()')
        pg.reload()
        pg.wait_for_selector('#kar li')
        take(pg, {**gaps(0), 2: 5})
        read = pg.inner_text('#grade')
        check('readout: not passed, mi is too far', 'Not passed' in read and 'mi: ' in read and '(too far)' in read.split('mi: ')[1].split('\n')[0], read)
        check('readout: notes and mic level', 'Notes heard: 8.' in read and 'Mic level: good' in read, read)
        shot(pg, 'grade-readout')
        over = pg.evaluate('document.documentElement.scrollWidth - innerWidth')
        check('readout: no sideways scroll on the phone', over <= 0, over)
        take(pg, gaps(0))
        check('readout: a right run says Passed', 'Passed' in pg.inner_text('#grade') and 'Not passed' not in pg.inner_text('#grade'), pg.inner_text('#grade'))

        check('no page errors', not errors, errors)
        b.close()
    print(f'{failed} FAILED' if failed else 'all passed')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
