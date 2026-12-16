// Gallery thumbnail rendering via Cloudflare Browser Rendering: captures only the
// CAPTCHA's play frame (the #frame iframe on /c/<id>) after the game has drawn,
// never the surrounding share page.
import puppeteer from '@cloudflare/puppeteer';

const THUMB_SIZE = 400;       // square clip, CSS px; matches the card's 1:1 image area
export const THUMB_KEY = id => `gallery/${id}.jpg`;
const THUMB_MIN_BYTES = 6000; // a flat colour fills a 400x400 jpeg with far fewer bytes

// Runs inside the game iframe. Resolves after one animation frame so a WebGL
// canvas can be copied before the browser clears its drawing buffer.
const FRAME_PROBE = () => new Promise(res => requestAnimationFrame(() => {
  const out = { canvases: 0, distinct: 0, elems: document.body ? document.body.querySelectorAll('*').length : 0, text: document.body ? document.body.innerText.trim().length : 0, gl: null };
  // A game that gave up draws a message instead of a scene. Generated games word it
  // differently, so match the common shapes; usesGl marks a page that needs WebGL.
  const body = document.body ? document.body.innerText : '';
  out.fallback = /cannot render|can.?t render|could ?n.?t (start|load|render)|does ?n.?t support|not supported|no webgl|webgl (is )?(not|unavailable)|3d engine|failed to (load|start|initiali[sz]e)|did ?n.?t load/i.test(body);
  out.usesGl = /WebGLRenderer|getContext\(\s*['"](experimental-)?webgl|three(\.module)?(\.min)?\.js|cannon-es|\bTHREE\./.test(document.documentElement.outerHTML);
  try {
    const g = document.createElement('canvas').getContext('webgl');
    if (g) { const x = g.getExtension('WEBGL_debug_renderer_info'); out.gl = x ? String(g.getParameter(x.UNMASKED_RENDERER_WEBGL)) : 'webgl'; }
  } catch (e) { out.gl = 'error'; }
  for (const c of document.querySelectorAll('canvas')) {
    if (!c.width || !c.height) continue;
    out.canvases++;
    try {
      const s = document.createElement('canvas'); s.width = 24; s.height = 24;
      const x = s.getContext('2d'); x.drawImage(c, 0, 0, 24, 24);
      const d = x.getImageData(0, 0, 24, 24).data, seen = new Set();
      for (let i = 0; i < d.length; i += 4) seen.add((d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4) + ',' + (d[i + 3] >> 6));
      out.distinct = Math.max(out.distinct, seen.size);
    } catch (e) { out.err = String(e); }
  }
  res(out);
}));

// Returns { image: Uint8Array|null, stats } and never throws for a blank result.
export async function renderGameShot(env, jobId) {
  const stats = { jobId, ready: false, polls: 0 };
  let browser;
  try {
    browser = await puppeteer.launch(env.BROWSER);
    const page = await browser.newPage();
    await page.setViewport({ width: 500, height: 1000, deviceScaleFactor: 2 });
    await page.goto(`https://captchapocalypse.com/c/${jobId}`, { waitUntil: 'load', timeout: 20000 });
    const handle = await page.waitForSelector('#out:not([hidden]) #frame', { timeout: 15000 });
    const frame = await handle.contentFrame();
    if (!frame) { stats.error = 'no frame'; return { image: null, stats }; }
    const deadline = Date.now() + 15000;
    let probe = null;
    while (Date.now() < deadline) {
      stats.polls++;
      probe = await frame.evaluate(FRAME_PROBE).catch(e => ({ err: String(e), canvases: 0, distinct: 0, elems: 0, text: 0 }));
      // The game is showing its "cannot render" screen, or it needs WebGL this browser
      // lacks: nothing here is the game. Never ready, so never stored.
      if (probe.fallback || (probe.gl === null && probe.usesGl)) { stats.noGl = true; stats.fallback = !!probe.fallback; break; }
      // 3D/canvas games: need real colour variety. DOM games: need content.
      if (probe.canvases > 0 ? probe.distinct >= 5 : (probe.elems > 3 && probe.text > 0)) { stats.ready = true; break; }
      // No WebGL in this headless browser: a canvas still flat after a few polls will
      // not draw, so stop spending browser minutes (visitors' browsers fill it in).
      if (probe.canvases > 0 && probe.gl === null && stats.polls >= 4) { stats.noGl = true; break; }
      await new Promise(r => setTimeout(r, 500));
    }
    stats.probe = probe;
    if (stats.noGl) { stats.blank = true; return { image: null, stats }; }
    // Settle: let the first animation frames and any intro finish.
    await new Promise(r => setTimeout(r, 800));
    const box = await handle.boundingBox();
    if (!box) { stats.error = 'no box'; return { image: null, stats }; }
    const side = Math.min(THUMB_SIZE, box.width, box.height);
    const clip = { x: box.x + (box.width - side) / 2, y: box.y + (box.height - side) / 2, width: side, height: side };
    const shot = await page.screenshot({ type: 'jpeg', quality: 85, clip });
    stats.bytes = shot.length;
    if (!stats.ready || shot.length < THUMB_MIN_BYTES) { stats.blank = true; return { image: null, stats, rejected: shot }; }
    return { image: shot, stats };
  } catch (e) {
    stats.error = String(e);
    return { image: null, stats };
  } finally {
    if (browser) await browser.close().catch(() => null);
  }
}
