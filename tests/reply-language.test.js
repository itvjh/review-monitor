const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const language = require('../lib/replyLanguage');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const russian = 'Очень нравится этот магазин, хороший все есть. Продавцы милые ❤️';
const english = 'Dear miledy olya,\n\nThank you very much for taking the time to leave us a review. We truly appreciate your kind feedback and are delighted to know about your experience with our store. Your comments are a great motivation for our team to continue improving our services and providing the best possible experience for our guests.\n\nThank you and best regards,\nSontra mini Mart 24h Team';
const correct = 'Здравствуйте!\n\nБольшое спасибо за ваш отзыв! Мы очень рады, что вам понравился наш магазин и доброжелательное обслуживание. Будем рады видеть вас снова!\n\nС уважением,\nSontra mini Mart 24h';
const row = { rating: 5, language: 'ru', reviewer_name: 'miledy olya', business_name: 'Sontra mini Mart 24h', review_text: '(Bản dịch tự động của Google)\nTôi rất thích cửa hàng này, mọi thứ đều tốt cả.\n\n(Bản gốc)\n' + russian };
const gem = text => ({ candidates: [{ content: { parts: [{ text }] } }] });
test('n8n secure VM can initialize the detector with property descriptors disabled', async () => {
  const vm = require('node:vm');
  const context = vm.createContext({}, { codeGeneration: { strings: false, wasm: false } });
  const prelude = 'Object.getPrototypeOf = () => ({}); Reflect.getPrototypeOf = () => ({}); Object.defineProperty = () => ({}); Object.defineProperties = () => ({}); [Object, Function, Array, String, Number, RegExp, Map, Set].forEach(Object.freeze);';
  const result = await vm.runInContext(prelude + '(async () => {' + require('../lib/bundledReplyLanguage') + `return ReplyLanguage.check(${JSON.stringify(row)}, ${JSON.stringify(correct)}); })()`, context, { timeout: 5000 });
  assert.equal(result.ok, true);
  assert.equal(result.expected, 'ru');
});
test('independent detection catches the actual Russian review / English draft incident', () => {
  assert.equal(language.original(row.review_text), russian);
  assert.equal(language.check(row, english).ok, false);
  assert.equal(language.check(row, correct).ok, true);
  assert.equal(language.check(row, 'Kính gửi quý khách miledy olya,\n\n' + correct).ok, false);
  assert.equal(language.check(row, correct + '\n\nThank you and best regards,\nSontra mini Mart 24h Team').ok, false);
  assert.equal(language.check(row, 'Dear miledy olya,\n\n' + correct).ok, false);
  assert.equal(language.target({ ...row, language: 'en' }), 'ru');
  assert.equal(language.normalize('ru-RU'), 'ru');
  assert.equal(language.normalize('unknown'), '');
  assert.equal(language.check({ ...row, review_text: '', language: 'ru' }, english).ok, true);
  assert.equal(language.check(row, 'OK').ok, false);
  assert.equal(language.original('(Original)\n' + russian + '\n(Translated by Google)\nEnglish translation'), russian);
});
test('bundled n8n validator drops incorrect drafts and accepts only a verified single repair', async () => {
  const run = (name, input, context) => new AsyncFunction('$', '$json', require('../lib/bundledReplyLanguage') + fs.readFileSync(`workflows/code/${name}.js`, 'utf8'))(() => ({ item: { json: context } }), input);
  const bad = (await run('validate-ai', gem(JSON.stringify({ sentiment: 'positive', priority: 'low', language: 'ru', reply_draft: english })), row)).json;
  assert.equal(bad.ai_ok, true);
  assert.equal(bad.reply_draft, '');
  assert.ok(bad.reply_language_error);
  const good = (await run('validate-repaired-reply', gem(JSON.stringify({ reply_draft: correct })), bad)).json;
  assert.equal(good.reply_draft, correct);
  assert.equal(good.reply_language_error, null);
  for (const input of [gem(JSON.stringify({ reply_draft: english })), gem('malformed'), { error: { message: '429' } }]) {
    const failed = (await run('validate-repaired-reply', input, bad)).json;
    assert.equal(failed.reply_draft, '');
    assert.ok(failed.reply_language_error);
  }
});
test('dashboard regenerates once; persistent mismatches and quota errors never produce a saved draft', async () => {
  const originalFetch = global.fetch;
  const { draftReply } = require('../dashboard/models/gemini');
  try {
    let calls = 0;
    global.fetch = async () => ({ ok: true, status: 200, json: async () => gem(++calls === 1 ? english : correct) });
    assert.equal(await draftReply(row), correct);
    assert.equal(calls, 2);
    calls = 0;
    global.fetch = async () => { calls++; return { ok: true, status: 200, json: async () => gem(english) }; };
    await assert.rejects(draftReply(row), e => e.status === 422);
    assert.equal(calls, 2);
    calls = 0;
    global.fetch = async () => { calls++; return { ok: false, status: 429 }; };
    await assert.rejects(draftReply(row), e => e.status === 429);
    assert.equal(calls, 1);
  } finally { global.fetch = originalFetch; }
});
test('single/bulk approval and the publisher reject a mismatch before writing or contacting the collector', async () => {
  const Reply = require('../dashboard/models/reply');
  const db = require('../dashboard/models/supabase');
  const collector = require('../dashboard/models/collector');
  const env = require('../config/env');
  const saved = { find: Reply.find, patch: db.patch, post: collector.postReply, mode: env.REPLY_POSTING };
  let touched = 0;
  try {
    Reply.find = async () => ({ ...row, id: 'test', platform: 'google', reply_status: 'pending' });
    db.patch = collector.postReply = async () => { touched++; throw new Error('must never run'); };
    for (const strict of [true, false]) await assert.rejects(Reply.act('test', 'approve', english, { strict }), e => e.status === 400);
    Reply.find = async () => ({ ...row, id: 'test', platform: 'google', reply_status: 'approved', reply_final: english });
    env.REPLY_POSTING = 'dry-run';
    await assert.rejects(require('../dashboard/models/publish').publish('test'), e => e.status === 409 && e.stall);
    assert.equal(touched, 0);
  } finally { Reply.find = saved.find; db.patch = saved.patch; collector.postReply = saved.post; env.REPLY_POSTING = saved.mode; }
});

// A Latin guest name inside a Korean greeting is not read as another language.
{
  const L = require('../lib/replyLanguage');
  const row = { review_text: '좋은위치, 안락한 숙소. 가성비가 좋고 주변에 식당들도 많습니다', language: 'ko', reviewer_name: 'SEUNGWOO (South Korea)', businesses: { business_name: 'Vistara Quy Nhon Sea Hotel' } };
  const reply = 'SEUNGWOO님, 안녕하세요.\n\n소중한 시간을 내어 리뷰를 남겨주셔서 진심으로 감사드립니다. 호텔의 위치와 청결 상태에 만족하셨다니 기쁩니다.\n\n다시 한번 감사드리며, 가까운 시일 내에 다시 모실 수 있기를 바랍니다.\n\n감사합니다.\nVistara Quy Nhon Sea Hotel 드림';
  require('assert').strictEqual(L.check(row, reply).ok, true);
}
