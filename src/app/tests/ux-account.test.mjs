// @vitest-environment jsdom
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { beforeEach, afterEach, expect, test, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ username: '', points: vi.fn(), openAuthModal: vi.fn(), cancellation: vi.fn() }));
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: vi.fn() }) }));
vi.mock('../shared/authModalStyles.js', () => ({}));
vi.mock('../shared/auth.js', () => ({ openAuthModal: mocks.openAuthModal }));
vi.mock('../lib/auth.js', () => ({ getUsername: () => mocks.username, getToken: () => null, isLoggedIn: () => false, sessionCookies: () => [] }));
vi.mock('../my/my.logic.js', () => ({ loadPointsUsage: mocks.points, logout: vi.fn(), loadCancellationCapability: mocks.cancellation, cancelAccount: vi.fn(), completeAccountCancellation: vi.fn(), redeemGiftCode: vi.fn() }));
import { MyPage } from '../my/main.jsx';
import { LoginPage } from '../login/main.jsx';
import { RegisterPage } from '../register/main.jsx';
import { App as ResetPage } from '../forgot-password/main.jsx';
import SuggestionPage from '../suggestion/main.jsx';
import AccountCancellation from '../my/AccountCancellation.jsx';
import { LEGAL_EFFECTIVE_DATE, prepareLegalDocument, assertLegalPublicationDate } from '../legal/publication.js';
import { RATING_TITLES, LABEL_TEXTS, buildSuggestionPayload } from '../suggestion/suggestion.logic.js';
const { createRoot } = await vi.importActual('react-dom/client');
let root;
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  mocks.username = ''; mocks.points.mockReset(); mocks.cancellation.mockReset();
  document.body.innerHTML = '<div id="root"></div>';
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected network request'); }));
});
afterEach(async () => { if (root) { await act(async () => root.unmount()); root = null; } vi.unstubAllGlobals(); });
async function mount(Component, props = {}) {
  root = createRoot(document.querySelector('#root'));
  await act(async () => root.render(React.createElement(Component, props)));
}
test('账户游客只给登录动作并保留导航，不编造今日额度', async () => {
  await mount(MyPage);
  expect(document.body.textContent).toContain('登录后查看账户');
  expect(document.body.textContent).not.toContain('今日');
  expect(document.querySelectorAll('nav a')).toHaveLength(3);
  await act(async () => document.querySelector('.empty-btn').click());
  expect(mocks.openAuthModal).toHaveBeenCalledWith('login');
  expect(mocks.points).not.toHaveBeenCalled();
});
test('正常积分、微信入口和原有礼包兑换入口保留', async () => {
  mocks.username = 'mock-user';
  mocks.points.mockResolvedValue({ pointsLimit: 10, pointsUsed: 2, pointsRemaining: 8, permanentPoints: 5, tier: 0 });
  await mount(MyPage);
  expect(document.body.textContent).toContain('北京时间每周一');
  expect(document.body.textContent).toContain('cqsomt');
  expect(document.querySelector('a[href*="faka"]')).toBeNull();
  expect(document.querySelectorAll('details[open]')).toHaveLength(0);
  await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent.startsWith('设置')).click());
  expect(document.body.textContent).toContain('兑换礼包码');
  await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent.startsWith('兑换礼包码')).click());
  expect(document.querySelector('.gift-code-modal')).not.toBeNull();
});
test.each([401, 503])('积分失败保留权限与恢复分支 %i', async status => {
  mocks.username = 'mock-user'; mocks.points.mockRejectedValue(Object.assign(new Error('mock'), { status }));
  await mount(MyPage);
  expect(document.body.textContent).toContain(status === 401 ? '登录已过期' : '积分额度加载失败');
  if (status === 503) {
    await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === '重试').click());
    expect(mocks.points).toHaveBeenCalledTimes(2);
  }
});
test('认证页无重复品牌口号，密码规则常驻且关联字段', () => {
  for (const [Component, title] of [[LoginPage, '登录'], [RegisterPage, '注册账号'], [ResetPage, '重置密码']]) {
    document.body.innerHTML = renderToStaticMarkup(React.createElement(Component));
    expect(document.querySelector('h1').textContent).toBe(title);
    expect(document.querySelector('.sub')).toBeNull();
    if (Component !== LoginPage) {
      expect(document.querySelector('[aria-describedby="passwordRule"]')).not.toBeNull();
      expect(document.querySelector('#passwordRule').textContent).toBe('密码至少 6 位');
    }
  }
});
test('反馈测有用程度而非准确性，请求字段仍兼容旧接口', () => {
  expect(RATING_TITLES.ai).toBe('解读有用程度');
  expect(LABEL_TEXTS.ai[5]).toBe('非常有帮助');
  expect(buildSuggestionPayload({ ai: 4 }, ' 建议 ')).toMatchObject({ ai: 4, content: '建议' });
  document.body.innerHTML = renderToStaticMarkup(React.createElement(SuggestionPage));
  expect(document.querySelector('.sg-title').textContent).toBe('意见反馈');
  expect(document.querySelector('#sgLoginRequired a').getAttribute('href')).toBe('/login/');
  expect(document.body.textContent).not.toMatch(/让我知道你是谁|宝贵的建议|每一条反馈/);
});
test.each([true, false])('反馈提交完全mock，成功与失败分支 %s', async ok => {
  document.cookie = 'sqw_token=mock-feedback; path=/';
  const request = vi.fn().mockResolvedValue({ ok, json: async () => ok ? {} : { error: '测试提交错误' } });
  vi.stubGlobal('fetch', request);
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
  await mount(SuggestionPage);
  const input = document.querySelector('textarea');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ' mock feedback ');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => document.querySelector('#sgSubmitBtn').click());
  expect(request).toHaveBeenCalledWith('/api/suggestions', expect.objectContaining({ method: 'POST', body: expect.stringContaining('mock feedback') }));
  if (ok) expect(document.querySelector('#sgSuccess').style.display).toBe('block');
  else { expect(alert).toHaveBeenCalledWith(expect.stringContaining('测试提交错误')); expect(document.querySelector('#sgSubmitBtn').disabled).toBe(false); }
  document.cookie = 'sqw_token=; path=/; max-age=0';
  alert.mockRestore();
});

