// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { URL as NodeURL } from 'node:url';
vi.mock('../shared/authModalStyles.js', () => ({}));
vi.mock('../lib/auth.js', () => ({ isLoggedIn: () => false, getToken: () => 'mock-token' }));
vi.mock('../shared/baziRender.js', () => ({ BaziRender: { render: vi.fn() } }));
import { readChart } from '../my-charts/readChart.js';
import { detailMetaOf, renderDetailFallbackHTML } from '../lib/myChartsView.js';

const chart = { id: 'c1', name: '测试命盘', gender: 'male', birth: { year: 1990, month: 5, day: 17, hour: 14, minute: 30 }, bazi: '庚午 辛巳 壬午 丁未', longitude: 116.4, trueSolarTime: true };
let page;
beforeAll(async () => {
  document.body.innerHTML = '<div id="root"></div>';
  page = await import('../my-charts/main.jsx');
});
beforeEach(() => {
  vi.restoreAllMocks();
  document.getElementById('mc-content').innerHTML = '';
  vi.stubGlobal('fetch', vi.fn());
});

function response(status, data) { return { ok: status >= 200 && status < 300, status, json: async () => data }; }

describe('详情读取保留HTTP状态（全部mock）', () => {
  it.each([401, 403, 404, 500, 503])('用户和管理员保留 %i', async (status) => {
    fetch.mockResolvedValue(response(status));
    for (const admin of [false, true]) {
      await expect(readChart('c1', { admin })).rejects.toMatchObject({ status });
    }
  });
  it('正常读取、编码ID和管理员令牌', async () => {
    localStorage.setItem('sqw_admin_token', 'mock-admin');
    fetch.mockResolvedValue(response(200, chart));
    expect(await readChart('c/1', { admin: true })).toEqual(chart);
    expect(fetch).toHaveBeenCalledWith('/api/admin/chart-detail/c%2F1', { headers: { Authorization: 'Bearer mock-admin' } });
  });
  it('网络和坏响应不是不存在', async () => {
    fetch.mockRejectedValueOnce(new TypeError('offline'));
    await expect(readChart('c1')).rejects.toThrow('offline');
    fetch.mockResolvedValue(response(200, null));
    await expect(readChart('c1')).rejects.toThrow('Invalid chart response');
  });
});

describe('详情与列表恢复控件', () => {
  it.each([[404, '命盘不存在或已删除'], [401, '登录已过期'], [403, '没有查看权限'], [503, '命盘加载失败']])('%i不误报删除', async (status, text) => {
    fetch.mockResolvedValue(response(status));
    await page.loadDetail('c1');
    expect(document.getElementById('mc-content').textContent).toContain(text);
    expect(!!document.getElementById('mc-retry')).toBe(status === 503);
    if (status === 401) expect(document.querySelector('#mc-content a').getAttribute('onclick')).toContain('login');
    else expect(document.querySelector('#mc-content a').getAttribute('href')).toBe('/my-charts/');
  });
  it('详情网络失败，重新加载实际重新请求并恢复骨架', async () => {
    fetch.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(response(200, chart)).mockReturnValue(new Promise(() => {}));
    await page.loadDetail('c1');
    expect(document.getElementById('mc-content').textContent).not.toContain('已删除');
    document.getElementById('mc-retry').click();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(document.getElementById('baziChart').textContent).toContain('正在排盘');
  });
  it('列表5xx重试真实请求并恢复列表，导航保持', async () => {
    fetch.mockResolvedValueOnce(response(503)).mockResolvedValueOnce(response(200, [chart]));
    await page.loadList();
    document.getElementById('mc-retry').click();
    await vi.waitFor(() => expect(document.getElementById('mc-content').textContent).toContain('测试命盘'));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.mc-bottom-nav').textContent).toContain('命理与术数');
  });
  it('列表401只有重新登录；空态保留新建而不重复解释', async () => {
    fetch.mockResolvedValueOnce(response(401));
    await page.loadList();
    expect(document.getElementById('mc-content').textContent).toContain('重新登录');
    expect(document.getElementById('mc-retry')).toBeNull();
    fetch.mockResolvedValueOnce(response(200, []));
    await page.loadList();
    expect(document.getElementById('mc-content').textContent).toContain('还没有命盘');
    expect(document.getElementById('mc-content').textContent).not.toContain('开始记录');
    expect(document.querySelector('#mc-content a').getAttribute('href')).toBe('/charts/?action=create');
  });
  it('重新排盘实际重发计算请求，不展示内部异常', async () => {
    fetch.mockResolvedValueOnce(response(200, chart)).mockRejectedValueOnce(new Error('INTERNAL_SECRET')).mockReturnValue(new Promise(() => {}));
    await page.loadDetail('c1');
    await vi.waitFor(() => expect(document.querySelector('.detail-retry')).not.toBeNull());
    expect(document.getElementById('mc-content').textContent).toContain('可能不准确');
    expect(document.getElementById('mc-content').textContent).not.toContain('INTERNAL_SECRET');
    document.querySelector('.detail-retry').click();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[2][0]).toBe('/api/bazi/paipan');
  });
});

describe('可信度和文案范围', () => {
  it('旧四柱保留可靠性警告，去实现术语与Markdown', () => {
    const html = renderDetailFallbackHTML(chart, detailMetaOf(chart).meta, new Error('INTERNAL'));
    expect(html).toContain(chart.bazi);
    expect(html).toContain('节气交界日的月柱');
    expect(html).not.toMatch(/存库|快照|\*\*|INTERNAL|⚠/);
    const host = document.createElement('div');
    host.innerHTML = renderDetailFallbackHTML({ ...chart, name: '<script>bad</script>' }, detailMetaOf(chart).meta);
    expect(host.querySelector('script')).toBeNull();
    expect(host.textContent).toContain('<script>bad</script>');
    expect(host.querySelector('button[type="button"]').textContent).toBe('重新排盘');
    expect(renderDetailFallbackHTML({ ...chart, bazi: '' }, detailMetaOf(chart).meta)).not.toContain('此前保存');
  });
  it('真太阳时说明符合当前调用链，不改变领域参数', () => {
    const shell = readFileSync(new NodeURL('../charts/main.jsx', import.meta.url), 'utf8');
    expect(shell).toContain('仅用于时间展示；当前四柱仍按填写的出生时间计算');
    expect(shell).toContain('按出生地经度和日期时差校正北京时间');
    expect(shell).toContain('placeholder="搜索城市或区县"');
    expect(detailMetaOf(chart).birthReq).toEqual({ y: 1990, mo: 5, d: 17, h: 14, mi: 30, gender: 'male' });
    const logic = readFileSync(new NodeURL('../charts/logic.js', import.meta.url), 'utf8');
    expect(logic).not.toContain('(｡•́︿•̀｡)');
    expect(logic).toContain("alert('请选择出生地')");
  });
  it('选择页删重复说明，保留新建、咨询和记录导航', () => {
    const source = readFileSync(new NodeURL('../select-chart/main.jsx', import.meta.url), 'utf8');
    expect(source).not.toContain('查看、继续或管理已有咨询');
    expect(source).not.toContain('emptyDescription');
    for (const text of ['新建命盘', '发起咨询', '咨询记录', '/bazi-consult/?view=history']) expect(source).toContain(text);
  });
});
