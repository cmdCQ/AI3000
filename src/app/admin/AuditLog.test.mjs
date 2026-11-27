// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
const state = vi.hoisted(() => ({ mobile: false, columns: [], list: null, load: vi.fn() }));
vi.mock('./api.js', () => ({ api: { auditLog: state.load } }));
vi.mock('antd', () => {
  const box = ({ children }) => React.createElement('div', null, children);
  const Text = box;
  return {
    Alert: ({ title }) => React.createElement('div', null, title), Button: ({ children, onClick }) => React.createElement('button', { onClick }, children), Card: box,
    Grid: { useBreakpoint: () => ({ sm: !state.mobile }) },
    Input: { Search: () => null }, Space: box, Tag: box,
    Typography: { Text, Title: box },
    Tabs: ({ items, onChange }) => items.map(item => React.createElement('button', { key: item.key, onClick: () => onChange(item.key) }, item.label)),
    Table: props => { state.columns = props.columns; return React.createElement('div', null, ...props.dataSource.flatMap(row => props.columns.map(column => React.createElement('div', { key: column.key }, column.render(null, row))))); },
    List: Object.assign(props => { state.list = props; return React.createElement('div', null, ...props.dataSource.map((row, key) => React.createElement('div', { key }, props.renderItem(row)))); }, { Item: box }),
  };
});
import AuditLog, { signedPoints } from './AuditLog.jsx';
let root;
afterEach(async () => {
  await act(async () => root?.unmount()); root = null;
  document.body.innerHTML = ''; state.load.mockReset(); state.mobile = false; state.list = null;
});

async function mount() {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(React.createElement(AuditLog)));
  const tab = [...host.querySelectorAll('button')].find(node => node.textContent === '礼包码兑换');
  await act(async () => tab.click());
  return host;
}

test.each([false, true])('gift audit tab uses the existing API and shipped reward labels (mobile=%s)', async mobile => {
  state.mobile = mobile;
  state.load.mockResolvedValue({ items: [{ id: 1, username: 'fixture-user', createdAt: '2026-11-01T00:00:00Z', code: 'TEST-CODE', rewardType: 'points', rewardValue: 123, reason: 'fixture-reason', adminUsername: 'fixture-admin' }] });
  const host = await mount();
  expect(state.load).toHaveBeenLastCalledWith('gift', '', 100, 0);
  expect(host.textContent).toContain('TEST-CODE');
  expect(host.textContent).toContain('永久积分 +123');
  expect(host.textContent).toContain('fixture-reason');
  if (!mobile) expect(state.columns.map(column => column.title)).toEqual(['时间', '用户', '礼包码', '奖励', '理由', '操作人']);
  else expect(state.list.locale.emptyText).toBe('暂无礼包码兑换记录');
});

test('gift audit failure retains the visible service error', async () => {
  state.load.mockRejectedValue(new Error('fixture service error'));
  const host = await mount();
  expect(host.textContent).toContain('fixture service error');
});

test.each([[2,'+2'],[-2,'-2'],[0,'0'],[null,'—'],[undefined,'—'],['bad','—']])('points sign is faithful for %s', (input, expected) => {
 expect(signedPoints(input)).toBe(expected);
});
test.each([false,true])('negative expense is not rendered as a grant (mobile=%s)',async mobile=>{
 state.mobile=mobile;state.load.mockResolvedValue({items:[{id:2,username:'fixture',points:-2,tokens:-10000}]});
 const host=await mount();
 await act(async()=>[...host.querySelectorAll('button')].find(node=>node.textContent==='积分变动').click());
 expect(host.textContent).toContain('-2');expect(host.textContent).not.toContain('+-2');
 if(!mobile)expect(state.columns.map(c=>c.title)).toContain('积分变动');
});