test('注销区分业务数据删除与备份留存，保留不可恢复和身份核验', async () => {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  mocks.cancellation.mockResolvedValue({ verificationMethod: 'password' });
  await mount(AccountCancellation, { username: 'mock-user', onClose: vi.fn() });
  expect(document.querySelector('#cancellationWarning').textContent).toContain('备份及依法保留的信息按隐私政策处理');
  expect(document.querySelector('#cancellationWarning').textContent).toContain('不可恢复');
  expect(document.body.textContent).not.toContain('全部用户业务数据将永久删除');
  expect(document.querySelector('a[href="/legal/#privacy"]')).not.toBeNull();
  expect(document.querySelector('button[type="submit"]').disabled).toBe(true);
});
test('新版法律发布日期已填写，未发布与非法日期仍被闸门拦截', () => {
  expect(LEGAL_EFFECTIVE_DATE).toBe('2026-11-27');
  expect(assertLegalPublicationDate()).toBe(LEGAL_EFFECTIVE_DATE);
  expect(() => assertLegalPublicationDate(null)).toThrow('真实发布日期');
  expect(() => assertLegalPublicationDate('2026-02-30')).toThrow();
  expect(prepareLegalDocument('{{LEGAL_PUBLICATION}}', null)).toContain('待发布');
  expect(prepareLegalDocument('{{LEGAL_PUBLICATION}}', '2026-11-27')).toContain('生效日期：2026-11-27');
  for (const name of ['用户协议', '隐私政策', 'AI使用与风险说明']) {
    const text = prepareLegalDocument(readFileSync(`legal/${name}.md`, 'utf8'));
    expect(text).toContain(`生效日期：${LEGAL_EFFECTIVE_DATE}`); expect(text).not.toContain('待发布'); expect(text).not.toContain('自发布之日起生效');
  }
  const agreement = readFileSync('legal/用户协议.md', 'utf8');
  expect(agreement).toContain('5000 token = 1 积分'); expect(agreement).toContain('礼包码兑换');
  expect(readFileSync('legal/隐私政策.md', 'utf8')).toContain('每个账号保留最近 3 条意见反馈');
});
