// Approves pending AI drafts by itself, with the same strict check as "Duyệt hàng loạt": a draft with any lint warning, a 1-3 star review,
// a reply naming the guest where the platform forbids it, or a reply in the wrong language stays in "Chờ duyệt" for a person.
// Runs after a manual crawl and every 10 minutes (the n8n schedules do not pass through this server). AUTO_APPROVE=0 in .env turns it off.
const db = require('./supabase');
const cache = require('./cache');
const Reply = require('./reply');
const env = require('../../config/env');

const CHECK_MS = 10 * 60e3;
let busy = null;
const state = { lastAt: null, approved: 0, kept: 0, lastError: null };
exports.enabled = () => env.AUTO_APPROVE !== '0';
exports.status = () => ({ ...state, enabled: exports.enabled() });

// approve(id, text): Reply.act strict approval. Pure loop over the rows, tested. -> { approved, kept: [{id, reason}] }
exports.run = async (rows, approve) => {
  const out = { approved: 0, kept: [] };
  for (const r of rows) {
    const text = (r.reply_final || r.reply_draft || '').trim();
    if (!text) continue;
    try { await approve(r.id, text); out.approved++; } catch (e) { out.kept.push({ id: r.id, reason: e.message }); }
  }
  return out;
};

async function pass() {
  const rows = await db.get('reviews?select=id,reply_draft,reply_final&reply_status=eq.pending&order=collected_at.asc&limit=500');
  const out = await exports.run(rows, (id, text) => Reply.act(id, 'approve', text, { strict: true }));
  Object.assign(state, { lastAt: new Date().toISOString(), approved: state.approved + out.approved, kept: out.kept.length, lastError: null });
  if (out.approved) { cache.clear(); require('./queue').kick(); console.log(`[auto approve] duyệt ${out.approved} bài, giữ lại ${out.kept.length} bài cho người duyệt`); }
}

// Never throws; a run already going is joined, not doubled.
exports.kick = () => {
  if (!exports.enabled()) return Promise.resolve();
  busy ??= pass().catch((e) => { state.lastError = e.message; console.error(`[auto approve] ${e.message}`); }).finally(() => { busy = null; });
  return busy;
};

exports.start = () => {
  if (!exports.enabled()) return console.log('[auto approve] off (AUTO_APPROVE=0)');
  exports.kick();
  setInterval(exports.kick, CHECK_MS).unref();
};
