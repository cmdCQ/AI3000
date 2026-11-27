import { escHtml } from '../shared/uiCommon.js';

// 只有 404 才断言记录缺失；恢复按钮重跑实际加载函数，不触发 AI。
export function showResultState(area, kind, { status = 0, incomplete = false, retry } = {}) {
  const missing = status === 404;
  const login = status === 401;
  const forbidden = status === 403;
  const message = incomplete ? '这条记录的卦象数据不完整。' : missing ? '卦例不存在或已删除。'
    : login ? '登录后查看这条卦例。' : forbidden ? '当前账号没有这条卦例的查看权限。' : '卦例加载失败。';
  area.innerHTML = '<div class="load-state"><p role="alert">' + escHtml(message) + '</p></div>';
  const box = area.firstElementChild;
  if (!missing && !forbidden && !incomplete && !login && retry) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '重新加载';
    button.addEventListener('click', () => { button.disabled = true; retry(); });
    box.appendChild(button);
  }
  if (login) {
    const link = document.createElement('a');
    link.href = '/login/?redirect=' + encodeURIComponent(window.location.pathname + window.location.search);
    link.textContent = '登录';
    box.appendChild(link);
  }
  const back = document.createElement('a');
  back.href = '/' + kind + '/history.html';
  back.textContent = '返回记录';
  box.appendChild(back);
}
