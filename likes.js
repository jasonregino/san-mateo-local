// San Mateo Local — "♡ Picked by a local" hearts on business cards and pages (Jason, 2026-12-05).
// The builders render <div class="likes" data-like="ID"> with the heart button, so every business
// shows "Picked by a local" even without JS. This script adds the live parts from /api/like:
//   "· Recent local like"  a real like in the last 30 days (count under 10)
//   "· N local likes"      only at 10+ real likes (early numbers are too small to show)
// Jason's own pick is never counted, nor are clicks from his internal-flagged browser. A visitor's likes are remembered in localStorage.
(function () {
  var SHOW_AT = 10, KEY = 'sml-liked';
  var boxes = [].slice.call(document.querySelectorAll('[data-like]'));
  if (!boxes.length) return;

  var css = document.createElement('style');
  css.textContent =
    '.likes{display:flex;flex-wrap:wrap;align-items:center;gap:.35rem .6rem;margin:.1rem 0 .7rem;font:600 .82rem/1.2 Inter,sans-serif;color:var(--ink-soft,#555)}' +
    '.likes .heart{display:inline-flex;align-items:center;gap:.35rem;background:transparent;border:1.5px solid var(--line,#ddd);border-radius:999px;padding:.28rem .7rem .28rem .55rem;font:inherit;color:inherit;cursor:pointer;transition:transform .12s ease,border-color .12s}' +
    '.likes .heart:hover{border-color:#C2185B}.likes .heart:active{transform:scale(.94)}' +
    '.likes .heart:focus-visible{outline:2px solid #C2185B;outline-offset:2px}' +
    '.likes .heart svg{width:15px;height:15px;fill:none;stroke:#C2185B;stroke-width:2.2;transition:fill .15s}' +
    '.likes .heart.on svg{fill:#C2185B}.likes .heart.on{border-color:#C2185B;color:#C2185B}' +
    '.likes .sep{opacity:.5}.likes .recent{color:#C2185B}.likes .count{color:var(--ink,#222);font-weight:800}' +
    '[data-theme="dark"] .likes .heart svg{stroke:#F48FB1}[data-theme="dark"] .likes .heart.on svg{fill:#F48FB1}' +
    '[data-theme="dark"] .likes .heart.on,[data-theme="dark"] .likes .recent{color:#F48FB1}[data-theme="dark"] .likes .heart.on{border-color:#F48FB1}' +
    '.hero .likes{margin:0;align-self:center;color:rgba(255,255,255,.9)}' +
    '.hero .likes .heart{min-height:44px;font-size:.9rem;font-weight:700;padding:0 1.15rem 0 .95rem}' +
    '.hero .likes .heart{border-color:rgba(255,255,255,.5);background:rgba(0,0,0,.18)}' +
    '.hero .likes .count{color:#fff}.hero .likes .recent{color:#FFB3CF}' +
    '.hero .likes .heart svg{stroke:#FF8FB8}.hero .likes .heart.on svg{fill:#FF8FB8}.hero .likes .heart.on{color:#FFB3CF;border-color:#FF8FB8}' +
    'li > .likes{margin:.45rem 0 .1rem}.spot .likes{margin:.5rem 0 .1rem}.ol-body .likes{margin:.45rem 0 0}.bcard .likes{margin:.2rem 0 .1rem}';
  document.head.appendChild(css);

  var liked = {};
  try { (JSON.parse(localStorage.getItem(KEY) || '[]') || []).forEach(function (id) { liked[id] = 1; }); } catch (e) {}
  function save() { try { localStorage.setItem(KEY, JSON.stringify(Object.keys(liked))); } catch (e) {} }

  var counts = {}, recent = {};
  function paint(box) {
    var id = box.getAttribute('data-like'), btn = box.querySelector('.heart'), on = !!liked[id];
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.querySelector('.lbl').textContent = on ? 'You liked this' : 'Picked by a local';
    var x = box.querySelector('.likes-x'), n = counts[id] || 0;
    if (!x) { x = document.createElement('span'); x.className = 'likes-x'; x.style.display = 'contents'; box.appendChild(x); }
    x.innerHTML = n >= SHOW_AT ? '<span class="sep">&middot;</span><span class="count">' + n + ' local likes</span>'
      : recent[id] ? '<span class="sep">&middot;</span><span class="recent">Recent local like</span>' : '';
  }
  function paintAll() { boxes.forEach(paint); }
  paintAll();

  fetch('/api/like').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
    if (!d) return;
    counts = d.c || {}; recent = d.r || {};
    paintAll();
  }).catch(function () {});

  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-like] .heart');
    if (!btn) return;
    e.preventDefault();
    var box = btn.closest('[data-like]'), id = box.getAttribute('data-like'), like = !liked[id];
    // Jason's browser (?internal=1, same flag GA uses) toggles the heart locally but is never counted.
    var internal = false; try { internal = localStorage.getItem('sml-internal') === '1'; } catch (e) {}
    if (internal) { if (like) liked[id] = 1; else delete liked[id]; save(); boxes.forEach(function (b) { if (b.getAttribute('data-like') === id) paint(b); }); return; }
    if (like) { liked[id] = 1; counts[id] = (counts[id] || 0) + 1; recent[id] = 1; }
    else { delete liked[id]; counts[id] = Math.max(0, (counts[id] || 0) - 1); }
    save();
    boxes.forEach(function (b) { if (b.getAttribute('data-like') === id) paint(b); });
    fetch('/api/like', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: id, like: like }) })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d && typeof d.n === 'number') { counts[id] = d.n; boxes.forEach(function (b) { if (b.getAttribute('data-like') === id) paint(b); }); } })
      .catch(function () {});
    if (window.gtag) gtag('event', like ? 'like_business' : 'unlike_business', { business_id: id });
  });
  // Local Buzz cards are links, so their heart is a span with role="button"; give it the keyboard too.
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-like] span.heart')) { e.preventDefault(); e.target.click(); }
  });
})();
