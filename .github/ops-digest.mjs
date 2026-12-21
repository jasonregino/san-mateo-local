import { readFileSync, readdirSync } from 'node:fs';
// Weekly Ops Digest — runs in GitHub Actions (.github/workflows/ops-digest.yml).
//
// Every Monday morning, after the three scans have run, this collects what they found
// (open issues labeled dsma-scan / coverage-scan / this-weekend-freshness) plus the
// standing weekly to-do list, and emails Jason ONE digest. It replaces the
// "GitHub issues nobody reads" pattern with a single email he actually sees.
//
// Heartbeat: it emails every Monday even when nothing was flagged, so a broken job
// can't hide as a quiet week.
//
// Delivery reuses the newsletter's Buttondown key (no new secret): it creates a draft,
// sends a preview of it to Jason (send-draft delivers to any address), then deletes the
// throwaway draft so the San Mateo Local newsletter account stays clean.
//
// Run locally with no key to print the digest (a safe dry run):
//   GITHUB_TOKEN=$(gh auth token) node .github/ops-digest.mjs

const PREVIEW_TO = 'regino.jason@gmail.com';
const BD_KEY = process.env.BUTTONDOWN_API_KEY || '';
const BD_API = 'https://api.buttondown.com/v1/emails';
const GH_TOKEN = process.env.GITHUB_TOKEN || '';
const REPO = process.env.GITHUB_REPOSITORY || 'jasonregino/san-mateo-local';

const SECTIONS = [
  { label: 'dsma-scan', heading: 'New downtown businesses to review (DSMA)' },
  { label: 'coverage-scan', heading: 'Missing businesses to review (coverage scan)' },
  { label: 'this-weekend-freshness', heading: 'Homepage "This Weekend" lead' },
  { label: 'local-buzz-freshness', heading: 'Local Buzz needs events' },
  { label: 'events-freshness', heading: 'Events page: missing or running thin' },
  { label: 'premium-rankings', heading: 'Premium article: rankings to refresh (quarterly)' },
];

async function openIssues(label) {
  if (!GH_TOKEN) return [];
  try {
    const r = await fetch(
      `https://api.github.com/repos/${REPO}/issues?state=open&labels=${label}&per_page=20`,
      { headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'ops-digest' } },
    );
    if (!r.ok) return [];
    const arr = await r.json();
    return (Array.isArray(arr) ? arr : [])
      .filter((i) => !i.pull_request)
      .map((i) => ({ number: i.number, title: i.title, url: i.html_url, created: i.created_at, updated: i.updated_at, body: i.body || '' }));
  } catch { return []; }
}

function fmtDate(iso) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Los_Angeles' });
}

function guidesThisMonth() {
  try {
    const list = JSON.parse(readFileSync('.github/guides-index.json', 'utf8'));
    const ym = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date()).slice(0, 7);
    const mine = list.filter((p) => /^(best of|guide)$/i.test(p.kicker || '') && (p.date || '').startsWith(ym));
    const month = new Date(ym + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
    return { count: mine.length, month, names: mine.map((p) => p.slug) };
  } catch { return null; }
}

function wordSearchWeeksLeft() {
  try {
    const js = readFileSync('wordsearch-bank.js', 'utf8');
    const bank = JSON.parse(js.slice(js.indexOf('['), js.lastIndexOf(']') + 1));
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
    return bank.filter((p) => p.early > today).length;
  } catch { return null; }
}

// Contractor licenses (added 2026-12-21): every business page with a CSLB number is looked
// up live on cslb.ca.gov each Monday. Flags a license that is not "current and active",
// one that expires within 45 days, and a page whose "Active when we checked" date is over
// 3 months old (re-check it and bump cslbChecked in data/listings.json).
async function contractorLicenses() {
  let files;
  try { files = readdirSync('business').filter((f) => f.endsWith('.html')); } catch { return null; }
  const pages = [];
  for (const f of files) {
    const h = readFileSync('business/' + f, 'utf8');
    const m = h.match(/cslb\.ca\.gov\/(\d+)/);
    if (!m) continue;
    const name = ((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || f).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;/g, "'").trim();
    const checked = (h.match(/Active when we checked, ([A-Z][a-z]{2}) (\d{4})/) || []);
    pages.push({ name, num: m[1], url: 'https://sanmateolocal.com/business/' + f, checked: checked[1] ? `${checked[1]} ${checked[2]}` : '' });
  }
  const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const now = Date.now();
  const flags = [];
  let ok = 0, unreachable = 0;
  for (const pg of pages) {
    if (pg.checked) {
      const [mm, yy] = pg.checked.split(' ');
      const age = now - Date.UTC(Number(yy), MON.indexOf(mm), 15);
      if (age > 100 * 86400000) flags.push(`- ${pg.name} (CSLB #${pg.num}): page says "Active when we checked, ${pg.checked}". Over 3 months old, so tell Code "re-check the contractor licenses".`);
    }
    try {
      const r = await fetch('https://www.cslb.ca.gov/' + pg.num, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) });
      const t = (await r.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      const status = (t.match(/License Status (.{0,120}?)(Classifications|All information|Additional)/) || [])[1] || '';
      const exp = (t.match(/Expire Date (\d{2})\/(\d{2})\/(\d{4})/) || []);
      if (!status) { unreachable++; continue; }
      const days = exp[3] ? Math.round((Date.UTC(+exp[3], +exp[1] - 1, +exp[2]) - now) / 86400000) : null;
      if (!/current and active/i.test(status)) flags.push(`- ⚠️ ${pg.name} (CSLB #${pg.num}): the state now says "${status.trim()}". Check it and decide whether to pull the license line: ${pg.url}`);
      else if (days !== null && days <= 45) flags.push(`- ${pg.name} (CSLB #${pg.num}): license expires ${exp[1]}/${exp[2]}/${exp[3]} (${days} days). Re-check after that date to confirm it was renewed.`);
      else ok++;
    } catch { unreachable++; }
    await new Promise((res) => setTimeout(res, 400));
  }
  return { total: pages.length, ok, unreachable, flags };
}

