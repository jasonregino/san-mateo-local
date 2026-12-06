// San Mateo Local — business likes ("♡ Picked by a local").
//
// A Vercel serverless function at /api/like.
//   GET  -> { c: { id: count }, r: { id: 1 } }   counts + "liked in the last 30 days"
//   POST { id, like: true|false } -> { ok, n }    add or remove one visitor's like
//
// Counts are REAL visitor likes only. Jason's pick is shown as "Picked by a local"
// and is never added to the count (Jason, 2026-12-05). The page shows the number
// only at 10+ (see /likes.js).
//
// Storage: Upstash Redis via the Vercel Marketplace (free plan, db "sml-likes").
// Env vars are added by the Vercel connection (never in the code):
//   KV_REST_API_URL, KV_REST_API_TOKEN
//
// Anti-stuffing: one like per visitor (hashed IP) per business, plus 60 actions an hour
// per visitor. Not airtight, but enough for likes.
//
// No dependencies: global fetch only.

const crypto = require('crypto');
const { places } = require('../concierge-data.json');

const IDS = new Set(places.map(p => (p.detail || '').replace('/business/', '').replace('.html', '')).filter(Boolean));
const RECENT_MS = 30 * 864e5;
const YEAR_S = 365 * 86400;

async function redis(cmds) {
  const r = await fetch(process.env.KV_REST_API_URL + '/pipeline', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error('kv ' + r.status);
  return (await r.json()).map(x => x.result);
}

const pairs = (arr) => { const o = {}; for (let i = 0; i + 1 < (arr || []).length; i += 2) o[arr[i]] = arr[i + 1]; return o; };

function visitor(req) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
  return crypto.createHash('sha256').update('sml-likes:' + ip).digest('hex').slice(0, 24);
}

module.exports = async (req, res) => {
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return res.status(503).json({ error: 'likes not configured' });
  try {
    if (req.method === 'GET') {
      const [count, last] = await redis([['HGETALL', 'likes:count'], ['HGETALL', 'likes:last']]);
      const c = {}, r = {}, now = Date.now();
      for (const [id, n] of Object.entries(pairs(count))) if (+n > 0) c[id] = +n;
      for (const [id, t] of Object.entries(pairs(last))) if (now - +t < RECENT_MS && c[id]) r[id] = 1;
      res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=300');
      return res.status(200).json({ c, r });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'GET or POST' });

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const id = String(body.id || '');
    if (!IDS.has(id)) return res.status(400).json({ error: 'unknown business' });

    const v = visitor(req);
    const [hits] = await redis([['INCR', `likes:rl:${v}`]]);
    if (hits === 1) await redis([['EXPIRE', `likes:rl:${v}`, 3600]]);
    if (hits > 60) return res.status(429).json({ error: 'slow down' });

    const key = `likes:by:${v}:${id}`;
    if (body.like) {
      const [set] = await redis([['SET', key, '1', 'NX', 'EX', YEAR_S]]);
      if (set === 'OK') await redis([['HINCRBY', 'likes:count', id, 1], ['HSET', 'likes:last', id, String(Date.now())]]);
    } else {
      const [del] = await redis([['DEL', key]]);
      if (del === 1) {
        const [n] = await redis([['HINCRBY', 'likes:count', id, -1]]);
        if (n < 0) await redis([['HSET', 'likes:count', id, 0]]);
      }
    }
    const [n] = await redis([['HGET', 'likes:count', id]]);
    return res.status(200).json({ ok: true, n: Math.max(0, +n || 0) });
  } catch (e) {
    return res.status(500).json({ error: 'likes unavailable' });
  }
};
