// Heart ("Picked by a local") click history from GA4 (Jason, 2026-12-13). The like counter in Redis keeps
// only each business's latest like time; GA4 has every like_business / unlike_business event with a date.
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
  return r.ok ? { rows: j.rows || [] } : { error: `${r.status} ${JSON.stringify(j).slice(0, 300)}` };
}

const likeEvents = { orGroup: { expressions: ['like_business', 'unlike_business'].map(value =>
  ({ filter: { fieldName: 'eventName', stringFilter: { matchType: 'EXACT', value } } })) } };
const base = dims => ({
  dateRanges: [{ startDate: '2026-12-01', endDate: 'today' }],
  dimensions: dims.map(name => ({ name })),
  metrics: [{ name: 'eventCount' }, { name: 'totalUsers' }],
  dimensionFilter: likeEvents, limit: 2000,
});

// business_id only comes back if it is registered as a custom dimension in GA4. If not, fall back to the
// page the heart was clicked on (exact for business pages; a guide page means "a card on that guide").
let byBiz = await report(base(['date', 'eventName', 'customEvent:business_id', 'pagePath', 'country', 'deviceCategory']));
const hasId = !byBiz.error;
if (!hasId) {
  console.log('business_id is not a registered GA4 custom dimension; using the page path instead.');
  byBiz = await report(base(['date', 'eventName', 'pagePath', 'country', 'deviceCategory']));
  if (byBiz.error) { console.error('GA4 error', byBiz.error); process.exit(1); }
}

const rows = byBiz.rows.map(r => {
  const d = r.dimensionValues.map(x => x.value), m = r.metricValues.map(x => +x.value);
  const [date, ev] = d, rest = d.slice(2);
  const [id, page, country, device] = hasId ? rest : [null, ...rest];
  return { date, ev, id, page, country, device, n: m[0], people: m[1] };
}).sort((a, b) => a.date.localeCompare(b.date));

const likes = rows.filter(r => r.ev === 'like_business').reduce((s, r) => s + r.n, 0);
const unlikes = rows.filter(r => r.ev === 'unlike_business').reduce((s, r) => s + r.n, 0);
const days = [...new Set(rows.map(r => r.date))].length;
console.log(`Since 2026-12-01: ${likes} likes, ${unlikes} unlikes over ${days} days (${hasId ? 'by business' : 'by page'}).`);

const who = r => {
  if (r.id) return lookup.get(r.id)?.name || r.id;
  const m = (r.page || '').match(/^\/business\/([^/?#]+?)(\.html)?$/);
  return m ? (lookup.get(m[1])?.name || m[1]) : `a card on ${r.page}`;
};
const day = s => `${s.slice(4, 6)}/${s.slice(6, 8)}`;
const lines = rows.map(r => `- ${day(r.date)} · ${r.ev === 'like_business' ? '♥ like' : '♡ unlike'} · **${who(r)}** · ${r.n}x${r.people > 1 ? ` (${r.people} people)` : ''} · ${r.country}, ${r.device}${r.id && r.page ? ` · on ${r.page}` : ''}`).join('\n');

const subject = `SML heart clicks so far (${new Date().toISOString().slice(0, 10)})`;
const body = `Internal. Never forward this to a business.

**Since Dec 1:** ${likes} likes, ${unlikes} unlikes, across ${days} days.
${hasId ? '' : '\n_Note: GA4 is not set up to report which business a heart on a guide card belongs to, so those show as "a card on [guide page]". Business-page hearts are exact._\n'}
Your own clicks are hidden only if that browser has the internal flag (?internal=1).

## Every heart click, by day

${lines || '- none yet'}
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
