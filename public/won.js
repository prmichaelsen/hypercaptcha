/* For a winner with no game under way, "/" opens the list of all CAPTCHAs (public/index.html), so a
   "Play the full game" link has to say ?new. Also shows the list's "you are human" line. */
{
  const link = document.querySelector('header a.back');
  const sync = () => {
    let won = false, running = false;
    try { won = !!localStorage.getItem('cp-human') || !!localStorage.getItem('cp-beaten'); running = !!localStorage.getItem('cp-run'); } catch (_) {}
    const again = won && !running;
    link.setAttribute('href', again ? '/?new' : '/');
    link.lastChild.textContent = again ? ' Play the full game again ' : ' Play the full game ';
    const line = document.getElementById('beaten');
    if (line) line.hidden = !won;
  };
  sync();
  addEventListener('pageshow', sync);
}
