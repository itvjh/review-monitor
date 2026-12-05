// Report scan: reads every active property of the chosen platforms back to `since` (30 days by default) and saves the reviews the database
// lacks, answered ones included. No AI analysis (Gemini quota): rows are marked raw_data.collected_by = 'report_scan'.
// One scan at a time; its progress lives in memory for the report page.
const db = require('./supabase');
const collector = require('./collector');
const cache = require('./cache');
const dashboardSync = require('./dashboardSync');
const platforms = require('../../config/platforms');
const { HttpError } = require('./httpError');
const language = require('../../lib/replyLanguage');
const tinyld = require('tinyld');

let state = { running: false };
exports.status = () => ({ ...state, errors: [...(state.errors || [])] });

const daysAgo = (days) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);

// No AI ran, so the review language (needed to draft a reply in it later) is guessed from the guest's original text: the best candidate,
// even a close call ("Хороший магазин": ru just ahead of uk), beats none. null when there is no text.
exports.languageOf = (text) => {
  const original = language.original(text);
  const top = original && /\p{L}/u.test(original) ? tinyld.detectAll(original)[0] : null;
  return top ? language.normalize(top.lang) || null : null;
};

// A collector review record -> a reviews row (same columns as the n8n "Save Review" node, minus the AI fields).
exports.toRow = (r, platform, businessId, now) => ({
  platform, business_id: businessId, review_hash: r.review_hash, external_review_id: r.review_id || null, language: exports.languageOf(r.review_text),
  reviewer_name: r.reviewer_name, rating: r.rating, review_text: r.review_text || '', review_date: r.review_date || null,
  review_date_raw: r.review_date_text || null, owner_reply: r.owner_reply || null, has_owner_reply: Boolean(r.has_owner_reply),
  raw_data: { source_locator: r.source_locator || null, reply_allowed: r.reply_allowed === undefined ? null : r.reply_allowed, source_score: r.raw_score === undefined ? null : r.raw_score, collected_by: 'report_scan' },
  collected_at: now,
});

// Stored review not listed by the platform any more -> raw_data.missing_count + 1 (and missing_since); a second scan in a row without it ->
// removed_at ("đã bị xóa trên nền tảng"). Listed again -> the marks go. Pure decision, tested. -> the new raw_data, or null when unchanged.
exports.removalMark = (raw, listed, now) => {
  const r = raw || {};
  if (listed) {
    if (!r.missing_count && !r.removed_at) return null;
    const { missing_count, missing_since, removed_at, ...rest } = r;
    return rest;
  }
  const count = (r.missing_count || 0) + 1;
  return { ...r, missing_count: count, missing_since: r.missing_since || now, removed_at: count >= 2 ? r.removed_at || now : null };
};

// Only reviews well inside the read window are judged: relative dates ("3 tuần trước") are approximate near its edge. -> how many are now tagged removed
async function trackRemoved(businessId, since, seen, now) {
  const from = new Date(Date.parse(since) + 2 * 864e5).toISOString().slice(0, 10);
  const listed = new Set(seen.map((s) => s.review_hash));
  const rows = await db.get(`reviews?select=id,review_hash,raw_data&business_id=eq.${businessId}&review_date=gte.${from}&limit=5000`);
  let removed = 0;
  for (const row of rows) {
    const next = exports.removalMark(row.raw_data, listed.has(row.review_hash), now);
    if (next) await db.patch(`reviews?id=eq.${row.id}`, { raw_data: next });
    if (next && next.removed_at) removed++;
  }
  return removed;
}

async function run(list, since) {
  try {
    const rows = await db.get(`businesses?select=id,platform,external_business_id,business_name&active=eq.true&platform=in.(${list.join(',')})&order=business_name.asc`);
    state.total = rows.length;
    if (list.includes('google')) await collector.freshRun(); // the removal check needs a fresh Google feed, not the one cached by the last scan
    for (const p of list) {
      const own = rows.filter((r) => r.platform === p);
      for (let i = 0; i < own.length; i++) {
        const b = own[i];
        state.current = `${platforms[p].name} · ${b.business_name}`;
        try {
          const known = (await db.get(`reviews?select=review_hash&business_id=eq.${b.id}&limit=10000`)).map((r) => r.review_hash);
          const out = await collector.readReviews(platforms[p].workflow.reviews, {
            businesses: [{ business_identifier: b.external_business_id, business_name: b.business_name }], limit: 500, stopAfterKnown: 100, known, since,
          });
          if (out.status !== 'OK') {
            state.errors.push(`${state.current}: ${out.error_code || out.status} ${out.error_message || ''}`.trim());
            if (out.error_code === 'AUTH_REQUIRED') { state.done += own.length - i; break; } // logged out or blocked: the other properties would fail the same way
            state.done++;
            continue;
          }
          for (const e of out.errors || []) state.errors.push(`${state.current}: ${e.error_code} ${e.error_message}`);
          const now = new Date().toISOString();
          state.saved += await db.insertNew('reviews', 'review_hash', (out.reviews || []).map((r) => exports.toRow(r, p, b.id, now)));
          // A complete read (no error for this property) that lists what is still on the platform: tag what is gone.
          if (Array.isArray(out.seen) && out.seen.length && !(out.errors || []).length) state.removed += await trackRemoved(b.id, since, out.seen, now);
        } catch (e) { state.errors.push(`${state.current}: ${e.message}`); }
        state.done++;
      }
    }
  } catch (e) { state.errors.push(e.message); }
  finally {
    Object.assign(state, { running: false, current: null, finishedAt: new Date().toISOString() });
    cache.clear();
    dashboardSync.kick();
  }
}

// selected: platform ids ([] or undefined = all). -> the status right after starting
exports.start = (selected, days = 30) => {
  if (state.running) throw new HttpError(409, 'Đang quét cho báo cáo. Đợi lượt hiện tại xong.');
  const list = Array.isArray(selected) && selected.length ? selected : Object.keys(platforms);
  if (list.some((p) => typeof p !== 'string' || !Object.hasOwn(platforms, p)) || new Set(list).size !== list.length) throw new HttpError(400, 'Nền tảng không hợp lệ.');
  const since = daysAgo(days);
  state = { running: true, since, platforms: list, startedAt: new Date().toISOString(), finishedAt: null, current: null, done: 0, total: 0, saved: 0, removed: 0, errors: [] };
  void run(list, since);
  return exports.status();
};
