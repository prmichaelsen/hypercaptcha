#!/usr/bin/env python3
"""Build the portrait og:image card for every built-in level, once per domain.

Layout (originator pick, mocks round 2, option 4): portrait card only, wide game
picture, blue header flush to the top edge, a per-domain footer strip.

  1. Capture each level's live card from the domain's own game page
     (iPhone-shaped viewport, #card without its VERIFY footer).
  2. Compose it into an 840x1200 canvas with a domain footer.
  3. Write public/og/<domain>/<slug>.png (committed; the Worker serves them).

Run with Playwright's Python bindings:
  python3 scripts/og/build-level-cards.py [--host https://hypercaptcha.com] [slug ...]
WebGL levels need swiftshader flags, set below.
"""
import re, sys, pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
DOMAINS = ['hypercaptcha.com', 'captchapocalypse.com']
W, H, FOOT = 420, 600, 56          # css px; rendered at 2x -> 840x1200
BARE = {'confirm': 'Confirm you are not a robot'}   # levels whose card has no blue header

src = (ROOT / 'src/index.js').read_text()
LEVELS = re.findall(r"^  '([a-z0-9-]+)':", src.split('const LEVELS = {')[1].split('};')[0], re.M)

CANVAS = """<!doctype html><meta charset=utf-8>
<style>
*{box-sizing:border-box}
html,body{margin:0;width:%(W)dpx;height:%(H)dpx;overflow:hidden;background:#fff;font-family:Inter,system-ui,sans-serif}
.cv{display:flex;flex-direction:column;width:%(W)dpx;height:%(H)dpx;background:#fff}
.hd{background:#1a73e8;color:#fff;padding:18px 20px}
.hd strong{display:block;font-size:22px;line-height:1.2;font-weight:700}
.shot{flex:1;min-height:0;overflow:hidden;position:relative}
.shot img{position:absolute;left:0;top:0;width:100%%;display:block}
.dom{height:%(F)dpx;flex:none;background:#f4f5f7;border-top:1px solid #d9dce5;color:#6b7080;font-size:17px;font-weight:600;display:flex;align-items:center;justify-content:center;letter-spacing:.01em}
</style>
<div class=cv>%(head)s<div class=shot><img src="%(img)s"></div><div class=dom>%(dom)s</div></div>"""

def capture(ctx, host, slug, out):
    pg = ctx.new_page()
    pg.goto(f'{host}/{slug}', wait_until='load'); pg.wait_for_timeout(4000)
    pg.add_style_tag(content='.ft{display:none!important} #card{margin:0!important}')
    pg.query_selector('#card').screenshot(path=str(out), animations='disabled', timeout=90000)
    pg.close()

def main():
    args = sys.argv[1:]
    host = 'https://hypercaptcha.com'
    if '--host' in args:
        i = args.index('--host'); host = args[i + 1]; del args[i:i + 2]
    slugs = args or LEVELS
    raw = pathlib.Path('/tmp/og-raw'); raw.mkdir(exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'])
        ctx = b.new_context(viewport={'width': 452, 'height': 900}, device_scale_factor=2, is_mobile=True, has_touch=True)
        for s in slugs:
            capture(ctx, host, s, raw / f'{s}.png')
        comp = b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=2)
        for dom in DOMAINS:
            outdir = ROOT / 'public/og' / dom; outdir.mkdir(parents=True, exist_ok=True)
            for s in slugs:
                head = f'<div class=hd><strong>{BARE[s]}</strong></div>' if s in BARE else ''
                html = CANVAS % dict(W=W, H=H, F=FOOT, head=head, img=(raw / f'{s}.png').as_uri(), dom=dom)
                tmp = raw / f'{s}.html'; tmp.write_text(html)
                pg = comp.new_page(); pg.goto(tmp.as_uri(), wait_until='load'); pg.wait_for_timeout(300)
                pg.screenshot(path=str(outdir / f'{s}.png'))
                pg.close()
        b.close()

main()
