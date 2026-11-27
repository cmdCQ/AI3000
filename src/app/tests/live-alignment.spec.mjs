import { test, expect } from '@playwright/test';

// All API traffic is mocked. These tests must never send SMS or redeem a real code.
const quota = { pointsUsed: 2.5, pointsLimit: 10, pointsRemaining: 7.5, permanentPoints: 12, tier: 0 };
test.beforeEach(async ({ page }) => {
  await page.route('**/fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
  await page.route('**/api/**', r => r.fulfill({ status: 404, json: { error: 'Unmocked fixture endpoint' } }));
});

async function openGift(page) {
  await page.addInitScript(() => {
    document.cookie = 'sqw_username=fixture-user; path=/';
    document.cookie = 'sqw_token=fixture-token; path=/';
  });
  await page.route('**/api/user/points', r => r.fulfill({ json: quota }));
  await page.goto('/my/');
  await expect(page.locator('.quota-card')).toBeVisible();
  await page.getByRole('button', { name: /^设置/ }).click();
  await page.getByRole('button', { name: /兑换礼包码/ }).click();
}

test('重置密码短信明确传入 reset purpose', async ({ page }) => {
  let body;
  await page.route('**/api/send-sms-code', r => {
    body = r.request().postDataJSON();
    return r.fulfill({ json: { ok: true } });
  });
  await page.goto('/forgot-password/');
  await page.locator('input[type=tel]').fill('13800138000');
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByRole('button', { name: /后重发/ })).toBeVisible();
  expect(body).toEqual({ phone: '13800138000', purpose: 'reset' });
});

for (const width of [320, 390, 1280]) {
  test(`礼包弹窗与输入框在 ${width}px 内，成功后刷新额度`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let body;
    await page.route('**/api/user/redeem-gift-code', r => {
      body = r.request().postDataJSON();
      expect(r.request().headers().authorization).toBe('Bearer fixture-token');
      return r.fulfill({ json: { ok: true, rewardType: 'points', rewardValue: 100 } });
    });
    await openGift(page);
    let refreshed = 0;
    await page.route('**/api/user/points', r => {
      refreshed++;
      return r.fulfill({ json: { ...quota, permanentPoints: 112 } });
    });
    const bounds = await page.locator('#gift-code-input').evaluate(el => {
      const r = el.getBoundingClientRect();
      return { x: r.x, right: r.right, width: innerWidth };
    });
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(bounds.width);
    await page.locator('#gift-code-input').fill('fixture-code');
    await page.getByRole('button', { name: '立即兑换' }).click();
    await expect(page.locator('.gift-code-message')).toHaveText('兑换成功，永久积分 +100');
    expect(body).toEqual({ code: 'FIXTURE-CODE' });
    await expect.poll(() => refreshed).toBeGreaterThan(0);
    await expect(page.locator('#gift-code-input')).toHaveValue('');
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '← 返回', exact: true }).click();
    await expect(page.locator('.permanent-card')).toContainText('112');
  });
}

for (const [code, error, expected] of [
  ['GIFT_CODE_NOT_NEEDED', '无需兑换此礼包码', '无需兑换此礼包码'],
  ['REQUEST_BUSY', '已有AI请求正在生成，请稍后重试', '兑换服务正在处理其他操作，请稍后重试'],
  ['GIFT_CODE_USED', '礼包码已被使用', '礼包码已被使用'],
]) {
  test(`礼包错误 ${code} 保留输入并恢复按钮`, async ({ page }) => {
    await page.route('**/api/user/redeem-gift-code', r => r.fulfill({ status: 409, json: { code, error } }));
    await openGift(page);
    await page.locator('#gift-code-input').fill('fixture-code');
    await page.getByRole('button', { name: '立即兑换' }).click();
    await expect(page.locator('.gift-code-message')).toHaveText(expected);
    await expect(page.locator('#gift-code-input')).toHaveValue('FIXTURE-CODE');
    await expect(page.getByRole('button', { name: '立即兑换' })).toBeEnabled();
  });
}
