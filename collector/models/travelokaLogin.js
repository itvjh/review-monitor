const env = require('../../config/env');
const { CodedError } = require('./errors');

const ORIGIN = 'https://tera.traveloka.com';
const count = loc => loc.count().catch(() => 0);
const parseUrl = value => { try { return new URL(value); } catch { return null; } };
function loginPage(value) {
  const u = new URL(value);
  return u.origin === ORIGIN && /^\/(?:[a-z]{2}-[a-z]{2}\/)?(?:login|sign-in|signin)\/?$/i.test(u.pathname);
}
async function authenticated(page) {
  const u = new URL(page.url());
  return u.origin === ORIGIN && !/login|logout|sign-in|signin/i.test(u.pathname) &&
    (await count(page.locator('[data-testid^="property-card-"]')) > 0 || await count(page.getByTestId('active-property-id')) > 0);
}
function createLogin(account = env.TRAVELOKA_GOOGLE_ACCOUNT || '', now = Date.now) {
  let retryAt = 0;
  return async (page) => {
    if (!loginPage(page.url())) return false;
    if (now() < retryAt) throw new CodedError('AUTH_REQUIRED', 'Traveloka cần đăng nhập Google trong Chrome riêng; tự động thử lại sau 10 phút.');
    retryAt = now() + 10 * 60000;
    let popup;
    try {
      const body = await page.locator('body').innerText();
      if (/captcha|verify you are human|access denied|temporarily restricted/i.test(body)) throw new Error();
      const google = page.getByText('Sign in with Google', { exact: true });
      await google.waitFor({ state: 'visible', timeout: 15000 });
      const opening = page.waitForEvent('popup', { timeout: 5000 }).catch(() => null);
      await google.click({ timeout: 8000 });
      popup = await opening;
      const target = popup || page;
      let selected = false, continued = false;
      for (let i = 0; i < 120; i++) {
        if (await authenticated(page)) { retryAt = 0; return true; }
        if (target.isClosed()) { await page.waitForTimeout(500); continue; }
        if (parseUrl(target.url())?.origin === 'https://accounts.google.com') {
          const text = await target.locator('body').innerText().catch(() => '');
          if (/captcha|verify you are human|2.step verification|xác minh 2 bước|verification code|mã xác minh/i.test(text)) break;
          if (!selected) {
            const choice = account ? target.getByRole('link').filter({ hasText: account }) : target.locator('[data-identifier]');
            if (await count(choice) === 1) {
              if (account && !(await choice.innerText()).toLowerCase().split(/\s+/).includes(account.toLowerCase())) break;
              await choice.click({ timeout: 8000 }); selected = true;
            }
          }
          const renewing = target.getByRole('heading', { name: /^(Bạn đang đăng nhập lại vào|You[’']re signing back in to) (Traveloka|Traveloka TERA|traveloka\.com)$/i });
          if (!continued && await count(renewing) === 1) {
            const next = target.getByRole('button', { name: /^(Tiếp tục|Continue)$/i });
            if (await count(next) === 1) { await next.click({ timeout: 8000 }); continued = true; }
          }
        }
        await page.waitForTimeout(500);
      }
      throw new Error();
    } catch {
      throw new CodedError('AUTH_REQUIRED', 'Traveloka chưa hoàn tất đăng nhập Google. Chọn đúng tài khoản hoặc xác minh trong Chrome riêng; tự động thử lại sau 10 phút.');
    } finally {
      if (popup && !popup.isClosed()) await popup.close().catch(() => {});
    }
  };
}
module.exports = { loginPage, createLogin, autoLogin: createLogin() };
