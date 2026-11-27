import { getToken } from '../lib/auth.js';

// ChartsStore.get 将非 2xx 转成 null；详情页需要保留状态以区分登录、缺失和临时故障。
export async function readChart(id, { admin = false } = {}) {
  const token = admin ? localStorage.getItem('sqw_admin_token') : getToken();
  const url = (admin ? '/api/admin/chart-detail/' : '/api/charts/') + encodeURIComponent(id);
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (!response.ok) throw Object.assign(new Error('Chart request failed'), { status: response.status });
  const chart = await response.json();
  if (!chart || typeof chart !== 'object' || Array.isArray(chart) || !chart.birth) {
    throw new Error('Invalid chart response');
  }
  return chart;
}
