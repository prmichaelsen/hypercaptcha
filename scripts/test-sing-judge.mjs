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
check('one note 70 cents off passes', run(261.63, RIGHT, { cents: [0, 0, 70] }), true);
check('one note 90 cents off', run(261.63, RIGHT, { cents: [0, 0, 90] }), false);
check('first note 45 cents flat, the rest sharp', run(220, RIGHT, { voice: true, cents: [-45, 20, 20, 20, 20, 20, 20, 20] }), true);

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

// The timed take: a count-in, then one beat per note. Helper notes sound on their own
// beats; only the other beats are the player's and only those are judged.
function same(label, got, want) {
  n++;
  if (JSON.stringify(got) === JSON.stringify(want)) return console.log(`ok   ${label}`);
  fail++;
  console.log(`FAIL ${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const C4 = 261.63, ALL8 = [0, 1, 2, 3, 4, 5, 6, 7];
const GIVEN = { 0: [], 1: [], 2: [0], 4: [0], 5: [0, 1, 2], 9: [0, 1, 2], 10: [0, 1, 2, 5, 6, 7], 25: [0, 1, 2, 5, 6, 7] };
for (const [f, given] of Object.entries(GIVEN)) {
  same(`${f} failures: beats played for you`, J.help(+f).given, given);
  same(`${f} failures: beats to sing`, J.help(+f).sing, ALL8.filter(i => !given.includes(i)));
}
const { BEAT_MS: BEAT, TONE_MS: TONE, TAKE_MS: TAKE, slotStart } = J;
n++;
if (BEAT > 0 && TONE > 0 && TONE <= BEAT - 300 && slotStart(0) >= 2 * BEAT) console.log('ok   a count-in, and at least 300 ms after each played note for its echo');
else { fail++; console.log('FAIL beat grid', BEAT, TONE); }

// A take as the microphone hears it: the player's notes {slot: semitones} on the beat (late
// by `late` ms), plus the speaker's helper notes leaking back `latency` ms after they start.
function take(fails, sung, { doHz = C4, late = 100, len = 550, echo = 0, latency = 150, voice = true } = {}) {
  const sr = 48000, out = new Float32Array(Math.round(TAKE * sr / 1000));
  const put = (at, hzz, ms, amp, asVoice) => {
    const s = render([{ f: hzz, ms }], { sr, voice: asVoice, amp, noise: 0 }), from = Math.round(at * sr / 1000);
    for (let i = 0; i < s.length && from + i < out.length; i++) if (from + i >= 0) out[from + i] += s[i];
  };
  for (const [i, semis] of Object.entries(sung)) put(slotStart(+i) + late, hz(doHz, semis), len, 0.2, voice);
  if (echo) for (const i of J.help(fails).given) put(slotStart(i) + latency, J.PLAYED[i], TONE, echo, false);
  return J.track(out, sr);
}
const only = slots => Object.fromEntries(slots.map(i => [i, RIGHT[i]]));
const judged = (label, fails, sung, want, o) => same(`${fails} failures: ${label}`, J.judgeTake(take(fails, sung, o), fails), want);

for (const fails of [0, 2, 5, 10]) {
  const { sing } = J.help(fails);
  judged('singing only the gaps passes', fails, only(sing), true);
  judged('gaps only, with the speaker loud in the mic', fails, only(sing), true, { echo: 0.4 });
  judged('gaps only, slow speaker (280 ms)', fails, only(sing), true, { echo: 0.4, latency: 280 });
  judged('an octave down', fails, only(sing), true, { doHz: C4 / 2, echo: 0.2 });
  judged('400 ms late', fails, only(sing), true, { late: 400, echo: 0.2 });
  judged('200 ms early', fails, only(sing), true, { late: -200, echo: 0.2 });
  judged('the player silent, the speaker alone', fails, {}, false, { echo: 0.4 });
  judged('the player silent, a slow speaker', fails, {}, false, { echo: 0.6, latency: 300 });
  judged('the first gap left out', fails, only(sing.slice(1)), false, { echo: 0.2 });
  judged('the last gap left out', fails, only(sing.slice(0, -1)), false, { echo: 0.2 });
  judged('one gap a semitone sharp', fails, { ...only(sing), [sing[1]]: RIGHT[sing[1]] + 1 }, false, { echo: 0.2 });
  judged('singing along with every beat', fails, only(ALL8), true, { echo: 0.2 });
}
judged('another key passes, nothing is played', 0, only(ALL8), true, { doHz: 174.61 });
judged('another key passes, only do was played', 2, only(J.help(2).sing), true, { doHz: 174.61, echo: 0.2 });
judged('another key passes on five notes', 5, only(J.help(5).sing), true, { doHz: 174.61, echo: 0.2 });
judged('fa so in another key fails', 10, only(J.help(10).sing), false, { doHz: 293.66, echo: 0.2 });
same('0 failures: the whole run off the beat still passes', J.judgeTake(J.track(run(C4, RIGHT, { ms: 300, gap: 100, voice: true }), 48000), 0), true);

// The right notes in order pass at any speed, whatever the beat says.
for (const fails of [0, 2, 5]) {
  const { sing } = J.help(fails), at = J.slotStart(sing[0]);
  for (const [label, ms, gap, wait] of [['fast', 300, 100, 0], ['dragging', 600, 200, 0], ['600 ms late', 600, 140, 600]]) {
    const notes = semis => semis.flatMap(s => [{ f: hz(C4, s), ms }, { ms: gap }]);
    const frames = semis => J.track(render([{ ms: at + wait }, ...notes(semis), { ms: 300 }], { voice: true }), 48000).filter(f => f.t < J.TAKE_MS);
    const right = sing.map(i => RIGHT[i]);
    if (at + wait + right.length * (ms + gap) > J.TAKE_MS) continue;   // does not fit in the take
    same(`${fails} failures, ${label}: in order passes`, J.judgeTake(frames(right), fails), true);
    same(`${fails} failures, ${label}: a wrong note fails`, J.judgeTake(frames(right.map((s, k) => k === 2 ? s + 1 : s)), fails), false);
  }
}
const cough = render([{ ms: 2400 }, { f: 130, ms: 180 }, { ms: 200 }, ...RIGHT.flatMap(s => [{ f: hz(C4, s), ms: 500 }, { ms: 150 }])], { voice: true });
same('a short extra before the run is ignored', J.judgeTake(J.track(cough, 48000), 0), true);

// The readout: what was heard for each beat, in cents off the key.
const read = J.explain(take(2, { ...only(J.help(2).sing), 3: RIGHT[3] + 1 }), 2);
same('readout: do was played', read.notes[0], { name: 'do', given: true });
same('readout: fa about a semitone sharp', Math.abs(read.notes[3].off - 100) <= 10, true);
same('readout: mi on pitch', Math.abs(read.notes[2].off) <= 10, true);
same('readout: silence hears nothing', J.explain(take(0, {}), 0).notes.map(x => x.off), ALL8.map(() => null));

console.log(fail ? `${fail} of ${n} FAILED` : `all ${n} passed`);
process.exit(fail ? 1 : 0);
