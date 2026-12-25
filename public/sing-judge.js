/* Note judge for the singing level (/sing-solfege). Pure functions, no DOM, no
   network: microphone samples go in, pass or fail comes out, and nothing is kept.
   The notes to sing are data: SEQUENCE, a list of scale degrees. Movable do: the
   first note sung sets the key; every later note is judged by its interval from
   it, in any octave, within TOLERANCE cents.
   A take is timed like karaoke: a count-in, then one beat per note. Help by failed
   tries: from 2 the level plays do on its beat, from 5 do re mi, from 10 do re mi
   and la ti do. Only the other beats are the player's, and only what the microphone
   heard on those beats is judged, so the speaker cannot sing for anyone.
   Tests: scripts/test-sing-judge.mjs */
(function (root) {
  const TOLERANCE = 50;   // cents
  const SEQUENCE = ['do', 're', 'mi', 'fa', 'so', 'la', 'ti', 'do'];  // the notes to sing, in order
  const DEGREE = { do: 0, re: 200, mi: 400, fa: 500, so: 700, la: 900, ti: 1100 };  // cents above do
  const DO_HZ = 261.63;   // the key of the played notes (C4)
  // where each note of the sequence is played: rising, so the last do is an octave up
  const PLAYED = SEQUENCE.reduce((a, name) => { let c = DEGREE[name]; while (a.length && c < a[a.length - 1]) c += 1200; return [...a, c]; }, [])
    .map(c => DO_HZ * 2 ** (c / 1200));
  const WINDOW = 2048, HOP_MS = 25;
  const MIN_RMS = 0.008;  // quieter than this is silence
  const CLARITY = 0.15;   // YIN threshold: lower means "clearly a tone"
  const FMIN = 70, FMAX = 1100;
  const STEP = 70;        // a frame this far from the current note starts another
  const MIN_NOTE_MS = 140;
  const BREATH_MS = 70;   // a silence this long separates two notes
  const BEAT_MS = 800;    // one note of the sequence
  const COUNT_IN = 3;     // beats before the first note
  const TONE_MS = 450;    // a played note; the rest of its beat is left for its echo to die
  const LATE_MS = 300;    // how far into the next beat a singer may still be on this note
  const slotStart = i => (COUNT_IN + i) * BEAT_MS;   // ms from the start of the take
  const TAKE_MS = slotStart(SEQUENCE.length) + LATE_MS + 200;

  // YIN (de Cheveigné and Kawahara 2002). Returns Hz, or null for silence/noise.
  function detect(buf, sr) {
    let e = 0;
    for (let i = 0; i < buf.length; i++) e += buf[i] * buf[i];
    if (Math.sqrt(e / buf.length) < MIN_RMS) return null;
    const tmax = Math.min(Math.floor(sr / FMIN), buf.length >> 1), tmin = Math.floor(sr / FMAX);
    const W = buf.length - tmax, d = new Float32Array(tmax + 1);
    let sum = 0;
    d[0] = 1;
    for (let tau = 1; tau <= tmax; tau++) {
      let s = 0;
      for (let i = 0; i < W; i++) { const x = buf[i] - buf[i + tau]; s += x * x; }
      sum += s;
      d[tau] = sum ? s * tau / sum : 1;
    }
    for (let tau = tmin; tau < tmax; tau++) {
      if (d[tau] >= CLARITY) continue;
      while (tau + 1 < tmax && d[tau + 1] < d[tau]) tau++;
      const a = d[tau - 1], b = d[tau], c = d[tau + 1], den = a - 2 * b + c;
      return sr / (tau + (den ? (a - c) / (2 * den) : 0));
    }
    return null;
  }

  const frame = (buf, sr, t) => { const f = detect(buf, sr); return { t, cents: f ? 1200 * Math.log2(f / 440) : null }; };

  // A whole recording to frames, for tests. The level builds the same frames live.
  function track(samples, sr) {
    const out = [], hop = Math.round(sr * HOP_MS / 1000);
    for (let i = 0; i + WINDOW <= samples.length; i += hop) out.push(frame(samples.subarray(i, i + WINDOW), sr, i / sr * 1000));
    return out;
  }

  const median = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  // Frames to distinct sung notes: stretches of steady pitch. Glides and blips are
  // too short to count; a note the detector briefly lost is joined back together.
  function notes(frames) {
    const runs = [];
    let cur = null;
    const close = () => { if (cur && cur.end - cur.start + HOP_MS >= MIN_NOTE_MS) runs.push(cur); cur = null; };
    frames.forEach((f, i) => {
      if (f.cents === null) { if (cur && f.t - cur.end >= BREATH_MS) close(); return; }
      // median of three neighbours removes single wrong-octave frames
      const near = [frames[i - 1], f, frames[i + 1]].filter(x => x && x.cents !== null).map(x => x.cents);
      const c = near.length === 3 ? median(near) : f.cents;
      if (cur && Math.abs(c - median(cur.all)) > STEP) close();
      if (!cur) cur = { start: f.t, end: f.t, all: [c] };
      else { cur.end = f.t; cur.all.push(c); }
    });
    close();
    const out = [];
    for (const r of runs) {
      const last = out[out.length - 1];
      if (last && r.start - last.end < BREATH_MS + HOP_MS && Math.abs(median(r.all) - median(last.all)) <= STEP * 0.7) { last.end = r.end; last.all.push(...r.all); }
      else out.push(r);
    }
    return out.map(r => ({ cents: median(r.all), ms: r.end - r.start + HOP_MS, start: r.start, end: r.end + HOP_MS }));
  }

  // each note against base + its degree; the distance is folded into -600..600 so any octave counts
  const matches = (sung, sequence, base) => sung.length === sequence.length && sung.every((n, i) =>
    Math.abs(((((n.cents - base - DEGREE[sequence[i]]) % 1200) + 1800) % 1200) - 600) <= TOLERANCE);

  // the whole run in the singer's own key
  const judge = (sung, sequence = SEQUENCE) => !!sung.length && matches(sung, sequence, sung[0].cents - DEGREE[sequence[0]]);

  // Which beats the level plays and which the player sings, after `fails` failed tries.
  function help(fails) {
    const lead = fails >= 5 ? 3 : fails >= 2 ? 1 : 0, tail = fails >= 10 ? 3 : 0;
    const given = [], sing = [];
    SEQUENCE.forEach((_, i) => (i < lead || i >= SEQUENCE.length - tail ? given : sing).push(i));
    return { given, sing };
  }

  /* A timed take after `fails` failed ones: frames carry ms from the start of the take.
     A played beat is never listened to: the microphone counts as silent there, and on
     the count-in. The player may run late into the next beat only if it is theirs too.
     Each of their beats is judged on the note that covers most of it.
     The notes must fit the played key (do = C4). While do re mi are not yet given they
     may instead be in the singer's own key, and with nothing played at all the whole
     run also passes at any tempo. Any octave counts throughout. */
  function judgeTake(frames, fails = 0) {
    const { given, sing } = help(fails);
    if (!given.length && judge(notes(frames))) return true;
    const open = sing.map(i => [slotStart(i), slotStart(i + 1) + (given.includes(i + 1) ? 0 : LATE_MS)]);
    const heard = notes(frames.map(f => open.some(([a, b]) => f.t >= a && f.t < b) ? f : { t: f.t, cents: null }));
    const sung = sing.map(i => {
      const covers = n => Math.min(n.end, slotStart(i + 1)) - Math.max(n.start, slotStart(i));
      return heard.filter(n => covers(n) > 0).sort((a, b) => covers(b) - covers(a))[0];
    });
    if (sung.some(n => !n)) return false;
    const names = sing.map(i => SEQUENCE[i]), c4 = 1200 * Math.log2(DO_HZ / 440);
    return matches(sung, names, c4) || (given.length < 3 && matches(sung, names, sung[0].cents - DEGREE[names[0]]));
  }

  root.SingJudge = { SEQUENCE, TOLERANCE, WINDOW, HOP_MS, PLAYED, BEAT_MS, COUNT_IN, TONE_MS, TAKE_MS, slotStart, detect, frame, track, notes, judge, help, judgeTake, judgeSamples: (s, sr, sequence) => judge(notes(track(s, sr)), sequence) };
})(typeof window !== 'undefined' ? window : globalThis);
