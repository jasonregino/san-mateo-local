// Weekly newsletter draft — runs in GitHub Actions (.github/workflows/newsletter-draft.yml).
//
// Every Thursday morning it assembles the week's San Mateo happenings — new openings and
// posts on the site, this week's word search, Downtown San Mateo events, and city news + upcoming City Council meetings —
// creates that issue as a DRAFT in Buttondown, and emails Jason a preview of it.
//
// It NEVER sends to subscribers. Jason reads the Thursday preview and, if it's good,
// clicks Send in Buttondown himself. Do nothing = nothing goes out (the safe default).
//
// No mailbox credentials live here. City + DSMA items come from public feeds, and the
// single secret (BUTTONDOWN_API_KEY) does both jobs: it creates the draft AND sends the
// preview (Buttondown's send-draft endpoint delivers a copy to any address, subscriber
// or not). No Gmail, no Resend, no SMTP.
//
// Heartbeat: it runs and emails Jason every Thursday, even on a light week, so a broken
// job can't hide as a slow news week — if no preview arrives, something's wrong.
//
// Run locally with no key to see the assembled issue printed (a safe dry run):
//   node .github/newsletter-draft.mjs

import { readFileSync } from 'node:fs';

const SITE = 'https://sanmateolocal.com';
const PREVIEW_TO = 'regino.jason@gmail.com';   // where the Thursday preview lands
const BD_KEY = process.env.BUTTONDOWN_API_KEY || '';
const BD_API = 'https://api.buttondown.com/v1/emails';

const DSMA_API = 'https://dsma.org/wp-json/tribe/events/v1/events?per_page=50&status=publish';
const CITY_NEWS_RSS = 'https://www.cityofsanmateo.org/RSSFeed.aspx?ModID=1&CID=Latest-News-Announcements-1';
const CITY_COUNCIL_RSS = 'https://www.cityofsanmateo.org/RSSFeed.aspx?ModID=58&CID=City-Council-Meetings-14';

const DAYS_NEW = 7;      // a post counts as "new" if its lastmod is within this window
const DAYS_AHEAD = 16;   // events within this window count as "upcoming"
const UA = { 'User-Agent': 'san-mateo-local-newsletter' };

function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .trim();
}

function fmtDay(ms) {
  return new Date(ms).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/Los_Angeles',
  });
}

// "2026-10-13 00:00:00" (San Mateo local time) -> "Tue, Oct 13", with no timezone shift.
function localDay(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

// --- Recent site posts, from the committed sitemap + committed post HTML ------------
function pageMeta(slug) {
  let html = '';
  try { html = readFileSync(slug, 'utf8'); } catch { return { title: slug, dek: '' }; }
  const t = html.match(/<title>([^<]*)<\/title>/i);
  // Match the attribute's own quote type. The old [^"']* stopped at ANY quote, so an
  // apostrophe inside a double-quoted description ("you won't see...") cut it mid-word.
  const d = html.match(/<meta\s+name=["']description["']\s+content=(["'])(.*?)\1/i)
        || html.match(/<meta\s+property=["']og:description["']\s+content=(["'])(.*?)\1/i);
  let title = t ? decodeEntities(t[1]) : slug;
  title = title.replace(/\s*[|·–—-]\s*San Mateo Local.*$/i, '').trim();  // drop the site suffix
  return { title, dek: d ? decodeEntities(d[2]) : '' };
}

// Non-post site updates (new pages, features), from .github/site-updates.json. Listed when dated
// within the last DAYS_NEW + 3 days so nothing shipped between issues is missed.
function siteUpdates() {
  try {
    const cutoff = Date.now() - (DAYS_NEW + 3) * 864e5;
    return JSON.parse(readFileSync('.github/site-updates.json', 'utf8')).updates.filter((u) => new Date(u.date + 'T12:00:00Z').getTime() >= cutoff);
  } catch { return []; }
}

function recentPosts() {
  let xml;
  try { xml = readFileSync('sitemap.xml', 'utf8'); } catch { return []; }
  const blog = (xml.split('<!-- BLOG:START -->')[1] || '').split('<!-- BLOG:END -->')[0];
  const re = /<loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g;
  const cutoff = Date.now() - DAYS_NEW * 864e5;
  const out = [];
  let m;
  while ((m = re.exec(blog))) {
    const url = m[1];
    if (new Date(m[2]).getTime() < cutoff) continue;
    const slug = url.replace(SITE + '/', '').replace(/\/$/, '');
    if (!slug || slug === 'guides.html') continue;   // skip the blog index itself
    const meta = pageMeta(slug);
    out.push({ url, title: meta.title, dek: meta.dek });
  }
  return out;
}

