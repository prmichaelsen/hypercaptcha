// @scry.entry
// id: code.captchapocalypse-gallery-moderation~6aca1e0b
// kind: code
// status: active
// weight: 0.6
// tags: ["topic:gallery", "gallery", "topic:moderation", "moderation", "topic:spend-meter", "spend-meter", "scope:hypercaptcha", "hypercaptcha", "captchapocalypse"]
// summary: >
//   The "Add to gallery" check for captchapocalypse.com and hypercaptcha.com.
//   One Haiku 5.5 call through the reflecttech gateway judges the CAPTCHA's
//   title and the maker's request. The call's cost (Haiku 5.5, $0.10 / $0.50
//   per million tokens) is added to the SpendMeter whenever the gateway
//   answered with usage. The check has three outcomes: ok, no (stored as
//   rejected for good) and notRun (gateway error status, unreadable answer,
//   thrown error or timeout: nothing is stored, the player may try again).
//   No Cloudflare imports, so scripts/test-gallery-mod.mjs runs it in Node.
//   Also: moderateForGallery, gallerySubmit, gallery moderation cost, haiku
//   price, notRun, did not run vs rejected, SpendMeter add, GALLERY_MOD_PROMPT.
// rationale: >
//   Keeps the gallery check's accounting and its failure handling apart from
//   the Worker routes so both can be tested with the gateway call replaced.
// applies: >
//   changing the gallery moderation prompt or model, changing how the gallery
//   check is priced or counted, handling gateway failures in /api/gallery/add
// seeded_questions:
//   - "How is the gallery moderation call counted against the spend cap?"
//   - "What happens when the gallery check times out?"
//   - "Haiku 5.5 price used by hypercaptcha"
// @scry.entry.end

// Haiku 5.5, dollars per million tokens, prompts up to 100k tokens (every
// gallery check is a few hundred). Cache writes are 1.25x input, reads 0.1x.
// Source: reflection agent/runtime/wake.py _MODEL_PRICING, verified there
// 2026-12-15 against platform.claude.com/docs/en/about-claude/pricing.
export const GALLERY_MOD_MODEL = 'claude-haiku-5-5';
export const HAIKU_PRICE = { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 };

export function haikuCostOf(u) {
  u = u || {};
  return ((u.input_tokens || 0) * HAIKU_PRICE.input + (u.output_tokens || 0) * HAIKU_PRICE.output
    + (u.cache_creation_input_tokens || 0) * HAIKU_PRICE.cacheWrite + (u.cache_read_input_tokens || 0) * HAIKU_PRICE.cacheRead) / 1e6;
}

// Strip code fences and take the first balanced {...} object.
export function firstJson(text) {
  const t = String(text || '').replace(/```(?:json)?/gi, '');
  const i = t.indexOf('{'); if (i < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let k = i; k < t.length; k++) {
    const ch = t[k];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true; else if (ch === '{') depth++; else if (ch === '}' && --depth === 0) { try { return JSON.parse(t.slice(i, k + 1)); } catch { return null; } }
  }
  return null;
}

export const GALLERY_MOD_PROMPT = `You moderate a user-submitted CAPTCHA for a family-friendly public gallery.
The CAPTCHA title is in <title> and the maker's original request is in <request>.
Approve it if the CAPTCHA idea is harmless, creative, or funny.
Reject it only if the title or request contains: hate speech, sexual content, graphic violence, real people's names used negatively, impersonation of real login pages or financial services, or content clearly inappropriate for a general audience.
Reply with JSON only: {"ok":true,"reason":""}`;

// Runs the check. Returns { verdict, reason, cost }:
//   verdict 'ok'     the model approved it
//   verdict 'no'     the model rejected it
//   verdict 'notRun' the check did not produce a verdict: gateway error status,
//                    an answer that cannot be read, a thrown error or a timeout
// cost is the dollars the gateway reported usage for (0 when it reported none).
// `fetchFn` is replaceable so tests need no network.
export async function moderateForGallery(env, title, prompt, fetchFn = fetch) {
  try {
    const r = await fetchFn('https://gateway.reflecttech.ai/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.GATEWAY_TOKEN}`, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: GALLERY_MOD_MODEL, max_tokens: 256,
        messages: [{ role: 'user', content: `${GALLERY_MOD_PROMPT}\n<title>${String(title).slice(0, 100)}</title>\n<request>${String(prompt).slice(0, 400)}</request>` }],
      }),
    });
    if (!r.ok) return { verdict: 'notRun', reason: 'Moderation service unavailable.', cost: 0 };
    const data = await r.json().catch(() => null);
    const cost = haikuCostOf(data && data.usage);
    const j = firstJson(((data && data.content) || []).filter(b => b.type === 'text').map(b => b.text).join(''));
    if (!j || typeof j.ok !== 'boolean') return { verdict: 'notRun', reason: 'Could not read moderation result.', cost };
    return { verdict: j.ok === true ? 'ok' : 'no', reason: String(j.reason || ''), cost };
  } catch (e) {
    console.log('gallery moderation failed', String(e));
    return { verdict: 'notRun', reason: 'Moderation service unavailable.', cost: 0 };
  }
}

// The work of POST /api/gallery/add after the creation's title and request are
// known. deps: { moderate(title, prompt), addCost(usd), store(id, title, verdict) }.
// Returns { status, body, listed }. Only an ok or a no verdict is stored; a check
// that did not run stores nothing, so the next press runs it again.
export async function gallerySubmit(deps, id, title, prompt) {
  const mod = await deps.moderate(title, prompt);
  if (mod.cost > 0) { try { await deps.addCost(mod.cost); } catch (e) { console.log('gallery cost not counted', String(e)); } }
  if (mod.verdict === 'notRun') return { status: 503, body: { ok: false, notRun: true }, listed: false };
  await deps.store(id, title, mod.verdict === 'ok' ? 'ok' : 'rejected');
  if (mod.verdict !== 'ok') return { status: 200, body: { ok: false, rejected: true }, listed: false };
  return { status: 200, body: { ok: true }, listed: true };
}
