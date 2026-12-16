// Link-preview (og:image) cards, portrait 840x1200: the CAPTCHA's blue header on
// the top edge, its picture, and a footer naming the domain the link was served
// from. Built-in levels use pre-rendered files in public/og/<domain>/<slug>.png
// (scripts/og/build-level-cards.py). Player CAPTCHAs (/c/<id>) are rendered once
// with Browser Rendering and kept in R2; never rendered per request.
import puppeteer from '@cloudflare/puppeteer';
import { THUMB_KEY } from './thumb.js';

export const OG_W = 840, OG_H = 1200;
export const OG_VER = '1';
const DOMAINS = ['hypercaptcha.com', 'captchapocalypse.com'];

// The footer domain: the host the page was served from (www stripped). Hosts that
// are neither domain (workers.dev, localhost) show hypercaptcha.com.
export const ogDomain = hostname => {
  const h = hostname.replace(/^www\./, '');
  return DOMAINS.includes(h) ? h : DOMAINS[0];
};

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Adds the og:image / twitter:image tags and switches the Twitter card to a large one.
export function withOgImage(rw, imageUrl, alt, { type } = {}) {
  const tags = [
    `<meta property="og:image" content="${esc(imageUrl)}">`,
    `<meta property="og:image:width" content="${OG_W}">`,
    `<meta property="og:image:height" content="${OG_H}">`,
    type ? `<meta property="og:image:type" content="${type}">` : '',
    `<meta property="og:image:alt" content="${esc(alt)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:image" content="${esc(imageUrl)}">`,
    `<meta name="twitter:image:alt" content="${esc(alt)}">`,
  ].join('\n');
  return rw
    .on('meta[name="twitter:card"]', { element(e) { e.remove(); } })
    .on('head', { element(e) { e.append(tags, { html: true }); } });
}

// Built-in level card: a static file per domain.
export async function levelCard(env, request, slug) {
  const dom = ogDomain(new URL(request.url).hostname);
  const asset = await env.ASSETS.fetch(new Request(new URL(`/og/${dom}/${slug}.png`, request.url), { method: 'GET' }));
  if (!asset.ok) return new Response('Not found', { status: 404 });
  return new Response(asset.body, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' } });
}

const b64 = bytes => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

const CARD_CSS = `
*{box-sizing:border-box}
html,body{margin:0;width:420px;height:600px;overflow:hidden;background:#fff;font-family:Inter,system-ui,sans-serif}
.cv{display:flex;flex-direction:column;width:420px;height:600px;background:#fff}
.hd{background:#1a73e8;color:#fff;padding:18px 20px;flex:none}
.hd small{display:block;font-size:14px;opacity:.9}
.hd strong{display:block;font-size:22px;line-height:1.2;margin-top:2px;font-weight:700;overflow:hidden;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical}
.bd{flex:1;min-height:0;padding:14px}
.pic{width:392px;height:392px;border-radius:6px;background:#eef1f6;overflow:hidden}
.pic img{width:100%;height:100%;object-fit:cover;display:block}
.dom{height:56px;flex:none;background:#f4f5f7;border-top:1px solid #d9dce5;color:#6b7080;font-size:17px;font-weight:600;display:flex;align-items:center;justify-content:center;letter-spacing:.01em}`;

function playerCardHtml({ small, goal, thumb, domain }) {
  const pic = thumb ? `<img src="data:image/jpeg;base64,${thumb}" alt="">` : '';
  return `<!doctype html><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<style>${CARD_CSS}</style>
<div class="cv"><div class="hd"><small>${esc(small)}</small><strong>${esc(goal)}</strong></div>
<div class="bd"><div class="pic">${pic}</div></div><div class="dom">${esc(domain)}</div></div>`;
}

// Render the card for one done CAPTCHA. thumbBytes may be null (plain body).
async function renderPlayerCard(env, { summary, thumbBytes, domain }) {
  const challenge = (summary.challenge || '').trim(), title = (summary.title || '').trim();
  const goal = challenge || title || 'Verify you are human';
  const small = title && title !== goal ? title : 'Verify you are human';
  const html = playerCardHtml({ small, goal, thumb: thumbBytes ? b64(thumbBytes) : '', domain });
  let browser;
  try {
    browser = await puppeteer.launch(env.BROWSER);
    const page = await browser.newPage();
    await page.setViewport({ width: 420, height: 600, deviceScaleFactor: 2 });
    await page.setContent(html, { waitUntil: 'networkidle0', timeout: 15000 }).catch(() => null);
    await page.evaluate(() => document.fonts.ready).catch(() => null);
    let image = await page.screenshot({ type: 'png' });
    let type = 'image/png';
    if (image.length > 900000) { image = await page.screenshot({ type: 'jpeg', quality: 88 }); type = 'image/jpeg'; }
    return { image, type };
  } finally {
    if (browser) await browser.close().catch(() => null);
  }
}

export const ogPlayerKey = (domain, id) => `og/${domain}/${id}.png`;

// GET /og/c/<id>.png. Rendered on the first request, then served from R2. A card made
// with no thumbnail is redone once one is stored.
export async function playerCard(env, request, id, summary) {
  if (!summary || summary.status !== 'done') return new Response('Not found', { status: 404 });
  if (!env.GALLERY_THUMBS) return new Response('No storage', { status: 503 });
  const domain = ogDomain(new URL(request.url).hostname);
  const key = ogPlayerKey(domain, id);
  const hasThumb = !!(await env.GALLERY_THUMBS.head(THUMB_KEY(id)).catch(() => null));
  const reply = (body, type) => new Response(body, { headers: {
    'content-type': type, 'cache-control': hasThumb ? 'public, max-age=86400' : 'public, max-age=600' } });
  const cached = await env.GALLERY_THUMBS.get(key);
  if (cached && (cached.customMetadata?.thumb === '1' || !hasThumb)) return reply(cached.body, cached.httpMetadata?.contentType || 'image/png');
  if (!env.BROWSER) return new Response('Unavailable', { status: 503, headers: { 'cache-control': 'no-store' } });
  let thumbBytes = null;
  if (hasThumb) {
    const t = await env.GALLERY_THUMBS.get(THUMB_KEY(id));
    if (t) thumbBytes = new Uint8Array(await t.arrayBuffer());
  }
  try {
    const { image, type } = await renderPlayerCard(env, { summary, thumbBytes, domain });
    await env.GALLERY_THUMBS.put(key, image, { httpMetadata: { contentType: type }, customMetadata: { thumb: thumbBytes ? '1' : '0' } });
    return reply(image, type);
  } catch (e) {
    console.log('og card render failed', id, String(e));
    return new Response('Unavailable', { status: 503, headers: { 'cache-control': 'no-store' } });
  }
}

// Does this CAPTCHA have a stored thumbnail? Used to version the og:image URL.
export async function hasThumb(env, id) {
  return !!(env.GALLERY_THUMBS && await env.GALLERY_THUMBS.head(THUMB_KEY(id)).catch(() => null));
}
