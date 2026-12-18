// Tests the smell and circle judges' accounting, cap and rate limit, with the
// gateway call replaced. No network, no Cloudflare. Run: node scripts/test-judges.mjs
import { judgeSmell, judgeCircle } from '../src/judges.js';
import { haikuCostOf } from '../src/gallery-mod.js';

let fail = 0;
const check = (label, cond, extra = '') => {
  if (!cond) { fail++; console.log(`FAIL ${label} ${extra}`); } else console.log(`ok   ${label}`);
};

const usage = { input_tokens: 300, output_tokens: 25 };
const reply = (text, status = 200, u = usage) => async () =>
  new Response(JSON.stringify({ content: [{ type: 'text', text }], usage: u }), { status });

const SMELL_FAILED = { pass: true, verdict: "Our nose expert is out today. You know what, we'll give it to you.", fallback: true };
const PNG = 'iVBORw0KGgo' + 'A'.repeat(40);
const CIRCLE_BODY = { image: PNG, metrics: { roundness: 90, aspect: 1.1, laps: 1, endGap: 3 } };

const req = (body, ip = '1.1.1.1') => new Request('https://x.test/api', {
  method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(body),
});

// One run of a judge against a fake gateway and a fake meter.
async function run(judge, body, { fetchFn, budgetOk = async () => true, addCost, env = {} } = {}) {
  const calls = { gateway: 0, added: [] };
  const deps = {
    fetchFn: async (...a) => { calls.gateway++; return fetchFn(...a); },
    budgetOk,
    addCost: addCost || (usd => { calls.added.push(usd); }),
  };
  const res = await judge(req(body), { GATEWAY_TOKEN: 't', ...env }, deps);
  return { out: await res.json(), status: res.status, calls };
}
const smell = (o) => run(judgeSmell, { answer: 'cold mint' }, o);
const circle = (o) => run(judgeCircle, CIRCLE_BODY, o);

check('price: 300 in + 25 out', Math.abs(haikuCostOf(usage) - (300 * 0.1 + 25 * 0.5) / 1e6) < 1e-12);

// --- smell ---
{
  const r = await smell({ fetchFn: reply('{"pass":true,"verdict":"Cold. Plausible."}') });
  check('smell: verdict read', r.out.pass === true && r.out.verdict === 'Cold. Plausible.' && !r.out.fallback);
  check('smell: cost above zero added', r.calls.added.length === 1 && r.calls.added[0] > 0, JSON.stringify(r.calls.added));
}
{
  const r = await smell({ fetchFn: reply('{"pass":false,"verdict":"Bacon is warm."}') });
  check('smell: fail verdict read and counted', r.out.pass === false && r.calls.added.length === 1 && r.calls.added[0] > 0);
}
{
  const r = await smell({ fetchFn: reply('I cannot say.') });
  check('smell: unreadable reply gives the failed-call answer', JSON.stringify(r.out) === JSON.stringify(SMELL_FAILED), JSON.stringify(r.out));
  check('smell: unreadable reply is still counted', r.calls.added.length === 1 && r.calls.added[0] > 0);
}
{
  const r = await smell({ fetchFn: reply('down', 502) });
  check('smell: gateway error gives the failed-call answer, nothing counted', JSON.stringify(r.out) === JSON.stringify(SMELL_FAILED) && r.calls.added.length === 0);
}
{
  const r = await smell({ fetchFn: async () => { throw new Error('boom'); } });
  check('smell: thrown call gives the failed-call answer', JSON.stringify(r.out) === JSON.stringify(SMELL_FAILED));
}
{
  const r = await smell({ fetchFn: reply('{"pass":true,"verdict":"x"}'), budgetOk: async () => false });
  check('smell: cap reached, no gateway call', r.calls.gateway === 0);
  check('smell: cap reached, failed-call answer', JSON.stringify(r.out) === JSON.stringify(SMELL_FAILED));
  check('smell: cap reached, nothing counted', r.calls.added.length === 0);
}
{
  const r = await smell({ fetchFn: reply('{"pass":true,"verdict":"Cold."}'), addCost: () => { throw new Error('meter down'); } });
  check('smell: meter add throws, answer unchanged', r.out.pass === true && r.out.verdict === 'Cold.' && !r.out.fallback);
}
{
  const r = await smell({ fetchFn: reply('{"pass":true,"verdict":"Cold."}'), budgetOk: async () => { throw new Error('meter down'); } });
  check('smell: meter read throws, call goes ahead, answer unchanged', r.calls.gateway === 1 && r.out.pass === true && r.out.verdict === 'Cold.');
}
{
  const limiter = { n: 0, limit: async function () { return { success: ++this.n <= 20 }; } };
  let last, gw = 0;
  for (let i = 0; i < 25; i++) {
    last = await smell({ fetchFn: reply('{"pass":true,"verdict":"Cold."}'), env: { SMELL_LIMIT: limiter } });
    gw += last.calls.gateway;
  }
  check('smell: over the rate limit, gateway calls stop at 20', gw === 20, String(gw));
  check('smell: over the rate limit, failed-call answer', JSON.stringify(last.out) === JSON.stringify(SMELL_FAILED));
}
{
  const r = await smell({ fetchFn: reply('{"pass":true,"verdict":"Cold."}'), env: { SMELL_LIMIT: { limit: async () => { throw new Error('limiter down'); } } } });
  check('smell: limiter throws, call goes ahead', r.calls.gateway === 1 && r.out.pass === true);
}
{
  const r = await run(judgeSmell, { answer: '  ' }, { fetchFn: reply('') });
  check('smell: empty answer asks, no gateway call', r.out.pass === false && r.out.verdict === 'Please describe a smell.' && r.calls.gateway === 0);
}