// --- Downtown San Mateo events, from the public DSMA events API ---------------------
async function dsmaEvents() {
  let data;
  try {
    const r = await fetch(DSMA_API, { headers: UA });
    if (!r.ok) return [];
    data = await r.json();
  } catch { return []; }
  const now = Date.now(), horizon = now + DAYS_AHEAD * 864e5;
  const out = [];
  for (const ev of (data.events || [])) {
    const start = new Date(String(ev.start_date || '').replace(' ', 'T')).getTime();
    if (!start || start < now || start > horizon) continue;
    // DSMA's start_date is San Mateo wall-clock time ("2026-10-13 00:00:00"), but this
    // runs on a UTC machine, so `start` is off by 7-8 hours and fmtDay(start) labeled
    // midnight events a day EARLY ("Mon, Oct 12" for a Tuesday). Label the day from
    // the date string itself instead. (Fixed 2026-10-08.)
    const title = decodeEntities(ev.title).replace(/\*+/g, '').replace(/\s+[–—]\s+/g, ': ').trim();   // no long dashes in our copy
    if (/\b(cancel+ed|postponed)\b/i.test(title)) continue;   // DSMA keeps canceled events up with a "**Canceled**" prefix
    out.push({ title, when: start, day: localDay(ev.start_date), url: ev.url || '' });
  }
  out.sort((a, b) => a.when - b.when);
  const seen = new Set(), deduped = [];   // a recurring event lists once per day; keep the soonest
  for (const e of out) {
    const key = e.title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(e);
  }
  return deduped.slice(0, 6);
}

// --- City news + council meetings, from the public city RSS feeds -------------------
async function rssItems(url, limit) {
  let xml;
  try {
    const r = await fetch(url, { headers: UA });
    if (!r.ok) return [];
    xml = await r.text();
  } catch { return []; }
  const out = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(xml)) && out.length < limit) {
    const block = m[1];
    const pick = (tag) => {
      const mm = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return mm ? decodeEntities(mm[1].replace(/<[^>]+>/g, '')) : '';
    };
    const title = pick('title');
    if (title) out.push({ title, link: pick('link') });
  }
  return out;
}

// --- Local Buzz cards, from the committed, built local-buzz.html ----------------------
// data/ is gitignored, so this job can't see data/buzz.json; the built page is the
// committed copy. Each card: <a class="bcard" href=... data-type="..."> with an
// "Added Mon D" stamp, <h3> name, <p class="meta">, <p class="d"> blurb.
function buzzCards() {
  let html;
  try { html = readFileSync('local-buzz.html', 'utf8'); } catch { return []; }
  const today = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }) + 'T12:00:00Z');
  const out = [];
  const re = /<a class="bcard[^"]*" href="([^"]*)" data-type="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html))) {
    const [, href, type, inner] = m;
    const pick = (r) => { const x = inner.match(r); return x ? decodeEntities(x[1].replace(/<[^>]+>/g, '')) : ''; };
    const name = pick(/<h3>([\s\S]*?)<\/h3>/), blurb = pick(/<p class="d">([\s\S]*?)<\/p>/);
    let added = null;
    const a = inner.match(/Added ([A-Z][a-z]{2}) (\d{1,2})/);
    if (a) {   // "Added Nov 14" has no year: assume this year, unless that lands in the future
      added = new Date(`${a[1]} ${a[2]}, ${today.getUTCFullYear()} 12:00 UTC`);
      if (added > today) added.setUTCFullYear(added.getUTCFullYear() - 1);
    }
    const url = href.startsWith('/') ? `${SITE}${href}` : href.startsWith('http') ? href : `${SITE}/local-buzz.html`;
    if (name && blurb) out.push({ type, name, blurb, url, added });
  }
  return out;
}

// Local Buzz specials (deals, happy hours, menus, music). Free editorial pick of what's on
// Local Buzz; nobody pays to be in the newsletter itself (Jason, 2026-10-15).
function buzzSpecials(cards) {
  const TYPES = new Set(['Deal', 'Happy Hour', 'Menu', 'Live Music']);
  return cards.filter(c => TYPES.has(c.type)).slice(0, 6).map(c => ({ business: c.name, blurb: c.blurb, url: c.url }));
}

// New openings added to Local Buzz in the last DAYS_NEW + 3 days (a Monday add still
// makes the next Thursday issue, with a little slack).
function newOpenings(cards) {
  const cutoff = Date.now() - (DAYS_NEW + 3) * 864e5;
  return cards.filter(c => /new opening|now open|grand opening/i.test(c.type) && c.added && c.added.getTime() >= cutoff).slice(0, 4);
}

