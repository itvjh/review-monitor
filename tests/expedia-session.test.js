const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const path = require('node:path');

function fixture(failsAgain = false) {
  let phase = 'initial', navigations = 0, logins = 0;
  const file = path.resolve(__dirname, '../collector/models/expediaModel.js');
  const localRequire = createRequire(file), exported = {};
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    module: { exports: exported }, exports: exported, URL,
    require: name => name === './expediaLogin' ? {
      loginOrigin: url => url.includes('/Account/Logon'),
      autoLogin: async () => { logins++; phase = 'authenticated'; return true; },
    } : localRequire(name),
  }, { filename: file });
  const page = {
    goto: async url => { navigations++; phase = url.includes('MultiProperty.html') ? 'login' : navigations === 1 || failsAgain ? 'initial' : 'authenticated'; },
    url: () => phase === 'login' ? 'https://www.expediapartnercentral.com/Account/Logon' : 'https://apps.expediapartnercentral.com/supply/reviews/post-stay-reviews?propertyId=76784107',
    waitForTimeout: async () => {},
    frames: () => [{ evaluate: async () => phase === 'login' ? 'Sign in' : 'Reviews' }],
    locator: selector => ({ count: async () => selector.includes('password') ? phase === 'login' ? 1 : 0 : phase === 'login' ? 0 : 1 }),
    getByRole: () => ({ count: async () => { if (phase === 'initial') phase = 'login'; return 0; } }),
  };
  return { page, model: exported, logins: () => logins };
}

test('Expedia recovers when an initial review card is followed by a late login redirect', async () => {
  const f = fixture();
  assert.equal(await f.model.openReviews(f.page, '76784107'), true);
  assert.equal(f.logins(), 1);
});

test('Expedia late-session recovery is bounded when the portal redirects to login again', async () => {
  const f = fixture(true);
  await assert.rejects(f.model.openReviews(f.page, '76784107'), { code: 'AUTH_REQUIRED' });
  assert.equal(f.logins(), 1);
});
