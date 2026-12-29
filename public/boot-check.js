// If the page hasn't drawn anything after a few seconds (a script failed to load or crashed), show what went wrong
// and a way out: reload, or clear this site's saved copies and reload. Plain script so it runs even when the app can't.
(function () {
  var errs = [];
  window.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t !== window && (t.src || t.href)) errs.push('Couldn’t load ' + String(t.src || t.href).split('/').pop());
    else if (e.message) errs.push(e.message + (e.filename ? ' (' + e.filename.split('/').pop() + ')' : ''));
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    errs.push(String((r && r.message) || r));
  });
  window.__bootErrors = errs;
  function clearAndReload() {
    var jobs = [];
    if (window.caches) jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k.indexOf('trip-hq') === 0; }).map(function (k) { return caches.delete(k); })); }));
    if (navigator.serviceWorker) jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); }));
    Promise.all(jobs).catch(function () {}).then(function () { location.reload(); });
  }
  window.__showBootProblem = function (extra) {
    if (document.getElementById('boot-problem')) return;
    var box = document.createElement('div');
    box.id = 'boot-problem';
    box.style.cssText = 'max-width:420px;margin:15vh auto;padding:24px;font:15px/22px system-ui,sans-serif;color:#171717;background:#fff;border:1px solid rgba(0,0,0,.12);border-radius:16px';
    var h = document.createElement('h2');
    h.textContent = 'This page didn’t load properly';
    h.style.cssText = 'margin:0 0 8px;font-size:18px';
    var p = document.createElement('p');
    p.textContent = 'Try reloading. If it still doesn’t work, clear the copy saved on this phone and reload (you can download it for offline again after).';
    p.style.margin = '0 0 12px';
    var d = document.createElement('p');
    d.textContent = (extra ? [extra] : []).concat(errs).slice(0, 4).join(' · ');
    d.style.cssText = 'margin:0 0 16px;font-size:12px;color:#666;word-break:break-word';
    function btn(label, fn, primary) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.onclick = fn;
      b.style.cssText = 'margin:0 8px 8px 0;padding:10px 14px;border-radius:10px;font:inherit;cursor:pointer;border:1px solid #171717;' + (primary ? 'background:#171717;color:#fff' : 'background:#fff;color:#171717');
      return b;
    }
    box.append(h, p, d, btn('Reload', function () { location.reload(); }, true), btn('Clear saved copy and reload', clearAndReload));
    document.body.appendChild(box);
  };
  setTimeout(function () {
    var root = document.getElementById('root');
    if (root && !root.childElementCount) window.__showBootProblem();
  }, 8000);
})();
