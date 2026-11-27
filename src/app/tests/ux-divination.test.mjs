// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
vi.mock('../shared/auth.js', () => ({ AUTH: { getToken: () => 'mock-token', isLoggedIn: () => true }, handleApiUnauthorized: () => false, openAuthModal: vi.fn() }));
vi.mock('../shared/mhysRender.js', () => ({ TRIGRAMS: {}, renderResult: () => '<div>mock卦象</div>', renderAnalysis: vi.fn(), setCurrentAiPayload: vi.fn(), setCurrentRecordId: vi.fn(), setCurrentResultMeta: vi.fn(), setSavedAnalysis: vi.fn() }));
vi.mock('../shared/liuyaoRender.js', () => ({ renderLiuyaoResult: () => '<div>mock六爻</div>' }));
vi.mock('../shared/baziAiPanel.js', () => ({ BaziAI: {} }));
import { aiRequestFailureMessage, showAIRequestFailure } from '../shared/aiPanel.js';
import { state, parseReportNumbers, renderMethodParams, buildQiguaRequest } from '../mhys/logic.js';
import { showResultState } from '../mhys/resultState.js';
import { load as loadMhys } from '../mhys/result.logic.js';
import { load as loadLiuyao } from '../liuyao/result.logic.js';
import { sendConsultation } from '../bazi-consult/api.js';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { RecordsHistoryPage } from '../shared/RecordsHistoryPage.jsx';
import { createDivinationRecords } from '../shared/divinationRecords.js';

beforeEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '<div id="methodParams"></div><input id="topicInput"><div id="contentArea"></div>';
  state.selectedTime = { year: 2026, month: 11, day: 27, hour: 12, minute: 0, calendar: 'gregorian' };
  window.history.replaceState(null, '', '/?id=mock-record');
});

describe('起卦输入规则与容器', () => {
  it('窄屏输入可收缩且复选框不继承文本框内边距', () => {
    const css = readFileSync('mhys/style.css', 'utf8');
    expect(css).toMatch(/#methodParams \.num-input-row > input\s*\{[^}]*min-width:\s*0;[^}]*width:\s*0;/);
    expect(css).toMatch(/#methodParams \.cb-inline input\[type="checkbox"\]\s*\{[^}]*flex:\s*0 0 15px;[^}]*padding:\s*0;/);
  });
  it('三个非负整数与386保留原解析，错误不通过', () => {
    expect(parseReportNumbers('10 20 30')).toEqual({ ok: true, nums: [10, 20, 30] });
    expect(parseReportNumbers('386')).toEqual({ ok: true, nums: [3, 8, 6] });
    expect(parseReportNumbers('0 0 0').ok).toBe(true);
    for (const input of ['1 2', '-1 2 3', '1.5 2 3', '1 2 3 4']) expect(parseReportNumbers(input).ok).toBe(false);
  });
  it('报数限制常驻、算法默认收起', () => {
    state.currentMethod = 'number'; renderMethodParams();
    expect(document.querySelector('#reportNumberHint').closest('details')).toBeNull();
    expect(document.querySelector('#reportNumberHint').textContent).toContain('386');
    expect(document.querySelector('details').open).toBe(false);
    expect(document.querySelector('summary').textContent).toBe('起卦规则');
    document.querySelector('#numberInput').value = '10 20 30';
    expect(buildQiguaRequest().body).toMatchObject({ num1: 10, num2: 20, num3: 30, addShichen: true });
  });
  it('文字至少2字要求常驻且提交前检查', () => {
    state.currentMethod = 'character'; renderMethodParams();
    expect(document.querySelector('#characterHint').closest('details')).toBeNull();
    document.querySelector('#charInput').value = '日';
    expect(buildQiguaRequest()).toEqual({ ok: false, msg: '请输入至少 2 个字，或选择数字起卦。' });
    document.querySelector('#charInput').value = '春风';
    expect(buildQiguaRequest().body.text).toBe('春风');
  });
});

describe('AI状态只表达已知事实', () => {
  it.each([
    [{ status: 429, responseText: '{"error":"积分已用完，北京时间周一零点刷新"}' }, '积分不足，请到账户查看可用积分。'],
    [{ status: 429, responseText: '{"code":"quota_exceeded"}' }, '积分不足，请到账户查看可用积分。'],
    [{ status: 429, responseText: '{"error":"rate_limited","cooldown":8}' }, '请求过于频繁，请在 8 秒后重试。'],
    [{ status: 429, responseText: '{}' }, '本次解读未完成。请先到记录中确认保存结果和积分消耗。'],
    [{ status: 500, responseText: '<h1>internal error</h1>' }, '本次解读未完成。请先到记录中确认保存结果和积分消耗。'],
  ])('分类 %j', (xhr, expected) => { expect(aiRequestFailureMessage(xhr)).toBe(expected); });
  it('错误保留已收到的正文，不声称未保存或未扣分', () => {
    const area = document.querySelector('#contentArea'); area.innerHTML = '<p>已经接收的解读</p>';
    showAIRequestFailure({ status: 0 }, area, true);
    expect(area.textContent).toContain('已经接收的解读');
    expect(area.textContent).not.toMatch(/未保存|未扣|检索/);
    expect(area.querySelector('button').textContent).toBe('重新生成');
  });
});

describe('结果恢复与权限分支（全部mock）', () => {
  it('重载控件实际调用retry', () => {
    const retry = vi.fn(); showResultState(document.querySelector('#contentArea'), 'mhys', { retry });
    document.querySelector('button').click(); expect(retry).toHaveBeenCalledOnce();
    expect(document.querySelector('a').getAttribute('href')).toBe('/mhys/history.html');
  });
  for (const [kind, load] of [['mhys', loadMhys], ['liuyao', loadLiuyao]]) {
    it.each([[404, '不存在或已删除'], [401, '登录后'], [403, '查看权限'], [503, '加载失败']])(`${kind}按HTTP状态恢复 %i`, async (status, text) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status }));
      await load(); expect(document.querySelector('#contentArea').textContent).toContain(text);
      expect(!!document.querySelector('button')).toBe(status === 503);
      expect(document.querySelector('a[href$="history.html"]')).not.toBeNull();
    });
    it(`${kind}网络错误可真实重试且不调用AI`, async () => {
      const fetchMock = vi.fn().mockRejectedValue(new Error('offline')); vi.stubGlobal('fetch', fetchMock);
      await load(); document.querySelector('button').click(); await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(fetchMock.mock.calls.every(([url]) => !url.includes('/chat/'))).toBe(true);
    });
  }
});

