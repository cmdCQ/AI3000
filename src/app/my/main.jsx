import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../shared/authModalStyles.js';
import { openAuthModal } from '../shared/auth.js';
import { getUsername } from '../lib/auth.js';
import { loadPointsUsage, logout } from './my.logic.js';
import AccountCancellation from './AccountCancellation.jsx';
import GiftCodeModal from './GiftCodeModal.jsx';
import './style.css';

const formatPoints = value => value.toLocaleString('zh-CN', { maximumFractionDigits: 4 });
const tierNames = ['普通用户', '普通会员', 'SVIP'];

function LoginPrompt({ expired = false }) {
  return <div className="mc-empty">
    <div className="empty-icon" aria-hidden="true">🔒</div>
    <h1 className="empty-title">{expired ? '登录已过期' : '登录后查看账户'}</h1>
    <button className="empty-btn" onClick={() => openAuthModal('login')}>{expired ? '重新登录' : '去登录'}</button>
  </div>;
}

function QuotaCard({ data }) {
  const unlimited = data.pointsLimit === null;
  return <>
    <section className="account-card quota-card">
      <h2>本周额度</h2>
      <div className="quota-balance"><strong>{unlimited ? '不限量' : formatPoints(data.pointsRemaining)}</strong>{!unlimited && <span>积分可用</span>}</div>
      <dl className="quota-details">
        <div><dt>本周已用</dt><dd>{formatPoints(data.pointsUsed)} 积分</dd></div>
        <div><dt>每周额度</dt><dd>{unlimited ? '不限量' : formatPoints(data.pointsLimit) + ' 积分'}</dd></div>
      </dl>
      {!unlimited && <p className="quota-note">北京时间每周一 0 点刷新额度</p>}
    </section>
    <section className="account-card permanent-card">
      <h2>永久积分</h2>
      <div className="quota-balance"><strong>{formatPoints(data.permanentPoints)}</strong><span>积分可用</span></div>
    </section>
    <section className="account-card points-help">
      <details>
        <summary>如何获取永久积分</summary>
        <p>永久积分不随每周额度刷新。获取方式请添加微信 <strong>cqsomt</strong> 联系我们；已有礼包码可在设置中兑换。</p>
      </details>
      <details>
        <summary>如何升级用户</summary>
        <p>了解会员等级和升级方式，请添加微信 <strong>cqsomt</strong> 联系我们。</p>
      </details>
    </section>
  </>;
}

export function MyPage() {
  const [username] = useState(getUsername);
  const [phase, setPhase] = useState(username ? 'loading' : 'guest');
  const [data, setData] = useState(null);
  const [revision, setRevision] = useState(0);
  const [settings, setSettings] = useState(false);
  const [cancellation, setCancellation] = useState(false);
  const [giftCode, setGiftCode] = useState(false);
  useEffect(() => {
    if (!username) return;
    const controller = new AbortController();
    setPhase('loading');
    loadPointsUsage(controller.signal).then(value => {
      if (!controller.signal.aborted) { setData(value); setPhase('ready'); }
    }).catch(error => {
      if (!controller.signal.aborted) setPhase(error.status === 401 ? 'expired' : 'error');
    });
    return () => controller.abort();
  }, [username, revision]);
  const authorized = !['guest', 'expired'].includes(phase);
  return <>
    <main className="mc-page account-page">
      {authorized && <header className="account-header">
        {settings && <button className="account-back" onClick={() => setSettings(false)}>← 返回</button>}
        <h1>{settings ? '设置' : '我的'}</h1>
      </header>}
      <div id="myContent" aria-busy={phase === 'loading'}>
        {!authorized ? <LoginPrompt expired={phase === 'expired'} /> : settings ?
          <section className="account-card account-menu" aria-label="账号设置">
            <button className="account-row" onClick={() => setGiftCode(true)}>兑换礼包码<span>›</span></button>
            <a className="account-row" href="/legal/">查看法律文档<span>›</span></a>
            <button className="account-row" onClick={logout}>退出账号<span>›</span></button>
            <button className="account-row" onClick={() => setCancellation(true)}>注销账号<span>›</span></button>
          </section> : <>
            <section className="account-card account-profile">
              <span className="account-avatar">👤</span>
              <div><p className="account-name">{username}</p><p className="account-tier">{data && phase === 'ready' ? tierNames[data.tier] : '我的账户'}</p></div>
            </section>
            {phase === 'loading' && <div className="account-status">正在加载积分额度…</div>}
            {phase === 'error' && <section className="account-card account-error"><p>积分额度加载失败</p><button onClick={() => setRevision(value => value + 1)}>重试</button></section>}
            {phase === 'ready' && <QuotaCard data={data} />}
            <section className="account-card account-menu"><button className="account-row" onClick={() => setSettings(true)}>设置<span>›</span></button></section>
          </>}
      </div>
    </main>
    <GiftCodeModal open={giftCode} onClose={() => setGiftCode(false)} onRedeemed={() => setRevision(value => value + 1)} />
    {authorized && cancellation && <AccountCancellation username={username} onClose={() => setCancellation(false)} />}
    <nav className="mc-bottom-nav">
      <a className="mc-nav-item" href="/">命理与术数</a>
      <a className="mc-nav-item" href="/my-charts/">我的命盘</a>
      <a className="mc-nav-item active" href="/my/" aria-current="page">我的</a>
    </nav>
  </>;
}

createRoot(document.getElementById('root')).render(<MyPage />);
