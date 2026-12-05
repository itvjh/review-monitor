// Sends the reviews to the VJH review dashboard (POST <DASHBOARD_SYNC_URL>, Bearer DASHBOARD_SYNC_TOKEN) for its platform reports.
// Every send carries the last 35 days, so a reply posted later or a send that failed is caught up by the next one; the dashboard
// updates rows by review_hash, so sending a review twice is harmless. The guest's name goes along (reviewer_name).
// When: at start, after a manual crawl or a report scan (kick), and every 10 minutes when the newest review changed (the n8n
// schedules do not pass through this server), or at least every 6 hours. Without the two .env values it does nothing.
const db = require('./supabase');
const env = require('../../config/env');

const DAYS = 35, CHECK_MS = 10 * 60e3, FULL_MS = 6 * 3600e3;
const COLS = 'review_hash,platform,business_id,external_review_id,reviewer_name,rating,review_text,review_date,has_owner_reply,owner_reply,reply_status,reply_final,sentiment,summary,language,collected_at,removed_at:raw_data->>removed_at';
let sentNewest = null, sentAt = 0, busy = null;
const state = { lastResult: null, lastError: null, lastAt: null };
exports.status = () => ({ ...state, configured: Boolean(env.DASHBOARD_SYNC_URL && env.DASHBOARD_SYNC_TOKEN) });

// businesses + reviews rows of this database -> the body the dashboard expects. Pure, tested.
exports.toPayload = (businesses, reviews) => {
  const byId = new Map(businesses.map((b) => [b.id, b]));
  const kept = reviews.filter((r) => byId.has(r.business_id));
  const used = new Set(kept.map((r) => r.business_id));
  return {
    businesses: businesses.filter((b) => used.has(b.id)).map((b) => ({ platform: b.platform, external_business_id: b.external_business_id, business_name: b.business_name })),
    reviews: kept.map((r) => {
      const posted = r.reply_status === 'posted';
      return {
        review_hash: r.review_hash, platform: r.platform, external_business_id: byId.get(r.business_id).external_business_id,
        external_review_id: r.external_review_id || null, reviewer_name: r.reviewer_name || null, rating: r.rating, review_text: r.review_text || '', review_date: r.review_date || null,
        answered: Boolean(r.has_owner_reply) || posted, owner_reply: r.owner_reply || (posted ? r.reply_final || null : null),
        sentiment: r.sentiment || null, summary: r.summary || null, language: r.language || null, collected_at: r.collected_at || null,
        removed_at: r.removed_at || null, // deleted on the platform (report scan); the dashboard ignores the field until it stores it
      };
    }),
  };
};

async function recent(since) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await db.get(`reviews?select=${COLS}&or=(review_date.gte.${since},collected_at.gte.${since})&order=collected_at.asc&limit=1000&offset=${offset}`);
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

async function push() {
  const since = new Date(Date.now() - DAYS * 864e5).toISOString().slice(0, 10);
  const [businesses, reviews] = await Promise.all([db.get('businesses?select=id,platform,external_business_id,business_name'), recent(since)]);
  const body = exports.toPayload(businesses, reviews);
  const res = await fetch(env.DASHBOARD_SYNC_URL, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.DASHBOARD_SYNC_TOKEN}` },
    body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`dashboard ${res.status}: ${out.message || ''}`.trim());
  sentNewest = reviews.reduce((m, r) => (r.collected_at > m ? r.collected_at : m), sentNewest || '');
  sentAt = Date.now();
  Object.assign(state, { lastResult: out, lastError: null, lastAt: new Date().toISOString() });
  console.log(`[dashboard sync] ${out.sources} cơ sở, ${out.reviews} đánh giá`);
}

// Starts a send unless one is running; never throws (a failure is logged and retried at the next check).
exports.kick = () => {
  if (!env.DASHBOARD_SYNC_URL || !env.DASHBOARD_SYNC_TOKEN) return Promise.resolve();
  busy ??= push().catch((e) => { Object.assign(state, { lastError: e.message, lastAt: new Date().toISOString() }); console.error(`[dashboard sync] ${e.message}`); })
    .finally(() => { busy = null; });
  return busy;
};

exports.start = () => {
  if (!env.DASHBOARD_SYNC_URL || !env.DASHBOARD_SYNC_TOKEN) return console.log('[dashboard sync] off: DASHBOARD_SYNC_URL / DASHBOARD_SYNC_TOKEN not set');
  exports.kick();
  setInterval(async () => {
    try {
      const newest = (await db.get('reviews?select=collected_at&order=collected_at.desc&limit=1'))[0]?.collected_at || null;
      if (newest !== sentNewest || Date.now() - sentAt > FULL_MS) exports.kick();
    } catch (e) { console.error(`[dashboard sync] check: ${e.message}`); }
  }, CHECK_MS).unref();
};
