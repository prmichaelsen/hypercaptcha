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

# Unhide an entry
curl -X POST https://captchapocalypse.com/api/gallery/admin/unhide \
  -H "Authorization: Bearer <GALLERY_ADMIN_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"id":"<jobId>"}'
```

`GALLERY_ADMIN_TOKEN` must be set as a Worker secret:
`npx wrangler secret put GALLERY_ADMIN_TOKEN`
