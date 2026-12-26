# Hypercaptcha project rules

## Repo layout

- `public/index.html` — game engine and all 2D levels; L array holds
  every level in order. The solo route for each level is `/<id>`.
  Ids in `SOLO_ONLY` (now `sing-solfege`, too hard for the run) are left
  out of the full game; their direct link stays.
- A level is unlisted (no player-visible list leads to it, the direct
  link works) with `unlisted:1` on its record in `L` (keeps it out of
  "Try another") and `data-unlisted` on its tile in
  `public/levels.html` (the Worker strips that tile from `/levels`).
  `sing-solfege` is unlisted until the originator
  decides about it (2026-12-26); remove both to list it again.
- `public/frames/` — 3D levels as self-contained iframes
  (shards, spoon, whackamole, merge, golf, sandwich). Each talks to the
  parent via postMessage.
- `public/create.html` — create-your-own UI (unlinked from the game).
- `public/play.html` — share page for generated captchas (`/c/<id>`).
- `src/index.js` — Cloudflare Worker: routes, OG tags, serve static
  files, redirects.
- `src/create.js` — Durable Objects for create-your-own jobs (CreateJob,
  SpendMeter).
- Deploy: `npx -y wrangler@4 deploy` using
  `CLOUDFLARE_API_KEY`, `CLOUDFLARE_EMAIL`, `CLOUDFLARE_ACCOUNT_ID`
  from `/mnt/ext/reflection/agent/secrets/`.

## Surviving a refresh

The full game stores the level it is on (`localStorage['cp-run']`) and
drops it when the last level is passed. Direct level links never read
or write it. A level with its own counter that should
survive a refresh uses `kept`/`keep` in `public/index.html`
(`cp-lv-<id>`, dropped when the level is passed). The singing level
uses `cp_sing_fails`. `scripts/test-run-persist.py` checks all of it.

## Beating the game

Passing the last level sets `localStorage['cp-human']`. The two
domains share no storage, so the ending's 301 link carries `?human=1`
and the other domain sets the same mark. Arriving by that link shows
only level 1's checkbox; ticking it opens `/levels` (originator,
2026-12-26). On later visits a winner with no run under way is sent
from `/` to `/levels`. The site never says "you won" or "beaten": the
joke is that you finally proved you are human. `/?new` starts the full game over;
`public/won.js` puts it on the "Play the full game" links of `/levels`
and `/gallery`. `scripts/test-beaten.py` checks both directions
(`--live` runs it on the real domains).

## CAPTCHA rules (originator decisions, 2026-12-13)

- A level's header states only the goal ("Select all X"). Never say
  where or how many.
- A miss re-asks plainly ("Please select all X") with no location or
  count hint. Only a help reply may give control hints.
- Smell-of-blue judge: on fail it may say why the answer is not blue,
  but never how to pass (never names or hints at an accepted smell,
  never gives a direction toward a correct answer).
- One exception to no-hints, chosen by the originator (2026-12-25),
  for `/sing-solfege` only: the syllables light on their beats, and the
  help steps up with failed tries. After 2 the level plays do, after 5
  do re mi, after 10 do re mi and la ti do, each on its own beat while
  the player is recording; the player sings only the other beats, and
  the microphone is not judged on the played ones. The count stays in
  localStorage (`cp_sing_fails`) until the level is passed. Nothing
  says which note was wrong or how close the player was, except at
  `/sing-solfege?grade`, the originator's readout of what the judge
  heard (2026-12-25, after their correct takes failed).
- Singing judge (`public/sing-judge.js`): the key that best fits all
  the sung notes, 0.75 of a semitone, and the right notes in order pass
  at any speed. The beat guides but does not bind.
- The share button sends only the URL — `{url}` only, no title, no
  text.
- The share icon sits to the right of the info icon and appears from
  the loaves level on (`SHARE_FROM` in `public/index.html`). Solo pages
  always show it.
- The "N remaining" counter appears from the loaves level on, is hidden
  on the "how many CAPTCHAs have you completed" level, and never shows
  in solo mode.

## Create-your-own (`/create`)

- Stays unlinked from the main game.
- Global spend cap: $20 per UTC day (`CREATE_DAILY_CAP_USD`). No
  per-visitor limit. Never raise the cap without the originator.
- Credits and top-up are planned but blocked on the originator
  (see reflection
  `agent/runtime/tracks/originator/followup/blocked-on-trigger/2026-12-13T23-40-00Z-captchapocalypse-create-credits-top-up.md`).

## UI rules

- No emoji or unicode symbols as icons — use Lucide or hand-made SVG.
- Form inputs must be at least 16px.

## Level brainstorms and rulings

Recorded in reflection at
`agent/design/mocks/absurd-captchas/LEVELS.md`.
