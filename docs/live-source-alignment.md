# 线上优先的源码对齐

对齐日期：2026-11-27（北京时间）。GitHub 基线：`a011689`。

## 事实来源与边界

- 可维护源码：`/root/DSH/AI3000`。
- 本次比较的线上文件：`/var/www/sqw.somtfly.com/build/nginx`、`/var/www/sqw.somtfly.com/build/backend`。
- 本次只修改克隆仓库，不发布、不重启服务、不提交或推送。不读取运行时数据库、环境密钥或兑换码清单。
- 对齐保留线上文案、权益、错误分支、交互与移动端样式。先前 UX 审查提出的问题不在本次修订范围。

## 已恢复内容

1. 后端短信发码区分 register/reset；找回密码页面发送 `purpose: 'reset'`。
2. 礼包码兑换接口、礼包定义与兑换审计建表、事务奖励记账和错误处理。
3. 我的 → 设置 → 兑换礼包码：弹窗、输入规范化、提交中状态、成功刷新额度、错误显示；购买说明链接指向线上使用的 `https://faka.somtfly.com`。
4. 管理后台审计新增“礼包码兑换”，覆盖移动列表和桌面表格。
5. 首页、六十四卦、六爻、梅花易数四入口的 title/description/canonical/OG，以及首页 WebSite JSON-LD；恢复 robots.txt 和 sitemap.xml。

前端尽量在原有可读源码上局部补齐。礼包弹窗独立为组件，未把压缩后的整站脚本当作源码。省略没有渲染使用方的旧礼包卡片样式，合并重复声明；保留最终生效的规则。

## 构建对比

隔离产物：`/tmp/ai3000-align/aligned`，先运行 Vite，再运行仓库原有 `deploy/version-assets.py`。从未运行发布入口或默认输出目录构建。

88 个前端文件路径完整配对，无单边文件：

|类别|结果|
|---|---|
|全部文件|83 个逐字节相同；2 个 HTML 只存在生成资源名称/版本引用差异；3 个恢复源码的 bundle/CSS 有字节差异|
|HTML|25 个：23 个字节相同，2 个归一化资源哈希后相同（其中含公共静态 HTML，不全是应用入口）|
|JS|35 个：33 个字节相同，账户与管理入口 2 个因源码表达方式改变存在差异|
|CSS|22 个：21 个字节相同，账户 CSS 因删除无效/重复规则存在差异|

资源哈希归一化不等于行为证明。账户、审计等变化页面另做浏览器 DOM 与计算样式/几何指纹对比：320/390/1280 三种宽度 × 游客、设置、礼包初始、礼包失败、礼包成功、礼包审计、密码重置七种状态，共 21/21 完全一致，无 pageerror、无水平溢出。API 全部 mock，字体网络请求 stub，并等待有限动画结束后采样，避免把动画不同帧当成布局差异。详见本次证据目录。它验证受测状态，不代表全站所有边界状态穷举。

后端共 46 个普通文件：45 个逐字节一致，唯一例外是本次修正的 `paipan/points-billing.test.js`。所有产品运行代码与部署文件逐字节一致。测试原按旧版 5 张表计数，当前已增加礼包两表；现改为明确检查 7 个表名，不修改业务代码。

## 验证与可复现命令

```sh
cd /root/DSH/AI3000/src/app
pnpm install --frozen-lockfile
pnpm exec vite build --outDir /tmp/ai3000-align/aligned
python3 ../../deploy/version-assets.py /tmp/ai3000-align/aligned
pnpm test:unit
PROBE_DIR=/tmp/ai3000-align/aligned PROBE_PORT=18237 PROBE_UPSTREAM=127.0.0.1 \
  pnpm exec playwright test tests/live-alignment.spec.mjs --reporter=list
cd ../..
node --test src/server/paipan/*.test.js
python3 tools/verify-live-parity.py /tmp/ai3000-align/aligned \
  /var/www/sqw.somtfly.com/build/nginx --report /tmp/ai3000-align/web-parity.json
```

- 前端单元测试：14 文件、185 项通过；新增 my/admin 测试已纳入默认 Vitest include。
- 后端离线测试：74 项全部通过；41 个 JS 语法检查通过；另有 8 项离线礼包边界检查通过。
- 新增 Playwright：7 项通过，包含 reset purpose、320/390/1280 宽度礼包布局、兑换成功重新获取额度并显示新余额、错误保留输入与恢复按钮。所有 API mock，未发送真实短信、兑换真实码或产生 AI 消费。
- 比较工具遇到未逐字/归一化一致的文件会返回非零；上述 3 个预期 bundle 差异需要结合浏览器证据解释，不能把其退出码当成全绿。
- 隔离浏览器对比脚本及结果：`/tmp/ai3000-align/browser-parity.mjs`、`browser-parity.json`；资产逐项报告 `web-parity.json`；其他日志与快照均在该目录。

## 部署配置保留项

本次目标是恢复当前产品源码，不吞并共用 nginx 下其他项目的运维变更。仓库中的部署配置未覆盖线上。

只读比较发现线上 compose 比 GitHub 增加 80 端口、gh/k/code 等独立项目挂载；线上 nginx 还有其他独立站点配置及历史备份。这些没有复制进产品仓库。`default.conf` 与仓库相同，但线上另有 `sqw.conf`，因此未来实际发布或重建服务前应单独核验生效 nginx 配置与 compose 拓扑，切勿用仓库配置盲目覆盖线上目录。没有从旧注释推断现行 TLS/proxy_protocol 设置。

## 未声称的验证

- 未进行真实 MySQL 事务/并发锁、短信、AI、RAG、微信或实际兑换端到端测试。
- 容器挂载源文件的 SHA 一致不证明当前 PM2 进程内存已加载相同代码；本次无重启要求。
- 没有实施 UX 审查的改版建议，也没有改价格、权益或数据保留规则。
- 此仓库已恢复当前产品源码的可构建状态，不是把历史 GitHub 版本直接部署回线上。
