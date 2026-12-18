# captchapocalypse

Comedy CAPTCHA game served on two domains, captchapocalypse.com and
hypercaptcha.com. One Worker serves both; `src/index.js` swaps the brand
name in the title, og:title and headline by hostname (no redirect).

- `public/index.html`: the game (v1, 12 levels). Source mock:
  reflection `agent/design/mocks/absurd-captchas/v1/`.
- Deploy: `npx wrangler deploy` (Cloudflare global key auth via env).

## Player gallery

Finished `/c/<id>` CAPTCHAs can be opted into the public gallery at
`/gallery`. Makers click "Add to gallery"; a Haiku moderation check
runs before the entry is listed. 3 distinct visitor reports hide an
entry.

**Admin path (for reviewing and unhiding hidden entries):**

```
# List hidden entries
curl https://captchapocalypse.com/api/gallery/admin \
  -H "Authorization: Bearer <GALLERY_ADMIN_TOKEN>"

# List entries stored as rejected (read-only), with each request text
curl https://captchapocalypse.com/api/gallery/admin/rejected \
  -H "Authorization: Bearer <GALLERY_ADMIN_TOKEN>"

# Unhide an entry
curl -X POST https://captchapocalypse.com/api/gallery/admin/unhide \
  -H "Authorization: Bearer <GALLERY_ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"id":"<jobId>"}'
```

`GALLERY_ADMIN_TOKEN` must be set as a Worker secret:
`npx wrangler secret put GALLERY_ADMIN_TOKEN`

**Gallery check test** (no network, no Cloudflare; the gateway call is
replaced): `node scripts/test-gallery-mod.mjs`. The check costs are added
to the same SpendMeter as create-your-own; read today's total with
`GET /api/gallery/admin/spend` and the admin bearer token.

**Level judge test** (smell-of-blue and circle judges; the gateway call is
replaced): `node scripts/test-judges.mjs`. Each judge checks the SpendMeter's
cap before its call and adds the call's cost after it. `POST /api/smell` and
`POST /api/circle` each ask a Cloudflare rate limit binding first
(`SMELL_LIMIT`, `CIRCLE_LIMIT`: 20 calls per 60 seconds, keyed by the
caller's IP address). The binding counts on the running instance that
serves the connection. A client that reuses one connection, as a browser
does, is refused after about 20 calls in a minute. A client that opens a
new connection for each call is not refused. Measured on production on
2026-12-18: on one connection the first refusal came at call 23; with a
new connection per call, 0 of 120 calls were refused. The binding slows
one browser or one keep-alive script. The bound on spend is the
SpendMeter's daily cap. To measure the binding, run the call on one
reused connection (a `curl` URL range such as `?n=[1-60]`), not as a loop
of separate `curl` commands. The two limits use namespace ids
`74021` (circle) and `74022` (smell) in `wrangler.jsonc`. A namespace id
is shared by every Worker in the Cloudflare account that uses it, so a
new id is checked against the rate limit bindings of all Workers in the
account (Workers API, `GET /accounts/<id>/workers/scripts/<name>/settings`),
not against the checkouts on one machine.