// This week's word search, from the dated bank in wordsearch-bank.js (same rule the page uses):
// the site shows the newest puzzle whose early date was 7+ days ago; subscribers get the newest
// whose early date has passed, a week before the site does.
function wordSearch() {
  let bank;
  try {
    const js = readFileSync('wordsearch-bank.js', 'utf8');
    bank = JSON.parse(js.slice(js.indexOf('['), js.lastIndexOf(']') + 1));
  } catch { return null; }
  const day = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(d);
  const plus7 = (s) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 7); return d.toISOString().slice(0, 10); };
  const today = day(new Date());
  let pub = null, early = null;
  for (const p of bank) { if (plus7(p.early) <= today) pub = p; if (p.early <= today) early = p; }
  if (!pub) return null;
  return { title: pub.title, intro: pub.intro, early: early && early !== pub ? { title: early.title, intro: early.intro } : null };
}

// --- Assemble the issue in the proven format (## headings, never bold) --------------
function buildBody({ posts, events, news, council, buzz = [], openings = [], ws = null, updates = [] }) {
  const L = [];
  L.push('Hi there,', '');
  L.push("Here's what's worth knowing around San Mateo this week.", '');

  if (openings.length || posts.length || updates.length) {
    L.push('## New on San Mateo Local');
    for (const o of openings) L.push(`- **${o.name}**: ${o.blurb} [Take a look](${o.url})`);
    for (const p of posts) L.push(`- [${p.title}](${p.url})${p.dek ? `. ${p.dek}` : ''}`);
    // Skip a site update whose page is already listed as a post this week (no double listing).
    const postUrls = new Set(posts.map(p => p.url.split('?')[0]));
    for (const u of updates) if (!postUrls.has(u.url.split('?')[0])) L.push(`- [${u.title}](${u.url}). ${u.line}`);
    L.push('');
  }

  if (news.length) {
    L.push('## City news');
    for (const n of news) L.push(n.link ? `- [${n.title}](${n.link})` : `- ${n.title}`);
    L.push('');
  }
  if (council.length) {
    L.push('## Upcoming City Council');
    for (const c of council) L.push(c.link ? `- [${c.title}](${c.link})` : `- ${c.title}`);
    L.push('');
  }
  if (events.length) {
    L.push('## Downtown happenings');
    for (const e of events) {
      const label = e.url ? `[${e.title}](${e.url})` : e.title;
      L.push(`- ${e.day || fmtDay(e.when)}: ${label}`);
    }
    L.push('');
  }
  if (buzz.length) {
    L.push('## Local Buzz: deals and specials');
    for (const b of buzz) L.push(`- [${b.business}](${b.url}): ${b.blurb}`);
    L.push(`- [See everything on Local Buzz](${SITE}/local-buzz.html)`);
    L.push('');
  }
  if (!news.length && !council.length && !events.length && !posts.length && !buzz.length && !openings.length) {
    L.push('Light week, nothing major to flag. Back next Thursday.', '');
  }

  if (ws) {
    L.push(`## This week's word search: ${ws.title}`);
    L.push(`${ws.intro ? ws.intro + ' ' : ''}[Play it](${SITE}/wordsearch.html).`, '');
    if (ws.early) {
      L.push(`## Subscriber early edition: ${ws.early.title}`);
      L.push(`You get next week's puzzle a week before everyone else. ${ws.early.intro} [Play it early](${SITE}/wordsearch.html?early=1).`, '');
    }
  }
  // The sign-up gift, in every issue: Buttondown's free plan can't send a custom welcome email.
  L.push(`New here? [Grab your free San Mateo Puzzle Pack](${SITE}/downloads/san-mateo-puzzle-pack.pdf), three printable word searches with answer keys.`, '');
  // Standing ask for locals' photos. The prompt follows the month so it never reads stale.
  const PHOTO_PROMPTS = [
    'A crisp January morning at Central Park, or the first new spot you tried this year?',
    'Rainy-day downtown, a cozy cafe window, or the bay after a storm?',
    'Spring blossoms in your neighborhood, or the Japanese Garden starting to bloom?',
    'Wildflowers at Sugarloaf, a sunny patio, or a favorite storefront?',
    'Sunset at Coyote Point, a farmers market haul, or your favorite taco truck?',
    'The County Fair, a summer evening downtown, or a Little League game?',
    'Fourth of July, the beach at Coyote Point, or a long summer night out?',
    'An outdoor concert, a late-summer sunset, or the view from the top of Sugarloaf?',
    'Back-to-school mornings, a sunset walk, or a shop you love?',
    'Fall colors, Halloween porches, or a cozy spot for a warm drink?',
    'Leaves on the ground at Central Park, a Thanksgiving table at a local spot, or a misty bay morning?',
    'Holiday lights in your neighborhood, a festive storefront, or a winter walk by the bay?',
  ];
  L.push('## Got a photo of San Mateo?');
  L.push(`${PHOTO_PROMPTS[new Date().getMonth()]} Hit reply and attach it, and tell me how you'd like to be credited (first name, Instagram handle, or no credit). I pick a few for our [locals' gallery](${SITE}/photos.html).`, '');
  L.push('## Think you know your hometown?');
  L.push(`Twenty questions, no Googling. [Take the quiz](${SITE}/quiz.html).`, '');
  L.push("That's the week. Thanks for reading, and feel free to reply anytime. I read every one.", '');
  L.push('Jason', '', 'San Mateo Local');
  return L.join('\n');
}

