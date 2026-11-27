// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
vi.mock('../lib/auth.js', () => ({ getToken: () => document.cookie.includes('sqw_token=test-token') ? 'test-token' : null }));
import { redeemGiftCode } from './my.logic.js';
import GiftCodeModal from './GiftCodeModal.jsx';

let root;
afterEach(async () => {
  if (root) { await act(async () => root.unmount()); root = null; }
  document.body.innerHTML = '';
  document.cookie = 'sqw_token=; path=/; max-age=0';
  vi.unstubAllGlobals();
});

test('guest redemption stops before requesting the service', async () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  await expect(redeemGiftCode('TEST')).rejects.toMatchObject({ status: 401 });
  expect(fetch).not.toHaveBeenCalled();
});

test('redemption preserves the endpoint, authorization, payload and reward', async () => {
  document.cookie = 'sqw_token=test-token; path=/';
  const reward = { rewardType: 'points', rewardValue: 100 };
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => reward });
  vi.stubGlobal('fetch', fetch);
  await expect(redeemGiftCode('TEST')).resolves.toEqual(reward);
  expect(fetch).toHaveBeenCalledWith('/api/user/redeem-gift-code', {
    method: 'POST', headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'TEST' }),
  });
});

test.each(['code', 'errorCode'])('redemption preserves the server error code in %s', async key => {
  document.cookie = 'sqw_token=test-token; path=/';
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 409,
    json: async () => ({ error: '已兑换', [key]: 'GIFT_CODE_NOT_NEEDED' }) }));
  await expect(redeemGiftCode('TEST')).rejects.toMatchObject({ status: 409, code: 'GIFT_CODE_NOT_NEEDED', message: '已兑换' });
});

test('non-JSON service failure uses the shipped fallback', async () => {
  document.cookie = 'sqw_token=test-token; path=/';
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => { throw new Error('not JSON'); } }));
  await expect(redeemGiftCode('TEST')).rejects.toMatchObject({ status: 503, message: '兑换失败，请稍后重试' });
});

test('modal preserves empty-code feedback, backdrop dismissal and close reset', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  root = createRoot(host);
  const onClose = vi.fn();
  const render = open => act(async () => root.render(React.createElement(GiftCodeModal, { open, onClose, onRedeemed: vi.fn() })));
  await render(true);
  expect(host.querySelector('[role="dialog"]').textContent).toContain('输入一次性礼包码，兑换会员等级或永久积分。');
  await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(host.querySelector('[role="status"]').textContent).toBe('请输入礼包码');
  await act(async () => host.querySelector('.gift-code-overlay').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  expect(onClose).toHaveBeenCalledOnce();
  await render(false); expect(host.innerHTML).toBe('');
  await render(true); expect(host.querySelector('[role="status"]')).toBeNull();
});
