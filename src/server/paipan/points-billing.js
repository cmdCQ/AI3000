'use strict';

const crypto = require('node:crypto');
// 产品固定计费规则；旧库必须先通过只读发布闸门，避免改变现有永久积分余额。
const TOKENS_PER_POINT = 5000;
const TIME_ZONE = 'Asia/Shanghai';
// 命中缓存的提示 token 只按 1/10 计价（DeepSeek 官方定价：命中价是未命中的 1/10）。
// 2026-10-21 用户报「token 用量显示有问题」，实测同一段提示第二次请求 5035 个提示 token
// 里 4864 个命中缓存；旧账把这 4864 个和未命中的按同一个价扣，用户被多扣了 2–5 倍。
// 注意：这里只影响**计费 token**，`points_usage.input_tokens` 仍存上游原值，方便对账。
const CACHE_HIT_WEIGHT = 0.1;
function cacheAdjustedTokens(inputTokens, cachedTokens, outputTokens) {
  const cached = Math.min(Math.max(0, cachedTokens), inputTokens);
  const missed = inputTokens - cached;
  return missed + Math.ceil(cached * CACHE_HIT_WEIGHT) + outputTokens;
}
// Existing dated usage rows are retained; allowances are evaluated over the current week.
//
// 周额度保持普通 10 / 会员 50 / SVIP 不限。
const WEEKLY_POINTS = Object.freeze({ 0: 10, 1: 50, 2: null });
function weeklyTokenLimit(tier) {
  const limit = WEEKLY_POINTS[tier];
  return limit === null || limit === undefined ? null : limit * TOKENS_PER_POINT;
}
// 兼容现有调用方的 token 额度接口。
const WEEKLY_TOKENS = Object.freeze({
  get 0() { return weeklyTokenLimit(0); },
  get 1() { return weeklyTokenLimit(1); },
  get 2() { return null; },
});
const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
function billingDateAt(now = Date.now()) {
  const parts = Object.fromEntries(dayFormatter.formatToParts(new Date(now)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function weekStartAt(now = Date.now()) {
  const date = billingDateAt(now);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, weekday: 'short' }).format(new Date(now));
  const offset = ({ Sun: 6, Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5 })[weekday];
  return billingDateAt(Date.parse(date + 'T00:00:00+08:00') - offset * 86400000);
}
function resetAtForWeek(start) { return new Date(Date.parse(start + 'T00:00:00+08:00') + 7 * 86400000).toISOString(); }
function problem(status, message, code) { return Object.assign(new Error(message), { status, code }); }
function dateValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
      || !Number.isFinite(Date.parse(value + 'T00:00:00+08:00'))
      || billingDateAt(Date.parse(value + 'T00:00:00+08:00')) !== value) {
    throw problem(400, '无效计费日期', 'INVALID_BILLING_DATE');
  }
  return value;
}
function integer(value, label) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || number < 0) throw problem(503, `${label}不是有效整数`, 'INVALID_USAGE');
  return number;
}
function points(tokens) { return Number((tokens / TOKENS_PER_POINT).toFixed(4)); }
function lockName(username) {
  return 'points:' + crypto.createHash('sha256').update(username).digest('hex').slice(0, 55);
}
function userValue(username) {
  if (typeof username !== 'string' || !username || username.length > 64) throw problem(401, '请重新登录', 'INVALID_USER');
  return username;
}
function requestValue(requestId) {
  if (typeof requestId !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(requestId)) {
    throw problem(400, '无效计费请求标识', 'INVALID_REQUEST_ID');
  }
  return requestId;
}
function quotaOf(user, used, date, permanent = 0) {
  const tier = integer(user.tier, '等级');
  if (!Object.hasOwn(WEEKLY_TOKENS, tier)) throw problem(503, '账户等级无效', 'INVALID_TIER');
  const tokensUsed = integer(used, '本周用量');
  const totalTokensUsed = integer(user.token_used, '累计用量');
  const tokensLimit = weeklyTokenLimit(tier);
  const weeklyRemaining = tokensLimit === null ? null : Math.max(0, tokensLimit - tokensUsed);
  const permanentTokens = integer(permanent, '永久积分');
  const availableTokens = weeklyRemaining === null ? null : weeklyRemaining + permanentTokens;
  return { username: user.username, tier, billingDate: date, weekStart: weekStartAt(Date.parse(date + 'T00:00:00+08:00')),
    resetAt: resetAtForWeek(weekStartAt(Date.parse(date + 'T00:00:00+08:00'))),
    pointsUsed: points(tokensUsed), pointsLimit: WEEKLY_POINTS[tier],
    pointsRemaining: weeklyRemaining === null ? null : points(weeklyRemaining),
    weeklyUsed: points(tokensUsed), weeklyLimit: WEEKLY_POINTS[tier],
    weeklyRemaining: weeklyRemaining === null ? null : points(weeklyRemaining), weeklyTokensRemaining: weeklyRemaining,
    permanentTokens, permanentPoints: points(permanentTokens), totalAvailablePoints: availableTokens === null ? null : points(availableTokens),
    tokensUsed, tokensLimit, tokensRemaining: availableTokens, totalTokensUsed };
}