// Leads with our own new guides (short form: "Christmas Trees", not the full SEO title).
// A Downtown event is only a fallback: the DSMA feed's first item is whatever posted first,
// and on 2026-12-03 that put "Children's Bible Story Time (at ...)" in the subject.
const shortTitle = (t) => t.split(':')[0].replace(/\s+in San Mateo\b/i, '').replace(/\s+20\d\d$/, '').trim();
function buildSubject({ openings, events, posts, ws }) {
  const bits = [];
  if (openings[0]) bits.push(`${openings[0].name} opens`);
  for (const p of posts) {
    if (bits.length >= 2) break;
    if (/this-weekend/.test(p.url) || !p.title) continue;
    const t = shortTitle(p.title);
    if (t && !bits.includes(t)) bits.push(t);
  }
  if (bits.length < 2 && events[0]) bits.push(events[0].title.replace(/\s*\(?\bat\s+.*$/i, ''));
  if (bits.length < 2 && ws) bits.push(`the ${ws.title} word search`);
  if (!bits.length) return `San Mateo Local, this week (${fmtDay(Date.now())})`;
  const subj = 'This week in San Mateo: ' + bits.slice(0, 2).join(', ');
  return subj.length > 120 ? subj.slice(0, 117) + '...' : subj;
}

// --- Run ---------------------------------------------------------------------------
const posts = recentPosts();
const [events, news, council] = await Promise.all([
  dsmaEvents(),
  rssItems(CITY_NEWS_RSS, 3),
  rssItems(CITY_COUNCIL_RSS, 3),
]);

const cards = buzzCards();
const openings = newOpenings(cards);
const buzz = buzzSpecials(cards);
const ws = wordSearch();
// NEWSLETTER_SUBJECT (workflow_dispatch input) overrides the auto-subject on a hand re-run.
const subject = (process.env.NEWSLETTER_SUBJECT || '').trim() || buildSubject({ openings, events, posts, ws });
const updates = siteUpdates();
const body = buildBody({ posts, events, news, council, buzz, openings, ws , updates });

console.log(`Assembled: ${openings.length} opening(s), ${posts.length} post(s), ${events.length} event(s), ${news.length} news item(s), ${council.length} council item(s), ${buzz.length} special(s), word search: ${ws ? ws.title : 'none'}.`);

if (!BD_KEY) {
  console.log('\nNo BUTTONDOWN_API_KEY set — dry run. The assembled issue is below.\n');
  console.log('SUBJECT: ' + subject + '\n');
  console.log(body);
  process.exit(0);
}

// 1) Create the draft (never sends to subscribers — status: draft).
let draftId;
try {
  const r = await fetch(BD_API, {
    method: 'POST',
    headers: { Authorization: `Token ${BD_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ subject, body, status: 'draft' }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error('Draft create failed:', r.status, JSON.stringify(j)); process.exit(1); }
  draftId = j.id;
  console.log('Buttondown draft created:', draftId);
} catch (e) { console.error('Draft create error:', e.message); process.exit(1); }

// 2) Email Jason a preview of that draft (recipient need not be a subscriber).
try {
  const r = await fetch(`${BD_API}/${draftId}/send-draft`, {
    method: 'POST',
    headers: { Authorization: `Token ${BD_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipients: [PREVIEW_TO] }),
  });
  if (!r.ok) { console.error('Preview send failed:', r.status, await r.text()); process.exit(1); }
  console.log(`Preview sent to ${PREVIEW_TO}. Review it, then click Send in Buttondown to publish.`);
} catch (e) { console.error('Preview send error:', e.message); process.exit(1); }
