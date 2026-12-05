const { test } = require('node:test');
const assert = require('node:assert/strict');
const { summarize } = require('../dashboard/models/report');
const { toRow } = require('../dashboard/models/reportScan');
const { parse } = require('../collector/controllers/readOptions');

test('report figures per property: count, average, star spread, answered (owner reply or posted by us)', () => {
  const s = summarize([{ rating: 5, has_owner_reply: true }, { rating: 4, reply_status: 'posted' }, { rating: 1 }, { rating: 5, reply_status: 'pending' }]);
  assert.deepEqual(s, { total: 4, average: 3.75, stars: { 1: 1, 2: 0, 3: 0, 4: 1, 5: 2 }, answered: 2 });
  assert.deepEqual(summarize([]), { total: 0, average: null, stars: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, answered: 0 });
});

test('a report-scan review is saved like a crawled one, without AI fields, and marked as such', () => {
  const row = toRow({ review_hash: 'h', review_id: '9', reviewer_name: 'An', rating: 4, review_text: 'ok', review_date: '2026-11-01', review_date_text: 'Nov 1, 2026', owner_reply: 'Thanks', has_owner_reply: true, raw_score: 8, reply_allowed: true }, 'expedia', 'b1', 'now');
  assert.equal(row.platform, 'expedia');
  assert.equal(row.business_id, 'b1');
  assert.equal(row.has_owner_reply, true);
  assert.equal(row.raw_data.collected_by, 'report_scan');
  assert.equal(row.raw_data.source_score, 8);
  assert.equal('sentiment' in row || 'reply_status' in row, false);
});

test('collector accepts only a YYYY-MM-DD `since`', () => {
  assert.equal(parse(JSON.stringify({ since: '2026-10-10' })).since, '2026-10-10');
  assert.equal(parse(JSON.stringify({ since: '10/10/2026' })).since, undefined);
  assert.equal(parse('{}').since, undefined);
});

test('a review missing from the platform is tagged removed only after two scans in a row, and untagged when it shows again', () => {
  const { removalMark } = require('../dashboard/models/reportScan');
  const once = removalMark({ source_locator: 1 }, false, 't1');
  assert.deepEqual(once, { source_locator: 1, missing_count: 1, missing_since: 't1', removed_at: null });
  const twice = removalMark(once, false, 't2');
  assert.equal(twice.removed_at, 't2');
  assert.equal(twice.missing_since, 't1');
  assert.deepEqual(removalMark(twice, true, 't3'), { source_locator: 1 });
  assert.equal(removalMark({ source_locator: 1 }, true, 't'), null); // nothing to change
});

test('auto approval approves what passes the strict check and keeps the rest for a person', async () => {
  const { run } = require('../dashboard/models/autoApprove');
  const seen = [];
  const out = await run([{ id: 'a', reply_draft: ' Cảm ơn ' }, { id: 'b', reply_draft: 'x' }, { id: 'c', reply_draft: '' }, { id: 'd', reply_draft: 'old', reply_final: 'edited' }],
    async (id, text) => { seen.push([id, text]); if (id === 'b') throw new Error('Đánh giá 1-3 sao'); });
  assert.equal(out.approved, 2);
  assert.deepEqual(out.kept, [{ id: 'b', reason: 'Đánh giá 1-3 sao' }]);
  assert.deepEqual(seen, [['a', 'Cảm ơn'], ['b', 'x'], ['d', 'edited']]);
});
