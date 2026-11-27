// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,test,vi} from 'vitest';
const state=vi.hoisted(()=>({settings:vi.fn(),password:vi.fn(),saveSettings:vi.fn(),success:vi.fn(),reset:vi.fn(),submit:null}));
vi.mock('./api.js',()=>({api:{settings:state.settings,password:state.password,saveSettings:state.saveSettings}}));
vi.mock('antd',()=>{
  const box=({children})=>React.createElement('div',null,children);
  const Form=Object.assign(({children,onFinish})=>{state.submit=onFinish;return React.createElement('form',null,children)}, {Item:box,useForm:()=>[{resetFields:state.reset,getFieldValue:()=>''}]});
  return {Alert:({title,action})=>React.createElement('div',null,title,action),App:{useApp:()=>({message:{success:state.success}})},Button:({children,onClick,htmlType})=>React.createElement('button',{onClick,type:htmlType||'button'},children),Card:box,Form,Input:{Password:props=>React.createElement('input',{...props,type:'password'})},Typography:{Title:box,Paragraph:box,Text:box}};
});
import Settings from './Settings.jsx';
let root;
afterEach(async()=>{await act(async()=>root?.unmount());root=null;document.body.innerHTML='';vi.clearAllMocks()});
async function mount(){globalThis.IS_REACT_ACT_ENVIRONMENT=true;const host=document.createElement('div');document.body.append(host);root=createRoot(host);await act(async()=>root.render(React.createElement(Settings)));return host}
test('fixed rate is read-only and password settings retain existing action',async()=>{
  state.settings.mockResolvedValue({tokensPerPoint:5000,cacheHitWeight:0.1,billingRateEditable:false});state.password.mockResolvedValue({});
  const host=await mount();expect(host.textContent).toContain('5000 token = 1 积分（固定）');expect(host.textContent).toContain('0.1 倍');
  expect(host.querySelectorAll('input').length).toBe(3);expect(host.querySelectorAll('input:not([type=password])').length).toBe(0);expect(state.saveSettings).not.toHaveBeenCalled();
  await act(async()=>state.submit({currentPassword:'fixture-old',newPassword:'fixture-new'}));expect(state.password).toHaveBeenCalledWith({currentPassword:'fixture-old',newPassword:'fixture-new'});expect(state.reset).toHaveBeenCalled();
});
test('read error stays visible without inventing a verified billing value; retry reads only',async()=>{
  state.settings.mockRejectedValueOnce(new Error('积分配置待核验')).mockResolvedValueOnce({tokensPerPoint:5000,cacheHitWeight:0.1});
  const host=await mount();expect(host.textContent).toContain('积分配置待核验');expect(host.textContent).not.toContain('5000 token');
  await act(async()=>[...host.querySelectorAll('button')].find(x=>x.textContent==='重试').click());expect(host.textContent).toContain('5000 token');expect(state.saveSettings).not.toHaveBeenCalled();
});
test('password failure remains visible without success feedback',async()=>{
  state.settings.mockResolvedValue({tokensPerPoint:5000,cacheHitWeight:0.1});state.password.mockRejectedValue(new Error('当前密码错误'));
  const host=await mount();await act(async()=>state.submit({currentPassword:'fixture',newPassword:'fixture-new'}));expect(host.textContent).toContain('当前密码错误');expect(state.success).not.toHaveBeenCalled();
});
