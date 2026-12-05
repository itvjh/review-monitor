const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLogin, loginPage, autoLogin } = require('../collector/models/travelokaLogin');
const Traveloka = require('../collector/models/travelokaModel');

function fixture({ path = '/login/', choices = 1, email = 'ops@example.com', renew = true, challenge = false, origin = 'https://accounts.google.com', samePage = false } = {}) {
  let stage = 'login', done = false, closed = false;
  const actions = [];
  const loc = kind => ({
    waitFor: async () => {}, filter() { return this; },
    count: async () => kind === 'choice' ? stage === 'choice' ? choices : 0 : kind === 'heading' ? stage === 'consent' && renew ? 1 : 0 : 1,
    innerText: async () => kind === 'body' ? challenge && stage !== 'login' ? 'Enter verification code' : 'Traveloka' : 'I T ' + email,
    click: async () => { actions.push(kind); if (kind === 'google') stage = 'choice'; if (kind === 'choice') stage = 'consent'; if (kind === 'next') done = true; },
  });
  const target = {
    url: () => origin + '/v3/signin/accountchooser', isClosed: () => closed,
    locator: s => loc(s === 'body' ? 'body' : 'choice'),
    getByRole: role => loc(role === 'link' ? 'choice' : role === 'heading' ? 'heading' : 'next'),
    close: async () => { closed = true; },
  };
  const page = {
    url: () => done ? 'https://tera.traveloka.com/vi-vn/user/property/' : samePage && stage !== 'login' ? target.url() : 'https://tera.traveloka.com' + path,
    isClosed: () => false,
    locator: s => {
      if (/password/.test(s)) throw new Error('Password form must never be used');
      if (s === 'body') return loc('body');
      if (s.includes('property-card')) return { count: async () => done ? 4 : 0 };
      return target.locator(s);
    },
    getByTestId: () => ({ count: async () => 0 }),
    getByText: () => loc('google'), getByRole: target.getByRole,
    waitForEvent: async () => samePage ? null : target, waitForTimeout: async () => {},
  };
  return { page, actions };
}

test('Traveloka uses Google immediately for both login URL variants, including same-tab OAuth', async () => {
  assert.equal(Traveloka.autoLogin, autoLogin);
  for (const options of [{ path: '/login/' }, { path: '/vi-vn/login/' }, { samePage: true }]) {
    const f = fixture(options);
    assert.equal(await createLogin('ops@example.com')(f.page), true);
    assert.deepEqual(f.actions, ['google', 'choice', 'next']);
  }
});

test('Traveloka refuses wrong accounts, ambiguous choices, verification and new permissions, then waits before trying again', async () => {
  for (const options of [{ email: 'other@example.test' }, { choices: 2 }, { challenge: true }, { renew: false }, { origin: 'https://evil.test' }]) {
    const f = fixture(options), login = createLogin('ops@example.com');
    await assert.rejects(login(f.page), { code: 'AUTH_REQUIRED' });
    assert.equal(f.actions.includes('next'), false);
    const before = f.actions.length;
    await assert.rejects(login(f.page), { code: 'AUTH_REQUIRED' });
    assert.equal(f.actions.length, before);
  }
});

test('Traveloka login does not act on another origin or an authenticated page', async () => {
  for (const url of ['http://tera.traveloka.com/login/', 'https://tera.traveloka.com.evil.test/login/', 'https://tera.traveloka.com/vi-vn/user/property/']) {
    assert.equal(loginPage(url), false);
    assert.equal(await createLogin()({ url: () => url }), false);
  }
});
