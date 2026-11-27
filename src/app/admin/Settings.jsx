import React, {useEffect,useState} from 'react';
import {Alert,App,Button,Card,Form,Input,Typography} from 'antd';
import {api} from './api.js';

export default function Settings(){
  const [form]=Form.useForm();const {message}=App.useApp();
  const [loading,setLoading]=useState(false),[error,setError]=useState('');
  const [billing,setBilling]=useState(null),[billingError,setBillingError]=useState('');
  async function loadBilling(){
    setBilling(null);setBillingError('');
    try{setBilling(await api.settings())}catch(e){setBillingError(e.message)}
  }
  useEffect(()=>{let alive=true;api.settings().then(d=>{if(alive)setBilling(d)}).catch(e=>{if(alive)setBillingError(e.message)});return()=>{alive=false}},[]);
  async function save(v){setLoading(true);setError('');try{await api.password({currentPassword:v.currentPassword,newPassword:v.newPassword});message.success('密码已更新');form.resetFields()}catch(e){setError(e.message)}finally{setLoading(false)}}
  return <><Typography.Title level={3}>系统设置</Typography.Title>
    <Card title="积分换算" style={{marginBottom:16}}>
      {billing&&<><Typography.Paragraph>{billing.tokensPerPoint} token = 1 积分（固定）</Typography.Paragraph><Typography.Text type="secondary">缓存输入按 {billing.cacheHitWeight} 倍计费，其他输入和输出按 1 倍计费。</Typography.Text></>}
      {billingError&&<Alert type="error" title={billingError} action={<Button onClick={loadBilling}>重试</Button>}/>}
      {!billing&&!billingError&&<Typography.Text type="secondary">读取计费规则中…</Typography.Text>}
    </Card>
    <Card title="修改管理员密码"><Form form={form} layout="vertical" onFinish={save} style={{maxWidth:480}}>
      <Form.Item name="currentPassword" label="当前密码" rules={[{required:true}]}><Input.Password autoComplete="current-password"/></Form.Item>
      <Form.Item name="newPassword" label="新密码" rules={[{required:true,min:8,message:'新密码至少 8 位'}]}><Input.Password autoComplete="new-password"/></Form.Item>
      <Form.Item name="confirmation" label="确认新密码" dependencies={['newPassword']} rules={[{required:true},{validator:(_,v)=>!v||v===form.getFieldValue('newPassword')?Promise.resolve():Promise.reject(new Error('两次输入不一致'))}]}><Input.Password autoComplete="new-password"/></Form.Item>
      {error&&<Alert type="error" title={error}/>}<Button type="primary" htmlType="submit" loading={loading}>修改密码</Button>
    </Form></Card></>;
}
