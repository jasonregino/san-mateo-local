// Monthly site scoreboard + quarterly Premium-article rankings check.
// Runs in GitHub Actions (.github/workflows/site-scoreboard.yml) on the 4th of each month
// (Search Console data lags ~3 days, so the 4th gives a complete previous month).
//
// Monthly: last calendar month vs the month before, from GA4 (visitors, visits, page views,
// top pages), Search Console (clicks, times shown, average position, top searches) and
// Buttondown (newsletter subscribers). Written into ONE issue labeled site-scoreboard,
// which the Monday Ops Digest prints in full. INTERNAL ONLY: never quote these to businesses.
//
// Quarterly (Jan, Apr, Jul, Oct, or FORCE_QUARTERLY=1): the 3-month average position for each
// search in the rankings table on premium-business-page.html, next to what the page says now,
// in ONE issue labeled premium-rankings. A person updates the article; this never edits the site.
//
// Auth: keyless Workload Identity Federation (no key file). The service account needs Viewer
// on GA4 and Restricted access in Search Console.
import { readFileSync } from 'node:fs';

const TOKEN = process.env.GOOGLE_TOKEN;
const GH = process.env.GITHUB_TOKEN || '';
const BD = process.env.BUTTONDOWN_API_KEY || '';
const REPO = process.env.GITHUB_REPOSITORY || 'jasonregino/san-mateo-local';
const PROPERTY = '544225744';
const SITES = ['sc-domain:sanmateolocal.com', 'https://www.sanmateolocal.com/', 'https://sanmateolocal.com/'];
// The searches shown in the article's rankings table. Keep in sync with premium-business-page.html.
const TRACKED = ['new restaurants san mateo', 'san mateo new restaurants', 'san mateo halloween events 2026', 'best burrito san mateo', 'best coffee in san mateo'];

if (!TOKEN) { console.log('No GOOGLE_TOKEN (run in GitHub Actions).'); process.exit(0); }
const auth = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };

// ---- dates (Pacific) ----
const iso = (d) => d.toISOString().slice(0, 10);
const now = new Date();
const firstThis = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const lastMonthEnd = new Date(firstThis - 86400000);
const lastMonthStart = new Date(Date.UTC(lastMonthEnd.getUTCFullYear(), lastMonthEnd.getUTCMonth(), 1));
const prevEnd = new Date(lastMonthStart - 86400000);
const prevStart = new Date(Date.UTC(prevEnd.getUTCFullYear(), prevEnd.getUTCMonth(), 1));
const monthName = (d) => d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
let LAST = { start: iso(lastMonthStart), end: iso(lastMonthEnd), name: monthName(lastMonthStart) };
let PREV = { start: iso(prevStart), end: iso(prevEnd), name: monthName(prevStart) };
// On-demand snapshot: ROLLING_DAYS=30 compares the last 30 days (ending 3 days ago, for Search Console lag)
// with the 30 before, and writes to its own issue (label site-snapshot) so the monthly one is untouched.
const ROLLING = parseInt(process.env.ROLLING_DAYS || '0', 10);
if (ROLLING > 0) {
  const short = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const e1 = new Date(now - 3 * 86400000), s1 = new Date(e1 - (ROLLING - 1) * 86400000);
  const e2 = new Date(s1 - 86400000), s2 = new Date(e2 - (ROLLING - 1) * 86400000);
  LAST = { start: iso(s1), end: iso(e1), name: `The last ${ROLLING} days (${short(s1)} to ${short(e1)})` };
  PREV = { start: iso(s2), end: iso(e2), name: `the ${ROLLING} days before` };
}

const fmt = (n) => Math.round(n).toLocaleString('en-US');
function change(a, b, lowerIsBetter = false) {
  if (!b) return a ? '(new)' : '';
  const pct = ((a - b) / b) * 100;
  if (Math.abs(pct) < 1) return '(about the same)';
  const up = pct > 0;
  const good = lowerIsBetter ? !up : up;
  return `(${up ? 'up' : 'down'} ${Math.abs(Math.round(pct))}% ${good ? '✅' : '⚠️'})`;
}

