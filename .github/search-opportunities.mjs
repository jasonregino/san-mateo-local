// On-demand Search Console pull for "almost there" searches: every search + page pair from the
// last 90 days (clicks, times shown, average position). Runs in GitHub Actions
// (.github/workflows/search-opportunities.yml, Run workflow button) and saves search-data.json
// as a downloadable artifact. Read-only: it never edits the site.
import { writeFileSync } from 'node:fs';

const TOKEN = process.env.GOOGLE_TOKEN;
if (!TOKEN) { console.log('No GOOGLE_TOKEN (run in GitHub Actions).'); process.exit(0); }
const SITE = 'sc-domain:sanmateolocal.com';
const iso = (d) => d.toISOString().slice(0, 10);
const end = new Date(Date.now() - 3 * 864e5), start = new Date(end - 90 * 864e5);

async function query(dimensions) {
  const rows = [];
  for (let startRow = 0; ; startRow += 25000) {
    const r = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(SITE)}/searchAnalytics/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ startDate: iso(start), endDate: iso(end), type: 'web', dimensions, rowLimit: 25000, startRow }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`Search Console ${r.status}: ${JSON.stringify(j).slice(0, 300)}`);
    rows.push(...(j.rows || []));
    if (!j.rows || j.rows.length < 25000) return rows;
  }
}

const byQueryPage = await query(['query', 'page']);
const byPage = await query(['page']);
writeFileSync('search-data.json', JSON.stringify({ start: iso(start), end: iso(end), byQueryPage, byPage }));
console.log(`${iso(start)} to ${iso(end)}: ${byQueryPage.length} search+page rows, ${byPage.length} pages.`);
