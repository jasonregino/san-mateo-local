import { readFileSync } from 'node:fs';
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

function buildDigest(found, scoreboard = []) {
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
const { subject, body } = buildDigest(found, scoreboard);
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