// ---- GA4 ----
async function ga(body) {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${PROPERTY}:runReport`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`GA4 ${r.status}: ${JSON.stringify(j).slice(0, 300)}`);
  return j;
}
async function gaTotals(range) {
  const j = await ga({ dateRanges: [{ startDate: range.start, endDate: range.end }], metrics: [{ name: 'activeUsers' }, { name: 'sessions' }, { name: 'screenPageViews' }] });
  const v = j.rows?.[0]?.metricValues?.map((m) => +m.value) || [0, 0, 0];
  return { people: v[0], visits: v[1], views: v[2] };
}
async function gaTopPages(range) {
  const j = await ga({ dateRanges: [{ startDate: range.start, endDate: range.end }], dimensions: [{ name: 'pagePath' }], metrics: [{ name: 'screenPageViews' }], orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: ROLLING ? 15 : 8 });
  return (j.rows || []).map((r) => ({ page: r.dimensionValues[0].value, views: +r.metricValues[0].value }));
}

// ---- Search Console ----
let SITE = null;
async function gsc(body) {
  const tries = SITE ? [SITE] : SITES;
  let last = '';
  for (const s of tries) {
    const r = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(s)}/searchAnalytics/query`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
    if (r.ok) { SITE = s; return r.json(); }
    last = `${r.status} ${(await r.text()).slice(0, 200)}`;
  }
  throw new Error(`Search Console: no access to any of ${SITES.join(', ')} (${last}). Add the service account in Search Console > Settings > Users and permissions.`);
}
async function gscTotals(range) {
  const j = await gsc({ startDate: range.start, endDate: range.end, type: 'web' });
  const r = j.rows?.[0] || { clicks: 0, impressions: 0, position: 0 };
  return { clicks: r.clicks, impressions: r.impressions, position: r.position };
}
async function gscTopQueries(range) {
  const j = await gsc({ startDate: range.start, endDate: range.end, type: 'web', dimensions: ['query'], rowLimit: ROLLING ? 15 : 8 });
  return (j.rows || []).map((r) => ({ q: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position }));
}

// ---- Buttondown ----
async function subscribers() {
  if (!BD) return null;
  try {
    const r = await fetch('https://api.buttondown.com/v1/subscribers?type=regular&page_size=1', { headers: { Authorization: `Token ${BD}` } });
    if (!r.ok) return null;
    const j = await r.json();
    return typeof j.count === 'number' ? j.count : null;
  } catch { return null; }
}

// ---- GitHub issue: refresh the one open issue for a label, or create it ----
async function upsertIssue(label, title, body) {
  if (!GH) { console.log(`\n[dry run] ${label}: ${title}\n${body}`); return; }
  const H = { Authorization: `Bearer ${GH}`, Accept: 'application/vnd.github+json', 'User-Agent': 'site-scoreboard', 'Content-Type': 'application/json' };
  const open = await (await fetch(`https://api.github.com/repos/${REPO}/issues?state=open&labels=${label}`, { headers: H })).json().catch(() => []);
  const r = Array.isArray(open) && open.length
    ? await fetch(`https://api.github.com/repos/${REPO}/issues/${open[0].number}`, { method: 'PATCH', headers: H, body: JSON.stringify({ title, body }) })
    : await fetch(`https://api.github.com/repos/${REPO}/issues`, { method: 'POST', headers: H, body: JSON.stringify({ title, body, labels: [label] }) });
  console.log(r.ok ? `${label}: issue saved.` : `${label}: issue save failed ${r.status} ${await r.text()}`);
}

