import React, { useEffect, useState } from 'react';
import { redeemGiftCode } from './my.logic.js';

export default function GiftCodeModal({ open, onClose, onRedeemed }) {
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) { setCode(''); setMessage(''); setBusy(false); }
  }, [open]);

  async function submit(event) {
    event.preventDefault();
    setMessage('');
    if (!code.trim()) { setMessage('请输入礼包码'); return; }
    setBusy(true);
    try {
      const reward = await redeemGiftCode(code.trim());
      setMessage(reward.rewardType === 'svip' ? '兑换成功，已升级为 SVIP' :
        reward.rewardType === 'member' ? '兑换成功，已升级为普通会员' :
          `兑换成功，永久积分 +${reward.rewardValue}`);
      setCode('');
      onRedeemed();
    } catch (error) {
      setMessage(error.code === 'GIFT_CODE_NOT_NEEDED' ? '无需兑换此礼包码' :
        error.code === 'REQUEST_BUSY' || error.message.includes('已有AI请求') ?
          '兑换服务正在处理其他操作，请稍后重试' : error.message);
    } finally { setBusy(false); }
  }

  if (!open) return null;
  return <div className={'gift-code-overlay' + (open ? ' open' : '')} role="presentation"
    onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="gift-code-modal" role="dialog" aria-modal="true" aria-labelledby="gift-code-title">
      <div className="gift-code-modal-header">
        <span className="gift-code-modal-title" id="gift-code-title">兑换礼包码</span>
        <button type="button" className="gift-code-modal-close" onClick={onClose} disabled={busy} aria-label="关闭">✕</button>
      </div>
      <div className="gift-code-modal-body">
        <p>输入一次性礼包码，兑换会员等级或永久积分。</p>
        <form onSubmit={submit}>
          <label htmlFor="gift-code-input">礼包码</label>
          <input id="gift-code-input" value={code} onChange={event => setCode(event.target.value.toUpperCase())}
            placeholder="请输入礼包码" autoComplete="off" maxLength={64} />
          <div className="gift-code-actions">
            <button type="button" onClick={onClose} disabled={busy}>取消</button>
            <button type="submit" className="gift-code-submit" disabled={busy}>{busy ? '兑换中…' : '立即兑换'}</button>
          </div>
        </form>
        {message && <div className="gift-code-message" role="status">{message}</div>}
      </div>
    </section>
  </div>;
}
