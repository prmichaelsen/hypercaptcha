// Note judge for the "sing so la fa ti do" level (public/sing-judge.js), fed with
// generated sine and voice-like tones. Usage: node scripts/test-sing-judge.mjs
await import('../public/sing-judge.js');
const J = globalThis.SingJudge;

// Semitones above do. so la fa ti do, with do resolving upward from ti.
const SO = 7, LA = 9, FA = 5, TI = 11, DO = 12;
const RIGHT = [SO, LA, FA, TI, DO];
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
// Five sung notes with a short breath between them.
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
check('do an octave down', run(261.63, [SO, LA, FA, TI, 0], { voice: true }), true);
check('35 cents off here and there', run(261.63, RIGHT, { cents: [0, 35, -35, 35, -35] }), true);

// Untidy but right: scooping up into each note, and sliding from note to note.
const scooped = render([{ ms: 300 }, ...RIGHT.flatMap(s => [{ f: hz(220, s, -250), to: hz(220, s), ms: 90, legato: true }, { f: hz(220, s), ms: 450, legato: true }, { ms: 150 }])], { voice: true });
check('scoops into each note', scooped, true);
const slid = render([{ ms: 300 }, ...RIGHT.flatMap((s, i) => [{ f: hz(220, s), ms: 450, legato: true }, ...(i < 4 ? [{ f: hz(220, s), to: hz(220, RIGHT[i + 1]), ms: 100, legato: true }] : [])]), { ms: 300 }], { voice: true });
check('slides between notes', slid, true);

// Fail: pitch.
for (let i = 0; i < 5; i++) for (const d of [1, -1]) {
  const semis = RIGHT.slice(); semis[i] += d;
  check(`note ${i + 1} a semitone ${d > 0 ? 'sharp' : 'flat'}`, run(261.63, semis, { voice: true }), false);
}
check('one note 70 cents off', run(261.63, RIGHT, { cents: [0, 0, 70, 0, 0] }), false);

// Fail: completeness and order.
for (let i = 0; i < 5; i++) check(`note ${i + 1} missing`, run(261.63, RIGHT.filter((_, k) => k !== i), { voice: true }), false);
check('first two swapped', run(261.63, [LA, SO, FA, TI, DO]), false);
check('reversed', run(261.63, RIGHT.slice().reverse()), false);
check('a scale, do re mi fa so', run(261.63, [0, 2, 4, 5, 7], { voice: true }), false);
check('a sixth note', run(261.63, [...RIGHT, SO], { voice: true }), false);
check('one held note', render([{ f: 261.63, ms: 3000 }], { voice: true }), false);
check('five equal notes', run(261.63, [0, 0, 0, 0, 0]), false);
check('a siren', render([{ f: 200, to: 800, ms: 3000, legato: true }, { f: 800, to: 200, ms: 3000, legato: true }]), false);

// Fail: nothing sung.
check('silence', render([{ ms: 3000 }]), false);
check('room noise only', render([{ ms: 3000 }], { noise: 0.05 }), false);

console.log(fail ? `${fail} of ${n} FAILED` : `all ${n} passed`);
process.exit(fail ? 1 : 0);
