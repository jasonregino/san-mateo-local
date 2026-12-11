// One-off look at whether per-business view numbers are big enough for a "your page this week" report
// (Jason, 2026-12-11). Pulls business-page views for the last 7 and 28 days, plus where the claim
// page's traffic comes from (it showed 188 views at a 96% bounce rate, which can mean bots).
// Logs are PUBLIC on this repo: print counts only, never business names. The named list goes to Jason's inbox.
import { readFileSync } from 'node:fs';

const TOKEN = process.env.GA_TOKEN;
const BD_KEY = process.env.BUTTONDOWN_API_KEY;
const PREVIEW_TO = 'regino.jason@gmail.com';
const PROPERTY = '544225744';
if (!TOKEN) { console.log('No GA_TOKEN (run in GitHub Actions).'); process.exit(0); }

const lookup = new Map(JSON.parse(readFileSync('.github/warm-lookup.json', 'utf8')).map(l => [l.id, l]));

async function report(body) {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${PROPERTY}:runReport`, {
    method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) { console.error('GA4 error', r.status, JSON.stringify(j).slice(0, 500)); process.exit(1); }
  return j.rows || [];
}

async function businessViews(startDate) {
  const rows = await report({
    dateRanges: [{ startDate, endDate: 'yesterday' }],
    dimensions: [{ name: 'pagePath' }],
    metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }, { name: 'userEngagementDuration' }],
    dimensionFilter: { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: '/business/' } } },
    limit: 5000,
  });
  const byId = {};
  for (const row of rows) {
    const m = row.dimensionValues[0].value.match(/^\/business\/([^/?#]+?)(\.html)?$/);
    if (!m) continue;
    const v = byId[m[1]] ||= { views: 0, people: 0, secs: 0 };
    v.views += +row.metricValues[0].value; v.people += +row.metricValues[1].value; v.secs += +row.metricValues[2].value;
  }
  return Object.entries(byId).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.views - a.views);
}

const week = await businessViews('7daysAgo');
const month = await businessViews('28daysAgo');
const total = lookup.size;

function spread(list) {
  const at = n => list.filter(x => x.views >= n).length;
  return { any: list.length, five: at(5), ten: at(10), twenty: at(20), top: list.slice(0, 10).map(x => x.views) };
}
const ws = spread(week), ms = spread(month);

// Claim page: where does the traffic come from?
const claimFilter = { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: '/claim' } } };
async function claimBy(dim) {
  const rows = await report({
    dateRanges: [{ startDate: '7daysAgo', endDate: 'today' }],
    dimensions: [{ name: dim }],
    metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }, { name: 'userEngagementDuration' }],
    dimensionFilter: claimFilter, limit: 8,
    orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
  });
  return rows.map(r => ({ k: r.dimensionValues[0].value || '(none)', views: +r.metricValues[0].value, people: +r.metricValues[1].value, secs: +r.metricValues[2].value }));
}
const claim = {};
for (const d of ['pagePath', 'sessionSourceMedium', 'country', 'city', 'deviceCategory', 'browser', 'date']) claim[d] = await claimBy(d);

console.log(`Business pages with views: ${ws.any} of ${total} this week, ${ms.any} in 28 days.`);
console.log(`This week: ${ws.five} pages at 5+ views, ${ws.ten} at 10+, ${ws.twenty} at 20+. Top 10 counts: ${ws.top.join(', ')}`);
console.log(`28 days: ${ms.five} pages at 5+ views, ${ms.ten} at 10+, ${ms.twenty} at 20+. Top 10 counts: ${ms.top.join(', ')}`);
console.log(`Claim page, last 7 days by ${Object.keys(claim).length} breakdowns (details in the email).`);

const name = id => lookup.get(id)?.name || id;
const cat = id => lookup.get(id)?.cat || '';
const avg = x => x.people ? Math.round(x.secs / x.people) + 's' : '0s';
const rankInCat = (list, id) => { const c = cat(id); const same = list.filter(x => cat(x.id) === c); return `#${same.findIndex(x => x.id === id) + 1} of ${same.length} ${c}`; };
const table = list => list.slice(0, 20).map((x, i) => `${i + 1}. **${name(x.id)}** (${cat(x.id)}): ${x.views} views, ${x.people} people, ${avg(x)} avg. ${rankInCat(list, x.id)} with views`).join('\n');
const claimTable = (rows) => rows.map(r => `- ${r.k}: ${r.views} views, ${r.people} people, ${avg(r)} avg`).join('\n');

const subject = `SML business page numbers: week vs month (${new Date().toISOString().slice(0, 10)})`;
const body = `Internal. Never forward this to a business.

## How big are the numbers?

- **Last 7 days:** ${ws.any} of ${total} business pages got any views. ${ws.five} got 5+, ${ws.ten} got 10+, ${ws.twenty} got 20+.
- **Last 28 days:** ${ms.any} pages got any views. ${ms.five} got 5+, ${ms.ten} got 10+, ${ms.twenty} got 20+.

## Top 20, last 7 days

${table(week)}

## Top 20, last 28 days

${table(month)}

## Claim page traffic, last 7 days

**By page**
${claimTable(claim.pagePath)}

**By source**
${claimTable(claim.sessionSourceMedium)}

**By country**
${claimTable(claim.country)}

**By city**
${claimTable(claim.city)}

**By device**
${claimTable(claim.deviceCategory)}

**By browser**
${claimTable(claim.browser)}

**By day**
${claimTable(claim.date)}
`;

if (process.env.LOCAL_PREVIEW) console.log('\nSUBJECT: ' + subject + '\n\n' + body);
if (!BD_KEY) { console.log('No BUTTONDOWN_API_KEY: dry run, nothing emailed.'); process.exit(0); }

const BD = 'https://api.buttondown.com/v1/emails';
const H = { Authorization: `Token ${BD_KEY}`, 'Content-Type': 'application/json' };
const c = await fetch(BD, { method: 'POST', headers: H, body: JSON.stringify({ subject, body, status: 'draft' }) });
const cj = await c.json().catch(() => ({}));
if (!c.ok) { console.error('Draft create failed:', c.status, JSON.stringify(cj)); process.exit(1); }
const s = await fetch(`${BD}/${cj.id}/send-draft`, { method: 'POST', headers: H, body: JSON.stringify({ recipients: [PREVIEW_TO] }) });
if (!s.ok) { console.error('Preview send failed:', s.status, await s.text()); process.exit(1); }
console.log(`\nEmailed to ${PREVIEW_TO}.`);
const del = await fetch(`${BD}/${cj.id}`, { method: 'DELETE', headers: H });
console.log(del.ok ? 'Throwaway draft deleted.' : `Note: draft not deleted (${del.status}), harmless.`);
