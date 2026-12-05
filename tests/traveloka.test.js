const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseDate, identity, stars } = require('../collector/models/travelokaParse');
const Reply = require('../collector/models/travelokaReplyModel');
const Traveloka = require('../collector/models/travelokaModel');
const controller = require('../collector/controllers/travelokaController');
const response = () => ({ code: null, body: '', writeHead(code) { this.code = code; }, end(body) { this.body = body; } });
test('Traveloka request validation rejects malformed IDs and input before browser access', async () => {
  for (const body of ['null', '[]', '{bad', '{}', '{"business_identifier":"20105109","reviewer_name":"Guest","text":"Thank you for your review.","review_id":"../../x"}']) {
    const res = response(); await controller.reply({}, res, body); assert.equal(res.code, 400);
  }
  for (const body of ['null', '[]', '{bad', '{"known":[1]}']) {
    const res = response(); await controller.reviews({}, res, body); assert.equal(res.code, 400);
  }
});
test('Traveloka dates and 10 point scores preserve valid review dates', () => {
  assert.equal(parseDate('Đã gửi đánh giá vào 26 Oct 2026'), '2026-10-26');
  assert.equal(parseDate('Đã gửi đánh giá vào 9 thg 10 2026'), '2026-10-09');
  assert.equal(parseDate('31 Feb 2026'), null);
  assert.equal(parseDate('unknown'), null);
  assert.equal(stars(10), 5); assert.equal(stars(8.5), 4); assert.equal(stars(5), 3); assert.equal(stars(2), 1);
});
test('Traveloka identity survives formatting and reply changes but distinguishes stay/property', () => {
  const row = { name: 'Guest', date: '26 Oct 2026', stay: '25 Oct - 26 Oct 2026', score: 9.1, text: 'Phòng đẹp' };
  const id = identity('20105109', row);
  assert.equal(id, identity('20105109', { ...row, replied: true, reply: 'Thanks', text: ' Phòng   đẹp ' }));
  assert.notEqual(id, identity('20057470', row));
  assert.notEqual(id, identity('20105109', { ...row, stay: '24 Oct - 26 Oct 2026' }));
});
test('Traveloka posting refuses ambiguous review identities before opening a form', async () => {
  const open = Traveloka.openReviews, cards = Traveloka.readCards;
  const row = { name: 'Guest', date: '26 Oct 2026', stay: '25 Oct - 26 Oct 2026', score: 9.1, text: 'Good' };
  Traveloka.openReviews = async () => true; Traveloka.readCards = async () => [row, row];
  try { await assert.rejects(Reply.post({}, { property: '20105109', reviewId: identity('20105109', row), reviewer: 'Guest', text: 'Thanks', dryRun: true }), { code: 'REPLY_MISMATCH' }); }
  finally { Traveloka.openReviews = open; Traveloka.readCards = cards; }
});
