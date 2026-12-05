const { test } = require('node:test');
const assert = require('node:assert/strict');
const { toPayload } = require('../dashboard/models/dashboardSync');

test('dashboard sync body: reviews keyed by the property code, answered when replied or posted, with the guest name', () => {
  const businesses = [{ id: 'b1', platform: 'agoda', external_business_id: '123', business_name: 'Yzistel' }, { id: 'b2', platform: 'google', external_business_id: 'g9', business_name: 'Unused' }];
  const reviews = [
    { review_hash: 'h1', platform: 'agoda', business_id: 'b1', rating: 5, review_text: 'Tốt', reviewer_name: 'An', reply_status: 'posted', reply_final: 'Cảm ơn', has_owner_reply: false },
    { review_hash: 'h2', platform: 'agoda', business_id: 'b1', rating: 2, has_owner_reply: false, reply_status: 'pending', reply_final: 'nháp' },
    { review_hash: 'h3', platform: 'agoda', business_id: 'gone', rating: 4 },
  ];
  const body = toPayload(businesses, reviews);
  assert.deepEqual(body.businesses, [{ platform: 'agoda', external_business_id: '123', business_name: 'Yzistel' }]);
  assert.equal(body.reviews.length, 2);
  assert.equal(body.reviews[0].external_business_id, '123');
  assert.equal(body.reviews[0].answered, true); assert.equal(body.reviews[0].owner_reply, 'Cảm ơn');
  assert.equal(body.reviews[1].answered, false); assert.equal(body.reviews[1].owner_reply, null);
  assert.equal(body.reviews[0].reviewer_name, 'An'); assert.equal(body.reviews[1].reviewer_name, null);
});
