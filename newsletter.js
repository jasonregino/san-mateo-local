// Shared newsletter sign-up box. Any page with <div data-sml-news="guide|weekend|events|hood|biz">
// plus <script src="/newsletter.js" defer> gets the box, worded for that kind of page.
// Edit the wording here once and every page updates. Posts to Buttondown (username:
// sanmateolocal) the same way the homepage form does, and logs a GA4 newsletter_signup event
// with the page type so the scoreboard can show which pages bring subscribers.
(function () {
  var COPY = {
    guide:   { h: 'Liked this guide? Get the next one free.', p: 'Every Thursday: new spots, the weekend’s best picks, and a local story or two.' },
    weekend: { h: 'Never miss a good San Mateo weekend.', p: 'The weekend’s best picks land in your inbox every Thursday, before the weekend starts. Free.' },
    events:  { h: 'Get what’s happening, every Thursday.', p: 'Events, new openings and the weekend’s best picks in one short email. Free.' },
    hood:    { h: 'Know San Mateo like a local.', p: 'New spots, the weekend’s best picks, and a local story or two, every Thursday. Free.' },
    biz:     { h: 'Get San Mateo’s new spots first.', p: 'New openings and the weekend’s best picks, every Thursday. Free.' },
    vote:    { h: 'See what San Mateo picked.', p: 'New Best Of guides, built from votes like yours, land in the Thursday newsletter. Free.' },
    puzzle:  { h: 'Get next week’s puzzle now.', p: 'Newsletter subscribers get each new San Mateo word search a week before everyone else, plus the free San Mateo Puzzle Pack: three printable puzzles, including one that’s only in the pack.' }
  };
  // The sign-up gift. Built by scripts/make-puzzle-pack.py.
  var PACK = '/downloads/san-mateo-puzzle-pack.pdf';
  var CSS = '.sml-news{max-width:44rem;margin:2.2rem auto 1.2rem;padding:1.4rem 1.5rem;background:#FFFDF7;border:1.5px solid #17323A;border-top:5px solid #C85A38;border-radius:14px;font-family:Inter,system-ui,sans-serif;color:#17323A;box-sizing:border-box}'
    + '.sml-news *{box-sizing:border-box}'
    + '.sml-news-wrap{padding:0 1.25rem}'
    + '.sml-news .k{display:block;font-size:.7rem;letter-spacing:.14em;text-transform:uppercase;font-weight:800;color:#0C5B62;margin:0 0 .35rem}'
    + '.sml-news h2{font-family:"Cormorant Garamond",Georgia,serif;font-weight:600;font-size:1.55rem;line-height:1.15;margin:0 0 .35rem;color:#17323A;text-wrap:balance}'
    + '.sml-news p{margin:0 0 .9rem;color:#47595C;font-size:.98rem;line-height:1.55}'
    + '.sml-news form{display:flex;gap:.5rem;flex-wrap:wrap;margin:0}'
    + '.sml-news input[type=email]{flex:1 1 14rem;min-width:0;border:1.5px solid #E1D9C6;border-radius:8px;padding:.75rem .85rem;font:inherit;font-size:1rem;background:#fff;color:#17323A}'
    + '.sml-news input[type=email]:focus{outline:2px solid #10717A;border-color:transparent}'
    + '.sml-news button{flex:0 0 auto;background:#C85A38;color:#fff;border:none;border-radius:8px;padding:.75rem 1.3rem;font:inherit;font-weight:700;font-size:1rem;cursor:pointer}'
    + '.sml-news button:hover{background:#A5492B}'
    + '.sml-news button:focus-visible{outline:3px solid #10717A;outline-offset:2px}'
    + '.sml-news .fine{font-size:.8rem;color:#47595C;margin:.55rem 0 0}'
    + '.sml-news .ok{margin:0;color:#2E4A38;font-weight:600}'
    + '.sml-news .gift{font-size:.88rem;color:#17323A;margin:-.35rem 0 .85rem}.sml-news .gift b{color:#A5492B}'
    + '.sml-news a.dl{display:inline-block;margin-top:.75rem;background:#17323A;color:#fff;text-decoration:none;border-radius:8px;padding:.7rem 1.15rem;font-weight:700;font-size:.98rem}'
    + '.sml-news a.dl:hover{background:#0C5B62}'
    + '.sml-news a.dl:focus-visible{outline:3px solid #10717A;outline-offset:2px}'
    + '.sml-news.compact{padding:1.1rem 1.2rem}.sml-news.compact h2{font-size:1.3rem}'
    + '@media (max-width:480px){.sml-news button{width:100%}}'
    + '@media print{.sml-news-wrap{display:none}}'
    // Night mode (the site's day/night switch sets data-theme="dark" on the root element)
    + '[data-theme="dark"] .sml-news{background:#241D17;border-color:#F2E7D4;border-top-color:#E27D50;color:#F2E7D4}'
    + '[data-theme="dark"] .sml-news .k{color:#3FA3AA}'
    + '[data-theme="dark"] .sml-news h2{color:#F2E7D4}'
    + '[data-theme="dark"] .sml-news p,[data-theme="dark"] .sml-news .fine{color:#B6A88E}'
    + '[data-theme="dark"] .sml-news input[type=email]{background:#181410;border-color:#3A2E24;color:#F2E7D4}'
    + '[data-theme="dark"] .sml-news button{background:#CB6336}'
    + '[data-theme="dark"] .sml-news .ok{color:#88AC8F}'
    + '[data-theme="dark"] .sml-news .gift{color:#F2E7D4}[data-theme="dark"] .sml-news .gift b{color:#E27D50}'
    + '[data-theme="dark"] .sml-news a.dl{background:#F2E7D4;color:#181410}';

  function track(kind) { try { if (window.gtag) gtag('event', 'newsletter_signup', { page_type: kind }); } catch (e) {} }

  function build(el) {
    var kind = el.getAttribute('data-sml-news') || 'guide';
    var c = COPY[kind] || COPY.guide;
    var box = document.createElement('section');
    box.className = 'sml-news' + (kind === 'biz' ? ' compact' : '');
    box.setAttribute('aria-label', 'San Mateo Local newsletter');
    box.innerHTML = '<span class="k">The San Mateo Local newsletter</span><h2></h2><p></p>'
      + (kind === 'puzzle' ? '' : '<p class="gift">Free when you join: <b>the San Mateo Puzzle Pack</b>, plus each new word search a week before everyone else.</p>')
      + '<form action="https://buttondown.com/api/emails/embed-subscribe/sanmateolocal" method="post" target="_blank">'
      + '<input type="email" name="email" placeholder="you@email.com" required aria-label="Email address" autocomplete="email">'
      + '<button type="submit">Get it free</button></form>'
      + '<p class="fine">One email a week. Unsubscribe anytime.</p>';
    box.querySelector('h2').textContent = c.h;
    box.querySelector('p').textContent = c.p;
    var form = box.querySelector('form');
    form.addEventListener('submit', function (e) {
      var email = form.email.value;
      if (!email) return;
      try {
        fetch(form.action, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=' + encodeURIComponent(email) });
      } catch (err) { return; } // fall back to the normal form post in a new tab
      e.preventDefault();
      track(kind);
      var ok = document.createElement('p');
      ok.className = 'ok';
      ok.textContent = 'You’re on the list. Check your email to confirm. If it’s not in your inbox, look in Promotions or Spam. Here’s your puzzle pack:';
      form.replaceWith(ok);
      var dl = document.createElement('a');
      dl.className = 'dl'; dl.href = PACK; dl.target = '_blank'; dl.rel = 'noopener';
      dl.textContent = 'Download the San Mateo Puzzle Pack (PDF)';
      dl.addEventListener('click', function () { try { if (window.gtag) gtag('event', 'puzzle_pack_download', { page_type: kind }); } catch (e) {} });
      ok.after(dl);
      var gift = box.querySelector('.gift'); if (gift) gift.remove();
      var fine = box.querySelector('.fine'); if (fine) fine.remove();
    });
    var wrap = document.createElement('div');
    wrap.className = 'sml-news-wrap';
    wrap.appendChild(box);
    el.replaceWith(wrap);
  }

  function init() {
    var spots = document.querySelectorAll('[data-sml-news]');
    if (!spots.length) return;
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    for (var i = 0; i < spots.length; i++) build(spots[i]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
