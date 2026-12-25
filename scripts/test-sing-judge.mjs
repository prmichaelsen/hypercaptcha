// Note judge for the singing level (public/sing-judge.js), fed with generated sine
// and voice-like tones. Usage: node scripts/test-sing-judge.mjs
await import('../public/sing-judge.js');
const J = globalThis.SingJudge;

// Semitones above do. The default sequence: do re mi fa so la ti do.
const RIGHT = [0, 2, 4, 5, 7, 9, 11, 12];
const LAST = RIGHT.length - 1;
const hz = (doHz, semis, cents = 0) => doHz * 2 ** ((semis * 100 + cents) / 1200);

let seed = 7;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647 * 2 - 1;

// Renders [{f, ms} | {ms}] to samples. voice: harmonics, vibrato and breath noise.
function render(parts, { sr = 48000, voice = false, amp = 0.2, noise = voice ? 0.004 : 0 } = {}) {
  const out = [];
  let ph = 0, t = 0;
  for (const p of parts) {
    const n = Math.round(p.ms * sr / 1000);
    for (let i = 0; i < n; i++, t++) {
      let v = 0;
      if (p.f) {
        const f = p.f * (p.to ? (p.to / p.f) ** (i / n) : 1);
        const vib = voice ? 2 ** (30 * Math.sin(2 * Math.PI * 5.5 * t / sr) / 1200) : 1;
        ph += 2 * Math.PI * f * vib / sr;
        const env = Math.min(1, i / (sr * 0.02), (n - i) / (sr * 0.02));
        v = voice ? (0.6 * Math.sin(ph) + 0.8 * Math.sin(2 * ph) + 0.4 * Math.sin(3 * ph) + 0.2 * Math.sin(4 * ph)) / 1.6 : Math.sin(ph);
        v *= amp * (p.legato ? 1 : env);
      }
      out.push(v + noise * rand());
    }
  }
  return Float32Array.from(out);
}
// Sung notes with a short breath between them.
const run = (doHz, semis, { ms = 500, gap = 150, cents = [], ...o } = {}) =>
  render([{ ms: 300 }, ...semis.flatMap((s, i) => [{ f: hz(doHz, s, cents[i] || 0), ms }, { ms: gap }]), { ms: 300 }], o);

let fail = 0, n = 0;
function check(label, samples, want, sr = 48000) {
  n++;
  const got = J.judgeSamples(samples, sr);
  if (got !== want) {
    fail++;
    console.log(`FAIL ${label}: got ${got}, want ${want}; heard ${J.notes(J.track(samples, sr)).map(x => Math.round(x.cents)).join(' ')}`);
  } else console.log(`ok   ${label}`);
}

// Pass: several keys, both tone kinds, both sample rates.
for (const [name, doHz] of [['C3', 130.81], ['F3', 174.61], ['C4', 261.63], ['Eb4', 311.13], ['G4', 392]]) {
  check(`sine, do=${name}`, run(doHz, RIGHT), true);
  check(`voiced, do=${name}`, run(doHz, RIGHT, { voice: true }), true);
}
check('44.1 kHz', run(220, RIGHT, { sr: 44100, voice: true }), true, 44100);
check('quiet singer', run(220, RIGHT, { voice: true, amp: 0.03, noise: 0.001 }), true);
check('quick notes (250 ms)', run(261.63, RIGHT, { ms: 250, gap: 90, voice: true }), true);
check('slow notes with long breaths', run(196, RIGHT, { ms: 900, gap: 900, voice: true }), true);
check('legato, no breaths', render([{ ms: 300 }, ...RIGHT.map(s => ({ f: hz(261.63, s), ms: 500, legato: true })), { ms: 300 }], { voice: true }), true);
check('last do not raised', run(261.63, [...RIGHT.slice(0, LAST), 0], { voice: true }), true);
check('35 cents off here and there', run(261.63, RIGHT, { cents: [0, 35, -35, 35, -35, 35, -35, 35] }), true);

// Untidy but right: scooping up into each note, and sliding from note to note.
const scooped = render([{ ms: 300 }, ...RIGHT.flatMap(s => [{ f: hz(220, s, -250), to: hz(220, s), ms: 90, legato: true }, { f: hz(220, s), ms: 450, legato: true }, { ms: 150 }])], { voice: true });
check('scoops into each note', scooped, true);
const slid = render([{ ms: 300 }, ...RIGHT.flatMap((s, i) => [{ f: hz(220, s), ms: 450, legato: true }, ...(i < LAST ? [{ f: hz(220, s), to: hz(220, RIGHT[i + 1]), ms: 100, legato: true }] : [])]), { ms: 300 }], { voice: true });
check('slides between notes', slid, true);

