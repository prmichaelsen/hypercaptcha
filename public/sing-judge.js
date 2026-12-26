/* Note judge for the singing level (/sing-solfege). Pure functions, no DOM, no
   network: microphone samples go in, pass or fail comes out, and nothing is kept.
   The notes to sing are data: SEQUENCE, a list of scale degrees. Movable do: the
   key is the one that best fits all the notes sung; each is judged against it, in
   any octave, within TOLERANCE cents.
   A take is timed like karaoke: a count-in, then one beat per note. Help by failed
   tries: from 2 the level plays do on its beat, from 5 do re mi, from 10 do re mi
   and la ti do. Only the other beats are the player's, and only what the microphone
   heard outside the played beats is judged, so the speaker cannot sing for anyone.
   The beat guides but does not bind: the right notes in order pass at any speed.
   Tests: scripts/test-sing-judge.mjs */
(function (root) {
  const TOLERANCE = 75;   // cents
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

  const wrap = c => (((c % 1200) + 1800) % 1200) - 600;   // any octave: -600..600
  const c4 = () => 1200 * Math.log2(DO_HZ / 440);

  /* The singer's own key: the one that best fits all their notes, so one slightly-off
     note (the first included) does not drag the others. Each note is tried as the
     anchor and the median of the rest's distance from it sets the key; the first
     anchor that puts every note within TOLERANCE wins, else the closest one. */
  function ownKey(sung, names) {
    let best = null;
    for (let i = 0; i < sung.length; i++) {
      const a = sung[i].cents - DEGREE[names[i]];
      const key = a + median(sung.map((n, k) => wrap(n.cents - DEGREE[names[k]] - a)));
      const worst = Math.max(...offs(sung, names, key).map(Math.abs));
      if (!best || worst < best.worst) best = { key, worst };
    }
    return best;
  }
  const offs = (sung, names, key) => sung.map((n, i) => wrap(n.cents - key - DEGREE[names[i]]));

  // the key these notes pass in, or null. `own`: the singer's key is allowed, not only the played one
  function keyOf(sung, names, own) {
    if (!sung.length || sung.length !== names.length) return null;
    if (offs(sung, names, c4()).every(o => Math.abs(o) <= TOLERANCE)) return c4();
    const k = own && ownKey(sung, names);
    return k && k.worst <= TOLERANCE ? k.key : null;
  }

  // the whole run in the singer's own key
  const judge = (sung, sequence = SEQUENCE) => sung.length === sequence.length && !!sung.length && ownKey(sung, sequence).worst <= TOLERANCE;

  // drop up to two short extras (a breath, a cough, the tail of a played note sung along with)
  function trim(list, count) {
    const out = list.slice();
    for (let drop = 0; drop < 2 && out.length > count; drop++) {
      const short = out.reduce((a, b) => b.ms < a.ms ? b : a);
      if (short.ms >= 0.5 * median(out.map(n => n.ms))) break;
      out.splice(out.indexOf(short), 1);
    }
    return out;
  }

  // Which beats the level plays and which the player sings, after `fails` failed tries.
  function help(fails) {
    const lead = fails >= 5 ? 3 : fails >= 2 ? 1 : 0, tail = fails >= 10 ? 3 : 0;
    const given = [], sing = [];
    SEQUENCE.forEach((_, i) => (i < lead || i >= SEQUENCE.length - tail ? given : sing).push(i));
    return { given, sing };
  }

  /* A timed take after `fails` failed ones: frames carry ms from the start of the take.
     A played beat is never listened to: the microphone counts as silent there, and on
     the count-in. The player passes by singing their notes in order at any speed, or,
     failing that, each one on its beat (late into the next is fine if that one is
     theirs too), judged on the note that covers most of it.
     The notes must fit the played key (do = C4) or, while the player sings at least
     five of them, the singer's own key. Any octave counts throughout.
     Returns { ok, heard, notes }: what was heard for each beat, `off` in cents. */
  function explain(frames, fails = 0) {
    const { given, sing } = help(fails);
    const names = sing.map(i => SEQUENCE[i]), own = sing.length >= 5;
    const open = sing.map(i => [slotStart(i), slotStart(i + 1) + (given.includes(i + 1) ? 0 : LATE_MS)]);
    const heard = notes(frames.map(f => open.some(([a, b]) => f.t >= a && f.t < b) ? f : { t: f.t, cents: null }));
    const lists = [trim(heard, sing.length)];
    if (!given.length) lists.unshift(trim(notes(frames), sing.length));   // an early start counts too
    const onBeat = sing.map(i => {
      const covers = n => Math.min(n.end, slotStart(i + 1)) - Math.max(n.start, slotStart(i));
      return heard.filter(n => covers(n) > 0).sort((a, b) => covers(b) - covers(a))[0];
    });
    if (onBeat.every(n => n)) lists.push(onBeat);
    const hit = lists.find(l => keyOf(l, names, own) !== null);
    // for the readout: the passing notes, else the in-order ones, else those on the beats
    const shown = hit || lists.find(l => l.length === sing.length) || onBeat;
    const got = shown.map((n, k) => ({ n, name: names[k] })).filter(x => x.n);
    const key = !got.length ? 0 : own ? ownKey(got.map(x => x.n), got.map(x => x.name)).key : c4();
    return { ok: !!hit, heard: heard.length, tolerance: TOLERANCE,
      notes: SEQUENCE.map((name, i) => {
        const k = sing.indexOf(i), n = shown[k];
        return k < 0 ? { name, given: true } : { name, off: n ? Math.round(wrap(n.cents - key - DEGREE[name])) : null };
      }) };
  }
  const judgeTake = (frames, fails = 0) => explain(frames, fails).ok;

  root.SingJudge = { SEQUENCE, TOLERANCE, WINDOW, HOP_MS, PLAYED, BEAT_MS, COUNT_IN, TONE_MS, TAKE_MS, slotStart, detect, frame, track, notes, judge, help, explain, judgeTake, judgeSamples: (s, sr, sequence) => judge(notes(track(s, sr)), sequence) };
})(typeof window !== 'undefined' ? window : globalThis);