function createPointsBilling(db) {
  async function initSchema() {
    // 在任何 DDL 前验证旧比例与历史快照；未知状态交由发布前人工核验，不自动迁移。
    await assertFixedRateReady();
    for (const column of ['cached_tokens', 'billable_tokens', 'points']) {
      const [rows] = await db.query('SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?', ['points_usage', column]);
      if (Number(rows[0]?.n) !== 1) throw problem(503, '历史积分结构待核验，请联系管理员', 'BILLING_HISTORY_MIGRATION_REQUIRED');
    }
    // No existing business/history tables are changed or cleared here.
    await db.query(`CREATE TABLE IF NOT EXISTS points_daily (
      username varchar(64) NOT NULL, billing_date char(10) NOT NULL,
      used_tokens bigint NOT NULL DEFAULT 0, updated_at bigint NOT NULL,
      PRIMARY KEY (username, billing_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
    await db.query(`CREATE TABLE IF NOT EXISTS points_usage (
      id bigint unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
      username varchar(64) NOT NULL, request_id varchar(128) NOT NULL,
      kind varchar(16) NOT NULL, billing_date char(10) NOT NULL,
      input_tokens bigint NOT NULL DEFAULT 0, output_tokens bigint NOT NULL DEFAULT 0,
      total_tokens bigint NOT NULL, cached_tokens bigint NOT NULL DEFAULT 0,
      billable_tokens bigint NOT NULL DEFAULT 0, points decimal(18,4) NOT NULL DEFAULT 0, created_at bigint NOT NULL,
      UNIQUE KEY idx_points_request (username, request_id),
      KEY idx_points_date (billing_date, username)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
    // 等级变更台账：谁在什么时候把谁从哪级改到哪级、为什么。
    // 放这里是因为它与 `points_permanent_ledger` 同属「管理员对用户做过什么」的审计数据，
    // 而 initSchema 已经在服务启动时被 await 过（`pointsReady()`）。
    await db.query(`CREATE TABLE IF NOT EXISTS user_tier_ledger (
      id bigint unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
      username varchar(64) NOT NULL,
      old_tier tinyint NOT NULL,
      new_tier tinyint NOT NULL,
      reason varchar(255) NOT NULL,
      admin_username varchar(64) NOT NULL,
      created_at bigint NOT NULL,
      KEY idx_tier_ledger_user (username, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
    // 保留旧配置表以执行只读发布核验，不再暴露比例写入口。
    await db.query(`CREATE TABLE IF NOT EXISTS app_settings (
      setting_key varchar(64) NOT NULL PRIMARY KEY,
      setting_value varchar(255) NOT NULL,
      updated_at bigint NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
    await db.query(`CREATE TABLE IF NOT EXISTS points_permanent_ledger (
      id bigint unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY, username varchar(64) NOT NULL,
      request_id varchar(128) NOT NULL, kind varchar(16) NOT NULL, points_tokens bigint NOT NULL,
      reason varchar(255) NOT NULL, admin_username varchar(64) NOT NULL, created_at bigint NOT NULL,
      UNIQUE KEY idx_permanent_request (username, request_id), KEY idx_permanent_user (username)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
    await db.query(`CREATE TABLE IF NOT EXISTS gift_codes (
      id bigint unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
      code varchar(64) NOT NULL, reward_type varchar(16) NOT NULL,
      reward_value int NOT NULL DEFAULT 0, redeemed_by varchar(64) NULL,
      redeemed_at bigint NULL, created_at bigint NOT NULL,
      UNIQUE KEY idx_gift_code (code), KEY idx_gift_redeemed (redeemed_by)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
    await db.query(`CREATE TABLE IF NOT EXISTS gift_code_ledger (
      id bigint unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
      username varchar(64) NOT NULL, code varchar(64) NOT NULL,
      reward_type varchar(16) NOT NULL, reward_value int NOT NULL DEFAULT 0,
      old_tier tinyint NULL, new_tier tinyint NULL, created_at bigint NOT NULL,
      UNIQUE KEY idx_gift_ledger_code (code), KEY idx_gift_ledger_user (username, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
  }
  async function readUser(username, connection, forUpdate = false) {
    const [users] = await connection.query('SELECT username, tier, token_used FROM users WHERE username = ?' + (forUpdate ? ' FOR UPDATE' : ''), [username]);
    if (!users.length) throw problem(401, '请重新登录', 'USER_NOT_FOUND');
    if (users.length !== 1) throw problem(503, '账户标识不唯一，请联系管理员', 'DUPLICATE_USER');
    return users[0];
  }
  async function quotaAt(username, date, connection) {
    const user = await readUser(username, connection);
    const start = weekStartAt(Date.parse(date + 'T00:00:00+08:00'));
    const [weekly] = await connection.query('SELECT COALESCE(SUM(used_tokens),0) AS used_tokens FROM points_daily WHERE username = ? AND billing_date >= ? AND billing_date < DATE_ADD(?, INTERVAL 7 DAY)', [username, start, start]);
    const [permanent] = await connection.query("SELECT COALESCE(SUM(points_tokens),0) AS points_tokens FROM points_permanent_ledger WHERE username = ?", [username]);
    const [settled] = await connection.query("SELECT COALESCE(SUM(points),0) AS total_points FROM points_usage WHERE username = ? AND kind = 'charge'", [username]);
    const totalPointsUsed = Number(settled[0]?.total_points);
    if (!Number.isFinite(totalPointsUsed) || totalPointsUsed < 0) throw problem(503, '历史积分数据异常', 'INVALID_USAGE');
    return { ...quotaOf(user, weekly[0]?.used_tokens ?? 0, date, permanent[0]?.points_tokens ?? 0), totalPointsUsed: Number(totalPointsUsed.toFixed(4)) };
  }
  async function getQuota(username, connection = db, date = billingDateAt()) {
    return quotaAt(userValue(username), dateValue(date), connection);
  }
  // Owns a transaction; caller-provided connections must have no active transaction.
  async function transaction(connection, operation) {
    let owned = false, active = false, destroyed = false;
    if (!connection) { connection = await db.getConnection(); owned = true; }
    try {
      await connection.beginTransaction(); active = true;
      const result = await operation(connection);
      await connection.commit(); active = false;
      return result;
    } catch (error) {
      if (active) {
        try { await connection.rollback(); }
        catch (rollbackError) { connection.destroy(); destroyed = true; throw rollbackError; }
      }
      throw error;
    } finally { if (owned && !destroyed) connection.release(); }
  }
  async function charge(username, usage, connection) {
    userValue(username);
    const inputTokens = integer(usage.inputTokens, '输入token');
    const outputTokens = integer(usage.outputTokens, '输出token');
    const cachedTokens = integer(usage.cachedTokens ?? 0, '缓存token');
    if (cachedTokens > inputTokens) throw problem(503, '缓存用量异常', 'INVALID_USAGE');
    const totalTokens = integer(inputTokens + outputTokens, '总token');
    // 计费用的是折算后的 token（命中缓存那部分按 1/10）；账本两种数都存，便于对账。
    const billableTokens = integer(cacheAdjustedTokens(inputTokens, cachedTokens, outputTokens), '计费token');
    const requestId = requestValue(usage.requestId);
    const date = dateValue(usage.billingDate ?? billingDateAt());
    return transaction(connection, async conn => {
      // Serialize even callers without the model-generation lock. Identity duplicates fail closed.
      const user = await readUser(username, conn, true);
      const [existing] = await conn.query('SELECT * FROM points_usage WHERE username = ? AND request_id = ?', [username, requestId]);
      if (existing.length) {
        const row = existing[0];
        // Replays may arrive on a later day: return the original charge, not a new charge.
        if (row.kind !== 'charge' || integer(row.input_tokens, '输入token') !== inputTokens
            || integer(row.output_tokens, '输出token') !== outputTokens
            || (usage.billingDate != null && row.billing_date !== date)) {
          throw problem(409, '计费请求标识已用于不同用量', 'REQUEST_CONFLICT');
        }
        const storedBillable = integer(row.billable_tokens ?? row.total_tokens, '计费token');
        return { ...await quotaAt(username, billingDateAt(), conn), charged: false, replayed: true,
          chargeBillingDate: row.billing_date, inputTokens, outputTokens, cachedTokens: integer(row.cached_tokens ?? 0, '缓存token'),
          totalTokens: storedBillable, rawTokens: integer(row.total_tokens, '总token'),
          pointsCharged: row.points != null ? Number(row.points) : points(storedBillable) };
      }
      const [daily] = await conn.query('SELECT used_tokens FROM points_daily WHERE username = ? AND billing_date = ?', [username, date]);
      const nextUsed = integer(integer(daily[0]?.used_tokens ?? 0, '当日用量') + billableTokens, '当日用量');
      const currentQuota = await quotaAt(username, date, conn);
      const weeklyLeft = currentQuota.weeklyTokensRemaining;
      const uncovered = weeklyLeft === null ? 0 : Math.max(0, billableTokens - weeklyLeft);
      // Usage has already occurred; never discard it if the upstream exceeded estimates.
      const permanentSpend = Math.min(uncovered, currentQuota.permanentTokens);
      integer(integer(user.token_used, '累计用量') + billableTokens, '累计用量');
      // Quota admission belongs before model invocation. Never discard incurred usage here.
      const now = Date.now();
      await conn.query('INSERT INTO points_usage (username,request_id,kind,billing_date,input_tokens,output_tokens,total_tokens,cached_tokens,billable_tokens,points,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        [username, requestId, 'charge', date, inputTokens, outputTokens, totalTokens, cachedTokens, billableTokens, points(billableTokens), now]);
      await conn.query('INSERT INTO points_daily (username,billing_date,used_tokens,updated_at) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE used_tokens = VALUES(used_tokens), updated_at = VALUES(updated_at)',
        [username, date, nextUsed, now]);
      if (permanentSpend > 0) await conn.query('INSERT INTO points_permanent_ledger (username,request_id,kind,points_tokens,reason,admin_username,created_at) VALUES (?,?,?,?,?,?,?)', [username, 'spend:' + crypto.createHash('sha256').update(requestId).digest('hex'), 'spend', -permanentSpend, 'AI usage', 'system', now]);
      const [updated] = await conn.query('UPDATE users SET token_used = token_used + ? WHERE username = ?', [billableTokens, username]);
      if (updated.affectedRows !== 1) throw problem(503, '累计用量结算异常', 'SETTLEMENT_FAILED');
      return { ...await quotaAt(username, billingDateAt(), conn), charged: true, replayed: false,
        chargeBillingDate: date, inputTokens, outputTokens, cachedTokens, totalTokens: billableTokens,
        rawTokens: totalTokens, pointsCharged: points(billableTokens) };
    });
  }
  async function withUserLock(username, callback) {
    userValue(username);
    const connection = await db.getConnection();
    const name = lockName(username);
    let acquired = false, destroyed = false;
    try {
      const [locks] = await connection.query('SELECT GET_LOCK(?, 0) AS acquired', [name]);
      if (locks[0]?.acquired == null) throw problem(503, '积分服务暂不可用', 'LOCK_UNAVAILABLE');
      if (Number(locks[0].acquired) !== 1) throw problem(409, '已有AI请求正在生成，请稍后重试', 'REQUEST_BUSY');
      acquired = true;
      const quota = await getQuota(username, connection);
      return await callback(connection, quota);
    } finally {
      if (acquired) {
        try {
          const [released] = await connection.query('SELECT RELEASE_LOCK(?) AS released', [name]);
          if (Number(released[0]?.released) !== 1) throw new Error('Points lock release failed');
        } catch (error) { connection.destroy(); destroyed = true; }
      }
      if (!destroyed) connection.release();
    }
  }
  async function grantPermanentPoints(username, grantPoints, reason, adminUsername, requestId) {
    userValue(username); userValue(adminUsername); requestValue(requestId);
    const ledgerRequestId = 'grant:' + crypto.createHash('sha256').update(requestId).digest('hex');
    if (typeof reason !== 'string' || !reason.trim() || reason.length > 255) throw problem(400, '请填写积分原因', 'INVALID_REASON');
    const text = String(grantPoints);
    if (!/^\d+(?:\.\d{1,4})?$/.test(text) || Number(text) <= 0) throw problem(400, '永久积分必须为正数', 'INVALID_POINTS');
    // 保留既有整数 token 精度与四位小数输入契约。
    const tokens = Math.round(Number(text) * TOKENS_PER_POINT);
    if (!Number.isSafeInteger(tokens) || tokens > Number.MAX_SAFE_INTEGER) throw problem(400, '积分超出有效范围', 'INVALID_POINTS');
    if (tokens <= 0) {
      throw problem(400, `至少 ${(1 / TOKENS_PER_POINT).toFixed(6).replace(/0+$/, '').replace(/\.$/, '')} 积分（折合 1 token）`, 'INVALID_POINTS');
    }
    return withUserLock(username, (conn) => transaction(conn, async connection => {
      await readUser(username, connection, true);
      const [existing] = await connection.query('SELECT * FROM points_permanent_ledger WHERE username = ? AND request_id = ?', [username, ledgerRequestId]);
      if (existing.length) {
        const row = existing[0];
        if (row.kind !== 'grant' || Number(row.points_tokens) !== tokens || row.reason !== reason.trim() || row.admin_username !== adminUsername) {
          throw problem(409, '请求标识已用于不同发放操作', 'REQUEST_CONFLICT');
        }
        return { ...await quotaAt(username, billingDateAt(), connection), granted: false, replayed: true };
      }
      await connection.query('INSERT INTO points_permanent_ledger (username,request_id,kind,points_tokens,reason,admin_username,created_at) VALUES (?,?,?,?,?,?,?)', [username, ledgerRequestId, 'grant', tokens, reason.trim(), adminUsername, Date.now()]);
      return { ...await quotaAt(username, billingDateAt(), connection), granted: true, replayed: false, pointsGranted: points(tokens) };
    }));
  }
  async function redeemGiftCode(username, code) {
    userValue(username);
    if (typeof code !== 'string' || !/^[A-Z0-9-]{8,64}$/.test(code.trim().toUpperCase())) throw problem(400, '礼包码格式不正确', 'INVALID_GIFT_CODE');
    return transaction(null, async connection => {
      const [rows] = await connection.query('SELECT * FROM gift_codes WHERE code = ? FOR UPDATE', [code.trim().toUpperCase()]);
      if (!rows.length) throw problem(404, '礼包码不存在或已失效', 'GIFT_CODE_NOT_FOUND');
      const gift = rows[0];
      if (gift.redeemed_by) throw problem(409, '礼包码已被兑换', 'GIFT_CODE_USED');
      const now = Date.now();
      let oldTier = null, newTier = null;
      if (gift.reward_type === 'svip' || gift.reward_type === 'member') {
        const tier = gift.reward_type === 'svip' ? 2 : 1;
        const [users] = await connection.query('SELECT tier FROM users WHERE username = ? FOR UPDATE', [username]);
        if (!users.length) throw problem(404, '用户不存在', 'USER_NOT_FOUND');
        oldTier = Number(users[0].tier) || 0; newTier = tier;
        if (oldTier >= tier) throw problem(409, '无需兑换此礼包码', 'GIFT_CODE_NOT_NEEDED');
        const [updated] = await connection.query('UPDATE users SET tier = ? WHERE username = ?', [tier, username]);
        if (updated.affectedRows !== 1) throw problem(404, '用户不存在', 'USER_NOT_FOUND');
        await connection.query('INSERT INTO user_tier_ledger (username,old_tier,new_tier,reason,admin_username,created_at) VALUES (?,?,?,?,?,?)', [username, oldTier, tier, '礼包码兑换：' + gift.code, 'gift-code', now]);
      } else if (gift.reward_type === 'points') {
        const tokens = gift.reward_value * TOKENS_PER_POINT;
        await connection.query('INSERT INTO points_permanent_ledger (username,request_id,kind,points_tokens,reason,admin_username,created_at) VALUES (?,?,?,?,?,?,?)', [username, 'gift:' + gift.code, 'grant', tokens, '礼包码兑换：' + gift.code, 'gift-code', now]);
      } else throw problem(503, '礼包码奖励类型无效', 'INVALID_GIFT_REWARD');
      await connection.query('INSERT INTO gift_code_ledger (username,code,reward_type,reward_value,old_tier,new_tier,created_at) VALUES (?,?,?,?,?,?,?)', [username, gift.code, gift.reward_type, gift.reward_value, oldTier, newTier, now]);
      await connection.query('UPDATE gift_codes SET redeemed_by = ?, redeemed_at = ? WHERE id = ?', [username, now, gift.id]);
      return { ok: true, rewardType: gift.reward_type, rewardValue: gift.reward_value, quota: await quotaAt(username, billingDateAt(), connection) };
    });
  }

  async function assertFixedRateReady() {
    const [rows] = await db.query('SELECT setting_value FROM app_settings WHERE setting_key = ?', ['tokens_per_point']);
    // 不写默认值、不修复旧配置；直接改旧分母会改变以 token 储存的永久余额。
    if (rows.length !== 1 || !/^5000$/.test(String(rows[0].setting_value))) {
      throw problem(503, '积分配置待核验，请联系管理员', 'BILLING_RATE_MIGRATION_REQUIRED');
    }
    return TOKENS_PER_POINT;
  }

  async function getAdminUsage(scope) {
    // Aggregate real dated charges, never active users' lifetime counters or admin adjustments.
    if (scope === 'total' || scope === 'all') scope = undefined;
    if (scope !== undefined && scope !== 'web' && scope !== 'wechat') {
      throw problem(400, '无效用户来源', 'INVALID_SCOPE');
    }
    const date = billingDateAt();
    const start = billingDateAt(Date.parse(date + 'T00:00:00+08:00') - 6 * 86400000);
    const source = scope === 'web' ? " AND u.username NOT LIKE 'wx_%'" : scope === 'wechat' ? " AND u.username LIKE 'wx_%'" : '';
    // token 用**折算后**的 billable_tokens（缓存命中按 1/10），积分用**落库**的 points ——
    // 后者不再按当前比例反算，所以改比例不会把历史消耗一起改写。
    const [rows] = await db.query("SELECT COALESCE(SUM(p.billable_tokens),0) AS total_tokens, COALESCE(SUM(p.total_tokens),0) AS raw_tokens, COALESCE(SUM(p.points),0) AS total_points, COALESCE(SUM(CASE WHEN p.billing_date >= ? AND p.billing_date <= ? THEN p.billable_tokens ELSE 0 END),0) AS tokens_7d, COALESCE(SUM(CASE WHEN p.billing_date >= ? AND p.billing_date <= ? THEN p.total_tokens ELSE 0 END),0) AS raw_tokens_7d, COALESCE(SUM(CASE WHEN p.billing_date >= ? AND p.billing_date <= ? THEN p.points ELSE 0 END),0) AS points_7d FROM points_usage p JOIN users u ON u.username = p.username WHERE p.kind = 'charge'" + source, [start, date, start, date, start, date]);
    const totalTokens = integer(rows[0]?.total_tokens ?? 0, '总用量');
    const tokens7d = integer(rows[0]?.tokens_7d ?? 0, '七日用量');
    const rawTokens = integer(rows[0]?.raw_tokens ?? 0, '原始用量');
    const rawTokens7d = integer(rows[0]?.raw_tokens_7d ?? 0, '七日原始用量');
    const totalPoints = Number(Number(rows[0]?.total_points ?? 0).toFixed(4));
    const points7d = Number(Number(rows[0]?.points_7d ?? 0).toFixed(4));
    return {
      totalTokens, tokens7d, rawTokens, rawTokens7d,
      totalPoints, points7d,
      billingDate: date, scope: scope || 'all',
    };
  }
  return {
    initSchema, getQuota, charge, grantPermanentPoints, redeemGiftCode, withUserLock, getAdminUsage, lockName,
    assertFixedRateReady,
  };
}

module.exports = {
  createPointsBilling, billingDateAt, weekStartAt, lockName,
  cacheAdjustedTokens, CACHE_HIT_WEIGHT,
  TOKENS_PER_POINT, TIME_ZONE, WEEKLY_POINTS, WEEKLY_TOKENS, weeklyTokenLimit,
};
