// Report: for each platform and property, the reviews of the last `days` days (answered ones included) and the 10 most recent reviews.
const db = require('./supabase');
const cache = require('./cache');
const platforms = require('../../config/platforms');

const daysAgo = (days) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
const answered = (r) => Boolean(r.has_owner_reply) || r.reply_status === 'posted';

// rows of one property in the period -> { total, average, stars: {1..5}, answered }. Pure, tested.
exports.summarize = (rows) => {
  const stars = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const r of rows) if (stars[r.rating] !== undefined) stars[r.rating]++;
  const total = rows.length;
  return { total, average: total ? Math.round((rows.reduce((s, r) => s + r.rating, 0) / total) * 100) / 100 : null, stars, answered: rows.filter(answered).length };
};

async function inPeriod(since) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await db.get(`reviews?select=business_id,rating,has_owner_reply,reply_status,removed_at:raw_data->>removed_at&review_date=gte.${since}&order=id.asc&limit=1000&offset=${offset}`);
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

const MARKS = 'removed_at:raw_data->>removed_at,missing_count:raw_data->>missing_count';
const LATEST = `reviewer_name,rating,review_text,review_date,review_date_raw,has_owner_reply,reply_status,owner_reply,${MARKS}`;

exports.build = (days) => cache.memo(`report:${days}`, 30000, async () => {
  const since = daysAgo(days);
  const [businesses, rows] = await Promise.all([
    db.get('businesses?select=id,platform,external_business_id,business_name&active=eq.true&order=business_name.asc'),
    inPeriod(since),
  ]);
  const latest = await Promise.all(businesses.map((b) => db.get(`reviews?select=${LATEST}&business_id=eq.${b.id}&order=review_date.desc.nullslast,collected_at.desc&limit=10`)));
  const byBusiness = new Map(businesses.map((b) => [b.id, []]));
  for (const r of rows) if (byBusiness.has(r.business_id) && !r.removed_at) byBusiness.get(r.business_id).push(r); // reviews deleted on the platform do not count
  return {
    days, since, generatedAt: new Date().toISOString(),
    platforms: Object.keys(platforms).map((p) => {
      const list = businesses.map((b, i) => ({ b, latest: latest[i] })).filter(({ b }) => b.platform === p);
      return {
        id: p, name: platforms[p].name,
        summary: exports.summarize(list.flatMap(({ b }) => byBusiness.get(b.id))),
        businesses: list.map(({ b, latest: recent }) => ({ id: b.id, name: b.business_name, external_id: b.external_business_id, summary: exports.summarize(byBusiness.get(b.id)), latest: recent })),
      };
    }),
  };
});

// Every review of one property in the period, newest first, with what a report reader needs (text, owner reply, reply state, AI summary).
const DETAIL = `id,platform,reviewer_name,rating,review_text,review_date,review_date_raw,has_owner_reply,owner_reply,reply_status,reply_final,language,sentiment,summary,collected_at,${MARKS}`;
exports.reviews = (businessId, days) => cache.memo(`report:reviews:${businessId}:${days}`, 30000, () =>
  db.get(`reviews?select=${DETAIL}&business_id=eq.${businessId}&review_date=gte.${daysAgo(days)}&order=review_date.desc,collected_at.desc&limit=1000`));