// --- circle ---
{
  const r = await circle({ fetchFn: reply('{"verdict":"pass","shape":"circle","reply":"Round enough."}') });
  check('circle: verdict read', r.out.verdict === 'pass' && r.out.shape === 'circle' && r.out.reply === 'Round enough.');
  check('circle: cost above zero added', r.calls.added.length === 1 && r.calls.added[0] > 0);
}
{
  const r = await circle({ fetchFn: reply('not json at all') });
  check('circle: unreadable reply gives {fallback:true}', JSON.stringify(r.out) === '{"fallback":true}' && r.status === 200);
  check('circle: unreadable reply is still counted', r.calls.added.length === 1 && r.calls.added[0] > 0);
}
{
  const r = await circle({ fetchFn: reply('{"verdict":"maybe"}') });
  check('circle: verdict that is not pass or fail gives {fallback:true}, counted', JSON.stringify(r.out) === '{"fallback":true}' && r.calls.added.length === 1);
}
{
  const r = await circle({ fetchFn: reply('down', 500) });
  check('circle: gateway error gives {fallback:true}, nothing counted', JSON.stringify(r.out) === '{"fallback":true}' && r.calls.added.length === 0);
}
{
  const r = await circle({ fetchFn: reply('{"verdict":"pass"}'), budgetOk: async () => false });
  check('circle: cap reached, no gateway call', r.calls.gateway === 0);
  check('circle: cap reached, {fallback:true}', JSON.stringify(r.out) === '{"fallback":true}' && r.calls.added.length === 0);
}
{
  const r = await circle({ fetchFn: reply('{"verdict":"fail","shape":"oval","reply":"Egg."}'), addCost: () => { throw new Error('meter down'); } });
  check('circle: meter add throws, answer unchanged', r.out.verdict === 'fail' && r.out.shape === 'oval');
}
{
  const r = await circle({ fetchFn: reply('{"verdict":"pass"}'), budgetOk: async () => { throw new Error('meter down'); } });
  check('circle: meter read throws, call goes ahead', r.calls.gateway === 1 && r.out.verdict === 'pass');
}
{
  const r = await circle({ fetchFn: reply('{"verdict":"pass"}'), env: { CIRCLE_LIMIT: { limit: async () => ({ success: false }) } } });
  check('circle: over the rate limit, no gateway call, {fallback:true}', r.calls.gateway === 0 && JSON.stringify(r.out) === '{"fallback":true}');
}
{
  const r = await run(judgeCircle, { image: 'nope', metrics: CIRCLE_BODY.metrics }, { fetchFn: reply('') });
  check('circle: bad image is still a 400 with no gateway call', r.status === 400 && r.calls.gateway === 0);
}

console.log(fail ? `${fail} FAILED` : 'all passed');
process.exit(fail ? 1 : 0);
