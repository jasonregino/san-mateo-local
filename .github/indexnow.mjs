// IndexNow: tells Bing (the search engine behind ChatGPT search) which pages are new or changed, with no
// Bing login (Jason, 2026-12-14: his network can't reach bing.com, so this runs on GitHub's servers).
// Key file lives at https://sanmateolocal.com/<key>.txt (proves we own the site). Key is in .github/indexnow-key.txt.
//   node .github/indexnow.mjs                 -> every URL in sitemap.xml
//   node .github/indexnow.mjs a.html b.html   -> just those pages (paths relative to the site root)
import { readFileSync } from 'node:fs';
const HOST = 'sanmateolocal.com';
const key = readFileSync('.github/indexnow-key.txt', 'utf8').trim();
let urls = process.argv.slice(2).filter(p => p.endsWith('.html')).map(p => `https://${HOST}/${p.replace(/^\//, '')}`);
if (!urls.length) urls = [...readFileSync('sitemap.xml', 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
urls = [...new Set(urls)].slice(0, 10000);
if (!urls.length) { console.log('Nothing to submit.'); process.exit(0); }
const r = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: HOST, key, keyLocation: `https://${HOST}/${key}.txt`, urlList: urls }),
});
console.log(`IndexNow: submitted ${urls.length} URL(s), response ${r.status} ${r.statusText}`);
if (r.status >= 400) { console.log((await r.text()).slice(0, 300)); process.exit(1); }