// ---- Monthly scoreboard ----
const L = [];
L.push(`**${LAST.name}** compared with ${PREV.name}. Internal numbers only, never quote them to a business.`, '');
let failures = 0;
try {
  const [a, b] = [await gaTotals(LAST), await gaTotals(PREV)];
  L.push('**Visitors (Google Analytics)**');
  L.push(`- People: ${fmt(a.people)} ${change(a.people, b.people)}`);
  L.push(`- Visits: ${fmt(a.visits)} ${change(a.visits, b.visits)}`);
  L.push(`- Page views: ${fmt(a.views)} ${change(a.views, b.views)}`);
  L.push('', 'Most-viewed pages:');
  for (const p of await gaTopPages(LAST)) L.push(`- ${p.page}: ${fmt(p.views)}`);
  L.push('');
} catch (e) { failures++; L.push(`**Visitors:** could not read Google Analytics (${e.message}).`, ''); }
try {
  const [a, b] = [await gscTotals(LAST), await gscTotals(PREV)];
  L.push('**Google search (Search Console)**');
  L.push(`- Clicks from Google: ${fmt(a.clicks)} ${change(a.clicks, b.clicks)}`);
  L.push(`- Times shown in Google: ${fmt(a.impressions)} ${change(a.impressions, b.impressions)}`);
  L.push(`- Average position: ${a.position.toFixed(1)} ${change(a.position, b.position, true)} (lower is better)`);
  L.push('', 'Top searches that brought clicks:');
  for (const q of await gscTopQueries(LAST)) L.push(`- "${q.q}": ${fmt(q.clicks)} clicks, position ${q.position.toFixed(1)}`);
  L.push('');
} catch (e) { failures++; L.push(`**Google search:** ${e.message}`, ''); }
const subs = await subscribers();
L.push(`**Newsletter subscribers:** ${subs === null ? 'could not read Buttondown' : fmt(subs)}`, '');
L.push('_What moves these numbers: steady local stories, Best-Of guides, new openings and events. Look at which pages led the list above._');
if (ROLLING > 0) await upsertIssue('site-snapshot', `Site snapshot: ${LAST.name}`, L.join('\n'));
else await upsertIssue('site-scoreboard', `Site scoreboard: ${LAST.name}`, L.join('\n'));

// ---- Quarterly Premium-article rankings ----
const quarterly = !ROLLING && (process.env.FORCE_QUARTERLY === '1' || [0, 3, 6, 9].includes(now.getUTCMonth()));
if (quarterly) {
  const end = new Date(now - 3 * 86400000), start = new Date(end - 90 * 86400000);
  const page = readFileSync('premium-business-page.html', 'utf8');
  const onPage = {};
  for (const m of page.matchAll(/<tr><td>([^<]+)<\/td><td class="pos">([^<]+)<\/td><\/tr>/g)) onPage[m[1]] = m[2];
  const R = [`Average Google position over the last 90 days (${iso(start)} to ${iso(end)}), for each search in the rankings table on premium-business-page.html.`, ''];
  R.push('| Search | Article says now | Last 90 days | Times shown |', '|---|---|---|---|');
  try {
    for (const q of TRACKED) {
      const j = await gsc({ startDate: iso(start), endDate: iso(end), type: 'web', dimensions: ['query'], dimensionFilterGroups: [{ filters: [{ dimension: 'query', operator: 'equals', expression: q }] }] });
      const r = j.rows?.[0];
      R.push(`| ${q} | ${onPage[q] || '(not on page)'} | ${r ? 'about #' + Math.round(r.position) : 'no data'} | ${r ? fmt(r.impressions) : 0} |`);
    }
    R.push('', 'Next step: tell Code "update the rankings". Code updates the table, the date range note and the "Last updated" date, and you two decide what to show if a number got worse. Close this issue once the article is updated.');
  } catch (e) { failures++; R.push('', `Could not read Search Console: ${e.message}`); }
  await upsertIssue('premium-rankings', `Premium article: refresh the rankings (${monthName(now)})`, R.join('\n'));
}
if (failures) process.exitCode = 1;
