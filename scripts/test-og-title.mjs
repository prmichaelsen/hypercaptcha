// Link-preview rule for every direct link to one CAPTCHA:
//   og:title and twitter:title are exactly "Verify you are human";
//   description is the CAPTCHA's own title.
// Usage: node scripts/test-og-title.mjs [baseUrl] [playerJobId ...]
//   baseUrl defaults to http://localhost:8787 (wrangler dev).
// Player pages (/c/<id>) are checked for the title on any id; the description
// is checked against the given expectation (id=Expected Title) when supplied.
const base = (process.argv[2] || 'http://localhost:8787').replace(/\/$/, '');
const extra = process.argv.slice(3);
const TITLE = 'Verify you are human';
const meta = (html, attr, name) => {
  const re = new RegExp(`<meta[^>]*${attr}="${name}"[^>]*>`, 'i');
  const tag = (html.match(re) || [])[0] || '';
  return (tag.match(/content="([^"]*)"/i) || [])[1];
};
let fail = 0;
const check = (label, got, want) => {
  const ok = want instanceof RegExp ? want.test(got || '') : got === want;
  if (!ok) { fail++; console.log(`FAIL ${label}: got ${JSON.stringify(got)} want ${want}`); }
  else console.log(`ok   ${label}: ${JSON.stringify(got)}`);
};
async function page(path) {
  const r = await fetch(base + path);
  return await r.text();
}
// Built-in levels: 2D, 3D, and the title rule only (descriptions are the level headers).
for (const slug of ['bubble-wrap', 'sandwich']) {
  const h = await page('/' + slug);
  check(`/${slug} og:title`, meta(h, 'property', 'og:title'), TITLE);
  check(`/${slug} twitter:title`, meta(h, 'name', 'twitter:title'), TITLE);
}
// Player CAPTCHAs.
const fixed = ['0123456789abcdef0123', ...extra.map((e) => e.split('=')[0])];
for (const id of fixed) {
  const h = await page('/c/' + id);
  check(`/c/${id} og:title`, meta(h, 'property', 'og:title'), TITLE);
  check(`/c/${id} twitter:title`, meta(h, 'name', 'twitter:title'), TITLE);
}
for (const e of extra) {
  const [id, ...t] = e.split('='); const want = t.join('=');
  if (!want) continue;
  const h = await page('/c/' + id);
  check(`/c/${id} og:description`, meta(h, 'property', 'og:description'), want);
  check(`/c/${id} twitter:description`, meta(h, 'name', 'twitter:description'), want);
  check(`/c/${id} description`, meta(h, 'name', 'description'), want);
}
process.exit(fail ? 1 : 0);