describe('咨询流协议错误转换', () => {
  it('正常delta和done事件仍原样返回', async () => {
    const encoded = new TextEncoder().encode('event: delta\ndata: {"text":"回答"}\n\nevent: done\ndata: {"status":"completed"}\n\n');
    const reader = { read: vi.fn().mockResolvedValueOnce({ value: encoded, done: false }).mockResolvedValue({ done: true }), releaseLock: vi.fn() };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, body: { getReader: () => reader } }));
    const items = []; for await (const item of sendConsultation({ message: 'mock' })) items.push(item);
    expect(items.map(item => item.event)).toEqual(['delta', 'done']);
  });
  it.each(['event: delta\ndata: not-json\n\n', 'event: delta\ndata: {"text":"部分回答"}\n\n', 'data: {"text":"缺少结尾"}'])('异常流给出可理解提示', async body => {
    const encoded = new TextEncoder().encode(body);
    const reader = { read: vi.fn().mockResolvedValueOnce({ value: encoded, done: false }).mockResolvedValue({ done: true }), releaseLock: vi.fn() };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, body: { getReader: () => reader } }));
    const consume = async () => { for await (const item of sendConsultation({ message: 'mock' })) { void item; } };
    await expect(consume()).rejects.toThrow('回答加载失败。请先到咨询记录确认保存结果和积分消耗。');
    expect(reader.releaseLock).toHaveBeenCalled();
  });
});

it.each([200, 401, 500, 0])('聊天清空mock请求保留失败内容，成功才清空 %i', async status => {
  const source = readFileSync('ai-chat/main.jsx', 'utf8');
  const clear = source.slice(source.indexOf('async function clearHistory'), source.indexOf('// ===== 工具函数'));
  document.body.innerHTML = '<button id="clearBtn"></button><button id="sendBtn"></button><button id="stopBtn"></button><div id="msgsArea"><div id="emptyState"></div><div class="msg">原有内容</div></div>';
  const fetchMock = vi.fn().mockImplementation(() => status ? Promise.resolve({ ok: status === 200, status }) : Promise.reject(new Error('offline')));
  const error = vi.fn(); const confirm = vi.fn(() => true);
  const run = new Function('fetch', 'confirm', 'showError', `let allMessages = [{content:'原有内容'}], isSending = false, currentXHR = null, streamFirstRender, streamRenderTimer, streamDivCache; const getToken=()=> 'mock'; const scrollToBottom=()=>{}; ${clear}; return clearHistory();`);
  await run(fetchMock, confirm, error);
  expect(document.querySelector('.msg')?.textContent).toBe(status === 200 ? undefined : '原有内容');
  expect(document.querySelector('#clearBtn').disabled).toBe(false);
  expect(error.mock.calls.length).toBe(status === 200 ? 0 : 1);
  expect(fetchMock).toHaveBeenCalledWith('/api/chat/history', expect.objectContaining({ method: 'DELETE' }));
});

