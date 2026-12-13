// Serves one site on two domains. The brand name follows the hostname; no redirect.
const BRANDS = { 'hypercaptcha.com': 'Hypercaptcha', 'captchapocalypse.com': 'Captchapocalypse' };

export default {
  async fetch(request, env) {
    const res = await env.ASSETS.fetch(request);
    const type = res.headers.get('content-type') || '';
    if (!type.includes('text/html')) return res;
    const host = new URL(request.url).hostname.replace(/^www\./, '');
    const brand = BRANDS[host] || 'Captchapocalypse';
    const title = `${brand}: prove you're human`;
    return new HTMLRewriter()
      .on('title[data-brand-title]', { element(e) { e.setInnerContent(title); } })
      .on('meta[data-brand-og]', { element(e) { e.setAttribute('content', title); } })
      .on('[data-brand]', { element(e) { e.setInnerContent(brand); } })
      .transform(res);
  },
};
