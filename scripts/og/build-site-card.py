#!/usr/bin/env python3
"""Render the shared site og:image card (/, /levels, /gallery) once per domain.

Source: agent/design/mocks/og-site-pages/cards.html (option 1, originator pick
2026-12-16: one 840x1200 card, blue header, 3x3 level collage, domain footer).
Writes public/og/<domain>/site.png. Run: python3 scripts/og/build-site-card.py
"""
import pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
SRC = ROOT / 'agent/design/mocks/og-site-pages/cards.html'
DOMAINS = ['hypercaptcha.com', 'captchapocalypse.com']

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 840, 'height': 1200})
    errs = []
    pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    for dom in DOMAINS:
        pg.goto(f'file://{SRC}?opt=1&page=home&dom={dom}')
        pg.wait_for_load_state('networkidle')
        pg.wait_for_timeout(500)
        out = ROOT / 'public/og' / dom / 'site.png'
        pg.screenshot(path=str(out))
        print('wrote', out)
    print('console errors:', errs)
    b.close()