it('聊天删除范围与服务端一致且只在成功后清空', () => {
  const source = readFileSync('ai-chat/main.jsx', 'utf8');
  const clear = source.slice(source.indexOf('async function clearHistory'), source.indexOf('// ===== 工具函数'));
  expect(clear).toContain('当前账号的全部 AI 对话记录');
  expect(clear.indexOf('await fetch')).toBeLessThan(clear.indexOf('allMessages = []'));
  expect(clear).toContain('if (!response.ok)');
  expect(clear).toContain('清空结果未确认');
  expect(source).toContain('添加卦例');
  expect(source).not.toContain('正在检索');
});


describe('当前历史页共享组件', () => {
  async function mountHistory(props) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '<div id="root"></div>';
    const root = createRoot(document.getElementById('root'));
    await act(async () => root.render(React.createElement(RecordsHistoryPage, {
      title: '排盘记录', backHref: '/mhys/', searchPlaceholder: '搜索已加载记录…', loginDescription: '', ...props,
    })));
    return root;
  }
  it('加载失败保持错误态并可重试，不伪装空记录', async () => {
    const loadRecords = vi.fn().mockRejectedValue(new Error('offline'));
    const root = await mountHistory({ loadRecords });
    expect(document.querySelector('[role="alert"]').textContent).toContain('加载失败');
    expect(document.body.textContent).not.toContain('暂无排盘记录');
    await act(async () => document.querySelector('.retry-btn').click());
    expect(loadRecords).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
  });
  it('搜索范围可访问名称和输入提示一致', async () => {
    const root = await mountHistory({ loadRecords: async () => [] });
    expect(document.querySelector('input[type="search"]').getAttribute('aria-label')).toBe('搜索已加载记录');
    expect(document.querySelector('input[type="search"]').placeholder).toBe('搜索已加载记录…');
    expect(document.body.textContent).toContain('暂无排盘记录');
    await act(async () => root.unmount());
  });
  it('危险删除确认说明不可恢复，失败记录留在列表', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const deleteRecord = vi.fn().mockRejectedValue(new Error('offline'));
    const root = await mountHistory({ loadRecords: async () => [{ id: 'one', title: '保留卦例', href: '/mhys/result.html?id=one' }], deleteRecord });
    await act(async () => document.getElementById('manageBtn').click());
    await act(async () => document.querySelector('.rc-checkbox').click());
    await act(async () => document.getElementById('deleteSelectedBtn').click());
    expect(confirm.mock.calls[0][0]).toContain('删除后无法恢复');
    expect(deleteRecord).toHaveBeenCalledWith('one');
    expect(document.querySelector('.rc-topic').textContent).toBe('保留卦例');
    expect(document.querySelector('[role="alert"]').textContent).toContain('失败记录已保留');
    await act(async () => root.unmount());
  });
  it.each(['mhys', 'liuyao'])('%s adapter保持API范围并统一文字起卦术语', async kind => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => [{ id: 'one', method: 'character', topic: '卦例' }] }));
    const rows = await createDivinationRecords(kind).loadRecords();
    expect(rows[0].meta).toBe('文字起卦');
    expect(fetch).toHaveBeenCalledWith('/api/' + kind + '-records', expect.any(Object));
    const source = readFileSync(kind + '/history.jsx', 'utf8');
    expect(source).toContain('searchPlaceholder="搜索已加载记录…"');
    expect(source).toContain('loginDescription=""');
  });
  it('铜钱首次操作指引简短且保留开始停止和6次要求', () => {
    const source = readFileSync('liuyao/logic.js', 'utf8');
    expect(source).toContain('点铜钱开始，再点一次停止，得到一爻；共摇 6 次。');
    expect(source).not.toContain('请集中精力默想所占之事');
    for (const kind of ['liuyao', 'mhys']) {
      const shell = readFileSync(kind + '/main.jsx', 'utf8');
      expect(shell).not.toMatch(/<details[^>]*open/);
    }
  });
});