function buildDigest(found, scoreboard = [], lic = null) {
  const total = found.reduce((n, s) => n + s.issues.length, 0);
  const L = [];
  L.push('Hi Jason,', '');
  L.push(total
    ? `Here's your San Mateo Local week. ${total} item${total === 1 ? '' : 's'} the weekly scans flagged for you, plus your standing checklist.`
    : "Here's your San Mateo Local week. The scans flagged nothing new, so it's just your standing checklist below.");
  L.push('');

  L.push('## What the scans found');
  for (const s of found) {
    L.push(`### ${s.heading}`);
    if (s.issues.length) {
      for (const it of s.issues) L.push(`- [${it.title}](${it.url}) · flagged ${fmtDate(it.created)}`);
    } else {
      L.push('- Nothing flagged this week.');
    }
    L.push('');
  }

  // Monthly scoreboard (site-scoreboard.yml, on the 4th): printed in full the first Monday
  // after it refreshes, then left out until next month so it isn't repeated every week.
  const board = scoreboard[0];
  if (board && Date.now() - Date.parse(board.updated) < 8 * 86400000) {
    L.push(`## ${board.title}`);
    L.push(board.body);
    L.push('');
  }

  // Local guides pace (Jason, 2026-11-29): 2 new Best Of / Guide pages a month. Counts from
  // .github/guides-index.json, which build-blog.mjs writes on every build.
  const g = guidesThisMonth();
  if (g) {
    L.push('## Local guides this month');
    L.push(`- ${g.count} of 2 new guides so far in ${g.month}${g.count ? ` (${g.names.join(', ')})` : ''}.${g.count < 2 ? ' Tell Code "next local guide" to start one. The topic queue is in SML_OPERATIONS_CADENCE.md.' : ' On pace.'}`, '');
  }

  // Word search bank (wordsearch-bank.js): warn when fewer than 3 future puzzles are queued.
  const ws = wordSearchWeeksLeft();
  if (ws !== null && ws < 3) {
    L.push('## Word search bank is running low');
    L.push(`- Only ${ws} new puzzle${ws === 1 ? '' : 's'} left in the queue. Tell Code "make more word searches" so subscribers keep getting one early every Thursday.`, '');
  }

  // Contractor licenses: live CSLB look-up of every licensed business page.
  if (lic && lic.total) {
    L.push('## Contractor licenses');
    if (lic.flags.length) { L.push(...lic.flags); if (lic.ok) L.push(`- The other ${lic.ok} are active, with no expirations in the next 45 days.`); }
    else L.push(`- All ${lic.ok} contractor licenses on the site are active, and none expire in the next 45 days.`);
    if (lic.unreachable) L.push(`- Couldn't reach the state license site for ${lic.unreachable} of ${lic.total}. It's usually a blip; it will try again next Monday.`);
    L.push('');
  }

  L.push('## Your weekly to-do');
  L.push('- Review and approve any new businesses flagged above');
  L.push('- Write the new "This Weekend" homepage lead if it was flagged as stale');
  L.push('- Thursday: review the newsletter preview and click Send if it looks good. Keep the subscriber early-edition word search and the free puzzle pack line in it');
  L.push('- Review any community Best-Of submissions in the suggest.html queue');
  L.push('');

  L.push('## Where to look');
  L.push(`- Full detail on any item: https://github.com/${REPO}/issues`);
  L.push(`- Job runs: https://github.com/${REPO}/actions`);
  L.push('');
  L.push('That is the week. Nothing here sends or changes anything on its own.');
  return { subject: `San Mateo Local — your week (${total} to review)`, body: L.join('\n') };
}

// --- Run ---------------------------------------------------------------------------
const found = [];
for (const s of SECTIONS) found.push({ ...s, issues: await openIssues(s.label) });

const scoreboard = await openIssues('site-scoreboard');
const lic = await contractorLicenses();
const { subject, body } = buildDigest(found, scoreboard, lic);
const total = found.reduce((n, s) => n + s.issues.length, 0);
console.log(`Ops digest assembled: ${total} flagged item(s) across ${SECTIONS.length} scans.`);

if (!BD_KEY) {
  console.log('\nNo BUTTONDOWN_API_KEY set — dry run. Digest below.\n');
  console.log('SUBJECT: ' + subject + '\n');
  console.log(body);
  process.exit(0);
}

// Create a throwaway draft, preview it to Jason, then delete the draft.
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
  console.log('Digest draft created:', draftId);
} catch (e) { console.error('Draft create error:', e.message); process.exit(1); }

try {
  const r = await fetch(`${BD_API}/${draftId}/send-draft`, {
    method: 'POST',
    headers: { Authorization: `Token ${BD_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipients: [PREVIEW_TO] }),
  });
  if (!r.ok) { console.error('Preview send failed:', r.status, await r.text()); process.exit(1); }
  console.log(`Digest emailed to ${PREVIEW_TO}.`);
} catch (e) { console.error('Preview send error:', e.message); process.exit(1); }

// Clean up: the digest is an internal email, not a newsletter issue, so remove the draft.
try {
  const r = await fetch(`${BD_API}/${draftId}`, {
    method: 'DELETE',
    headers: { Authorization: `Token ${BD_KEY}` },
  });
  console.log(r.ok ? 'Throwaway draft deleted (account stays clean).' : `Note: draft not deleted (${r.status}); harmless, can clear later.`);
} catch (e) { console.log('Note: draft delete errored (harmless):', e.message); }
