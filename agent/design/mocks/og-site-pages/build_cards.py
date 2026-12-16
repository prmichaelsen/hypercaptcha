# Renders cards.html into cards/opt<N>-<page>.png (840x1200). Run: python build_cards.py
import pathlib
from playwright.sync_api import sync_playwright
here = pathlib.Path(__file__).parent.resolve()
jobs = [(1, 'home'), (2, 'home'), (2, 'levels'), (2, 'gallery'), (3, 'home'), (3, 'levels'), (3, 'gallery')]
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 840, 'height': 1200})
    errs = []
    pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    for opt, page in jobs:
        pg.goto(f'file://{here}/cards.html?opt={opt}&page={page}')
        pg.wait_for_load_state('networkidle')
        pg.wait_for_timeout(400)
        pg.screenshot(path=str(here / 'cards' / f'opt{opt}-{page}.png'))
    print('console errors:', errs)
    b.close()
