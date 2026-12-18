// Gallery controls for a finished CAPTCHA, shared by /c/<id> (play.html),
// /create-advanced and /create. One implementation of the states, API calls
// and copy; pages only say where it mounts and how to get a job id.
//
//   const g = GalleryCard.mount(el, { ensureId })
//   g.show(id)        id known: load its gallery state and show the controls
//   g.showUnsaved()   no id yet (simple /create): show ADD TO GALLERY;
//                     ensureId() runs on click and must resolve to an id
//                     (or null on failure) before the entry is added
//   g.hide()          hide the controls and forget the id
//   g.state()         'not-listed' | 'listed' | 'rejected' | 'hidden' | null
//
// Pages need the CSS variables --line --muted --ok --bad and a .vb/.gb button
// style (every create page and play.html define them).
(function () {
  const CSS = `
.gal-sec{margin-top:16px;padding-top:14px;border-top:1px solid var(--line)}
.gal-sec[hidden]{display:none!important}
.gal-sec .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.gal-sec p{font-size:14px;color:var(--muted);margin:0 0 10px}
.gal-sec .vb{min-height:40px;font-size:14px;padding:0 16px}
.gal-sec .vb.rpt{color:var(--bad);border-color:var(--bad)}
.gal-sec .mk{display:inline-flex;align-items:center;text-decoration:none}
.gal-msg{font-size:14px;margin-top:8px;min-height:18px;color:var(--muted)}
.gal-msg.ok{color:var(--ok)}.gal-msg.bad{color:var(--bad)}`;
  const HTML = `
<p class="gal-desc">Share this CAPTCHA in the public gallery so others can play it.</p>
<div class="row">
  <button type="button" class="vb gb gal-add" hidden>ADD TO GALLERY</button>
  <button type="button" class="vb gb gal-remove" hidden>REMOVE FROM GALLERY</button>
  <a class="vb gb mk gal-view" href="/gallery" hidden>VIEW IN GALLERY</a>
  <button type="button" class="vb gb rpt gal-report" hidden>REPORT</button>
</div>
<div class="gal-msg" role="status"></div>`;

  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const token = id => { try { return localStorage.getItem('cyo_ct_' + id) || ''; } catch { return ''; } };

  function mount(el, opts) {
    opts = opts || {};
    if (!document.getElementById('gal-card-css')) {
      const s = document.createElement('style'); s.id = 'gal-card-css'; s.textContent = CSS; document.head.append(s);
    }
    el.className = 'gal-sec'; el.hidden = true; el.innerHTML = HTML;
    const q = c => el.querySelector('.' + c);
    const desc = q('gal-desc'), add = q('gal-add'), rem = q('gal-remove'), view = q('gal-view'), rpt = q('gal-report'), msgEl = q('gal-msg');
    let id = null, galState = null, isCreator = false, busy = false, seq = 0;

    function msg(t, cls) { msgEl.textContent = t; msgEl.className = 'gal-msg' + (cls ? ' ' + cls : ''); }
    function render() {
      if (!galState) return;
      el.hidden = false;
      if (galState === 'rejected') {
        desc.textContent = 'This CAPTCHA was not suitable for the public gallery.';
        add.hidden = true; rem.hidden = true; view.hidden = true; rpt.hidden = true;
      } else if (galState === 'not-listed') {
        desc.textContent = 'Share this CAPTCHA in the public gallery so others can play it.';
        add.hidden = false; rem.hidden = true; view.hidden = true; rpt.hidden = true;
      } else if (galState === 'listed') {
        desc.textContent = 'This CAPTCHA is in the public gallery.';
        add.hidden = true; rem.hidden = !isCreator; view.hidden = false; rpt.hidden = false;
      } else if (galState === 'hidden') {
        desc.textContent = 'This CAPTCHA has been hidden from the gallery.';
        add.hidden = true; rem.hidden = true; view.hidden = true; rpt.hidden = true;
      }
    }

    async function show(newId) {
      const mine = ++seq;
      id = newId; galState = null; msg('');
      let st = 'not-listed';
      try {
        const r = await fetch('/api/gallery/entry/' + id);
        if (r.ok) {
          const d = await r.json();
          if (d.notFound) st = 'not-listed';
          else if (d.moderationVerdict === 'rejected') st = 'rejected';
          else if (d.hidden) st = 'hidden';
          else st = 'listed';
        }
      } catch { st = 'not-listed'; }
      if (mine !== seq) return;
      galState = st; isCreator = !!token(id); render();
    }
    function showUnsaved() { ++seq; id = null; galState = 'not-listed'; isCreator = false; msg(''); render(); }
    function hide() { ++seq; id = null; galState = null; el.hidden = true; msg(''); }

    add.addEventListener('click', async () => {
      if (busy) return; busy = true; add.disabled = true; msg('Adding to gallery…');
      const mine = seq;
      try {
        if (!id && opts.ensureId) {
          const got = await opts.ensureId();
          if (mine !== seq) { busy = false; add.disabled = false; return; }
          if (got) { id = got; isCreator = !!token(id); }
        }
        if (!id) { msg('Could not add to gallery. Try again.'); }
        else {
          const r = await post('/api/gallery/add', { id });
          const d = await r.json().catch(() => null);
          if (r.ok && d && d.ok) { galState = 'listed'; msg('Added to the gallery.', 'ok'); }
          else if (d && d.rejected) { galState = 'rejected'; msg('This CAPTCHA was not suitable for the public gallery.'); }
          else if (d && d.budget) { msg('Gallery is busy. Try again later.'); }
          else if (d && d.notRun) { msg('We could not check this CAPTCHA just now. Try again in a minute.'); }
          else { msg('Could not add to gallery. Try again.'); }
        }
      } catch { msg('Could not add to gallery. Try again.'); }
      add.disabled = false; busy = false; render();
    });
    rem.addEventListener('click', async () => {
      if (busy) return; busy = true; rem.disabled = true; msg('Removing from gallery…');
      try {
        const r = await post('/api/gallery/remove', { id, creatorToken: token(id) });
        const d = await r.json().catch(() => null);
        if (r.ok && d && d.ok) { galState = 'not-listed'; msg('Removed from gallery.', 'ok'); }
        else { msg('Could not remove. Try again.'); }
      } catch { msg('Could not remove. Try again.'); }
      rem.disabled = false; busy = false; render();
    });
    rpt.addEventListener('click', async () => {
      if (busy) return; busy = true; rpt.disabled = true; msg('Reporting…');
      try {
        const r = await post('/api/gallery/report', { id });
        const d = await r.json().catch(() => null);
        if (r.ok) {
          rpt.hidden = true;
          if (d && d.hidden) { galState = 'hidden'; msg('Reported. This CAPTCHA has been hidden from the gallery.'); }
          else { msg('Report recorded. Thank you.'); }
        } else { msg('Could not send report. Try again.'); }
      } catch { msg('Could not send report. Try again.'); }
      rpt.disabled = false; busy = false; render();
    });

    return { show, showUnsaved, hide, state: () => galState };
  }

  window.GalleryCard = { mount };
})();
