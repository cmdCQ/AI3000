'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../auth-server.js'), 'utf8');
const start = source.indexOf('  // GET /api/admin/settings');
const end = source.indexOf('  // GET /api/admin/audit-log', start);
const code = '(async () => {' + source.slice(start, end) + '})()';
async function route(method, payload, failure, body = { tokensPerPoint: 10000 }) {
  let result, ready = 0;
  await vm.runInNewContext(code, {
    req: { method }, pathname: '/api/admin/settings', res: {}, body,
    checkAuth: () => payload, console: { error() {} },
    json: (_, data, status = 200) => { result = { data, status }; },
    pointsBillingModule: require('./points-billing'),
    pointsReady: async () => { ready++; if (failure) throw failure; },
    pointsBilling: new Proxy({}, { get() { throw new Error('settings write attempted'); } }),
  });
  return { ...result, ready };
}
test('settings GET returns fixed rule after readiness guard, no mutable setting', async () => {
  const r = await route('GET', { role: 'admin' });
  assert.equal(r.status, 200); assert.equal(r.ready, 1);
  assert.equal(r.data.tokensPerPoint, 5000); assert.equal(r.data.cacheHitWeight, 0.1); assert.equal(r.data.billingRateEditable, false);
  assert.equal((await route('GET', { role: 'admin' }, new Error('guard failed'))).status, 503);
});
test('settings read/write preserve admin boundary', async () => {
  for (const method of ['GET', 'POST']) for (const payload of [null, { role: 'user' }]) {
    const r = await route(method, payload); assert.equal(r.status, 401); assert.equal(r.ready, 0);
  }
});
test('old settings POST always returns read-only error without DB or readiness calls', async () => {
  for (const body of [{ tokensPerPoint: 5000 }, { tokensPerPoint: 10000 }, {}, null]) {
    const r = await route('POST', { role: 'admin' }, null, body);
    assert.equal(r.status, 405); assert.equal(r.data.code, 'BILLING_RATE_FIXED'); assert.equal(r.ready, 0);
  }
});
