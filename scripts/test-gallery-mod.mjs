// Tests the gallery check's accounting and its three outcomes, with the gateway
// call replaced. No network, no Cloudflare. Run: node scripts/test-gallery-mod.mjs
import { moderateForGallery, gallerySubmit, haikuCostOf } from '../src/gallery-mod.js';

let fail = 0;
const check = (label, cond, extra = '') => {
  if (!cond) { fail++; console.log(`FAIL ${label} ${extra}`); } else console.log(`ok   ${label}`);
};

const env = { GATEWAY_TOKEN: 'test' };
const usage = { input_tokens: 400, output_tokens: 20 };
const reply = (text, status = 200, u = usage) =>
  async () => new Response(JSON.stringify({ content: [{ type: 'text', text }], usage: u }), { status });

// Runs gallerySubmit against a fake gateway, a fake meter and a fake store.
async function run(fetchFn) {
  const meter = { added: [] };
  const store = { rows: [] };
  const out = await gallerySubmit({
    moderate: (t, p) => moderateForGallery(env, t, p, fetchFn),
    addCost: usd => { meter.added.push(usd); },
    store: (id, title, verdict) => { store.rows.push({ id, title, verdict }); },
  }, 'a'.repeat(20), 'Title', 'a request');
  return { out, meter, store };
}

// Price: Haiku 5.5 is $0.10 in / $0.50 out per million tokens.
check('price: 400 in + 20 out', Math.abs(haikuCostOf(usage) - (400 * 0.1 + 20 * 0.5) / 1e6) < 1e-12);

// ok verdict: cost added above zero, stored ok, listed.
{
  const { out, meter, store } = await run(reply('{"ok":true,"reason":""}'));
  check('ok: body ok', out.body.ok === true && out.status === 200 && out.listed === true);
  check('ok: cost above zero added', meter.added.length === 1 && meter.added[0] > 0, JSON.stringify(meter.added));
  check('ok: stored ok', store.rows.length === 1 && store.rows[0].verdict === 'ok');
}
// no verdict: cost added above zero, stored rejected, not listed.
{
  const { out, meter, store } = await run(reply('{"ok":false,"reason":"nope"}'));
  check('no: body rejected', out.body.rejected === true && out.body.ok === false && out.listed === false);
  check('no: cost above zero added', meter.added.length === 1 && meter.added[0] > 0);
  check('no: stored rejected', store.rows.length === 1 && store.rows[0].verdict === 'rejected');
}
// code-fenced JSON still reads.
{
  const { out } = await run(reply('```json\n{"ok":true}\n```'));
  check('fenced json reads as ok', out.body.ok === true);
}
// did not run: nothing stored, not listed, not "rejected".
const notRun = (label, out, store) => {
  check(`${label}: nothing stored`, store.rows.length === 0);
  check(`${label}: notRun, not rejected`, out.body.notRun === true && out.body.rejected === undefined && out.body.ok === false && out.listed === false);
  check(`${label}: status 503`, out.status === 503);
};
{
  const r = await run(reply('upstream down', 502));
  notRun('error status', r.out, r.store);
  check('error status: no cost (no usage reported)', r.meter.added.length === 0);
}
{
  const r = await run(reply('I cannot answer in JSON, sorry'));
  notRun('unreadable answer', r.out, r.store);
  check('unreadable answer: gateway usage still counted', r.meter.added.length === 1 && r.meter.added[0] > 0);
}
{
  const r = await run(reply('{"nope":1}'));
  notRun('json without ok', r.out, r.store);
}
{
  const r = await run(async () => { throw new Error('boom'); });
  notRun('thrown error', r.out, r.store);
}
{
  const r = await run(async () => { const e = new Error('timed out'); e.name = 'TimeoutError'; throw e; });
  notRun('timeout', r.out, r.store);
}
{
  const r = await run(async () => new Response('not json at all', { status: 200 }));
  notRun('body that is not json', r.out, r.store);
}
// A meter that throws must not turn a verdict into a failure.
{
  const store = { rows: [] };
  const out = await gallerySubmit({
    moderate: async () => ({ verdict: 'ok', reason: '', cost: 0.0001 }),
    addCost: () => { throw new Error('meter down'); },
    store: (id, t, v) => store.rows.push(v),
  }, 'a'.repeat(20), 't', 'p');
  check('meter failure: verdict still stored and listed', out.listed === true && store.rows[0] === 'ok');
}
// Second press after a notRun runs the check again (nothing was stored, so the
// handler's entryFor() finds no entry); modelled here as two submits.
{
  let calls = 0; const store = { rows: [] };
  const deps = {
    moderate: async () => (++calls === 1 ? { verdict: 'notRun', reason: '', cost: 0 } : { verdict: 'ok', reason: '', cost: 0.0001 }),
    addCost: () => {}, store: (i, t, v) => store.rows.push(v),
  };
  const a = await gallerySubmit(deps, 'a'.repeat(20), 't', 'p');
  const b = await gallerySubmit(deps, 'a'.repeat(20), 't', 'p');
  check('retry after notRun: first not stored, second listed', a.body.notRun === true && b.body.ok === true && store.rows.length === 1);
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
