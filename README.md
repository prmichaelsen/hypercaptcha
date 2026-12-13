# captchapocalypse

Comedy CAPTCHA game served on two domains, captchapocalypse.com and
hypercaptcha.com. One Worker serves both; `src/index.js` swaps the brand
name in the title, og:title and headline by hostname (no redirect).

- `public/index.html`: the game (v1, 12 levels). Source mock:
  reflection `agent/design/mocks/absurd-captchas/v1/`.
- Deploy: `npx wrangler deploy` (Cloudflare global key auth via env).