// Fail: pitch.
for (let i = 0; i < RIGHT.length; i++) for (const d of [1, -1]) {
  const semis = RIGHT.slice(); semis[i] += d;
  check(`note ${i + 1} a semitone ${d > 0 ? 'sharp' : 'flat'}`, run(261.63, semis, { voice: true }), false);
}
check('one note 70 cents off', run(261.63, RIGHT, { cents: [0, 0, 70] }), false);

// Fail: completeness and order.
for (let i = 0; i < RIGHT.length; i++) check(`note ${i + 1} missing`, run(261.63, RIGHT.filter((_, k) => k !== i), { voice: true }), false);
check('first two swapped', run(261.63, [2, 0, ...RIGHT.slice(2)]), false);
check('reversed', run(261.63, RIGHT.slice().reverse()), false);
check('so la fa ti do', run(261.63, [7, 9, 5, 11, 12], { voice: true }), false);
check('a ninth note', run(261.63, [...RIGHT, 14], { voice: true }), false);
check('one held note', render([{ f: 261.63, ms: 3000 }], { voice: true }), false);
check('eight equal notes', run(261.63, RIGHT.map(() => 0)), false);
check('a siren', render([{ f: 200, to: 800, ms: 3000, legato: true }, { f: 800, to: 200, ms: 3000, legato: true }]), false);

// Fail: nothing sung.
check('silence', render([{ ms: 3000 }]), false);
check('room noise only', render([{ ms: 3000 }], { noise: 0.05 }), false);

// The sequence is data: another list of degrees is judged by the same code.
const OTHER = ['fa', 'so', 'la', 'ti', 'do'], sungOther = run(220, [5, 7, 9, 11, 12], { voice: true });
n++;
if (J.judge(J.notes(J.track(sungOther, 48000)), OTHER) && !J.judgeSamples(sungOther, 48000)) console.log('ok   another sequence (fa so la ti do)');
else { fail++; console.log('FAIL another sequence (fa so la ti do)'); }

// Help steps: what the level plays and what is left to sing, by failed tries.
function same(label, got, want) {
  n++;
  if (JSON.stringify(got) === JSON.stringify(want)) return console.log(`ok   ${label}`);
  fail++;
  console.log(`FAIL ${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const C4 = 261.63, played = f => (J.help?.(f).play || []).map(g => g.map(x => Math.round(x)));
const ALL = ['do', 're', 'mi', 'fa', 'so', 'la', 'ti', 'do'];
for (const f of [0, 1]) same(`${f} failures: nothing played`, J.help && played(f), []);
for (const f of [2, 4]) same(`${f} failures: do played`, played(f), [[262]]);
for (const f of [5, 9]) same(`${f} failures: do re mi played`, played(f), [[262, 294, 330]]);
for (const f of [10, 25]) same(`${f} failures: do re mi and la ti do played`, played(f), [[262, 294, 330], [440, 494, 523]]);
for (const f of [0, 4]) same(`${f} failures: all eight to sing`, J.help?.(f).sing, ALL);
same('5 failures: fa so la ti do to sing', J.help?.(5).sing, ['fa', 'so', 'la', 'ti', 'do']);
same('10 failures: fa so to sing', J.help?.(10).sing, ['fa', 'so']);

const passes = (samples, fails) => !!J.passes?.(J.notes(J.track(samples, 48000)), fails);
const step = (label, fails, semis, want, doHz = C4) => same(`${fails} failures: ${label}`, passes(run(doHz, semis, { voice: true }), fails), want);
const REST = [5, 7, 9, 11, 12], MID = [5, 7];
step('the rest alone is not enough yet', 4, REST, false);
step('fa so la ti do passes', 5, REST, true);
step('fa so la ti do an octave down passes', 5, REST, true, C4 / 2);
step('fa so la ti do in another key fails', 5, REST, false, 174.61);
step('a semitone off fails', 5, [5, 7, 10, 11, 12], false);
step('fa so alone is not enough yet', 9, MID, false);
step('fa so passes', 10, MID, true);
step('fa so an octave down passes', 10, MID, true, C4 / 2);
step('off-pitch fa fails', 10, [6, 7], false);
step('off-pitch so fails', 10, [5, 8], false);
step('fa so in another key fails', 10, MID, false, 293.66);
step('so fa fails', 10, [7, 5], false);
step('fa alone fails', 10, [5], false);
step('the whole scale still passes in any key', 10, RIGHT, true, 174.61);

console.log(fail ? `${fail} of ${n} FAILED` : `all ${n} passed`);
process.exit(fail ? 1 : 0);
