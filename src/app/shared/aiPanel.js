// 阶段 4 cut-over：由 `src/web/js/ai_panel.js` 逐字搬来，只给顶层声明加了 `export `。
import { escHtml, renderMarkdown } from './uiCommon.js';
import { AUTH, handleApiUnauthorized, openAuthModal } from './auth.js';
import { savedAnalysis as liuyaoSaved } from './liuyaoRender.js';
import { savedAnalysis as mhysSaved, renderResult } from './mhysRender.js';
import { BaziAI } from './baziAiPanel.js';
import { splitPoints, pointsLabel } from '../lib/points.js';
export { AI_POINTS_MARKS, pointsIdx } from '../lib/points.js';
// AI 解析面板（那套浮层 DOM + 取流 + 追问）—— 梅花页与六爻页共用一份。
//
// 来源：2026-09-25 从 `js/mhys_ai_panel.js`（当日早些时候刚上线的版本）里
// 把**与页面无关的那部分**整段搬出，逻辑逐字未改，只是把原来直接读页面全局
// 变量的地方改成读 `window.AI_PANEL_CONF` 里的钩子。这样做是因为六爻页也要
// 同一套面板：若各抄一份，两份就会慢慢长得不一样 —— 用户看到的「自动解析」
// 会随页面而变，而没人说得清哪份是对的。
//
// 页面要给的只有 `window.AI_PANEL_CONF`（见下），引擎不认「梅花」「六爻」这些
// 字眼。所有字段**惰性读取**（每次用的时候现取），故 conf 可以在本文件之前或
// 之后定义，脚本顺序不影响。
//
//   window.AI_PANEL_CONF = {
//     cardType:      'mhys',                 // 发给 /api/chat/send 的 cardType
//     recordsPath:   '/api/mhys-records',    // 解析存回哪个记录
//     anonUsedKey:   'mhys_anon_used',       // 游客「已用过一次」的标记
//     anonFollowKey: 'mhys_anon_followup',   // 游客「已追问过一次」的标记
//     noChartHint:   '先起一卦，再来看解析',   // 还没卦就点面板时说的话
//     hasChart:  function(){ return …; },    // 有没有卦可解（决定放不放行）
//     topic:     function(){ return …; },    // 求测事项（当 message 发给后端）
//     recordId:  function(){ return …; },    // 当前记录 id（存解析用）
//     payload:   function(){ return …; },    // cardData（各页自己拼）
//     saved:     function(){ return …; },    // 已保存的解析文本
//     setSaved:  function(v){ …; },          // 记下刚拿到的解析
//   };
//
// ── 2026-09-25 为八字页补的三个**可选**钩子 ────────────────────────────────
// 八字那条线不是「起一卦再解」，而是「一份命盘、五个方面各解一次」：请求体不是
// `{message, cardType, cardData}` 而是**出生原始参数**，请求也不是发往
// `/api/chat/send`（那条匿名一律 401）。故补三个钩子。**三个都不给时，本文件的
// 行为与从前逐字相同**（六爻/梅花两页一个字都不用改）：
//
//   parsePath: function(){ …; }   // 发给哪个端点，默认 '/api/chat/send'
//   buildBody: function(msg, payload){ …; }   // 拼请求体；默认 {message, cardType, cardData}
//   onRefusal: function(xhr, respDiv){ …; }   // 返回 true = 这个非 2xx 我处理过了
//                                             // （比如「游客次数用完，请登录」）
//   noFollowUp: true              // 不显示追问栏（八字的追问还没定形态，先不摆出来）
//   title / doneTitle / startText / waitText  // 面板上的固定文案，默认是六爻/梅花那套
//
// ⚠ 为什么用「钩子」而不是各页抄一份面板：面板与页面**互相耦合**的地方就那么几处
// （发哪个端点、怎么拼请求、非 2xx 怎么办）。抄一份的话，日后修面板的 bug（比如
// 2026-09-25 那个「收起面板是假中断」）就得改两遍，而第二遍一定会忘。

// ⚠⚠ 这块面板**只进不出**：页面上不存在任何「把解析块收起来」的入口。
//
//   ① 关闭按钮（✕）2026-09-25 删掉。用户当时的话：「ai解读还是可以叉掉，叉掉之后又他妈
//      打不开解析了，这个 x 的意义在哪」。查下来：八字页那块是**页内**的（见
//      aiInlineHost），`BaziAI.mount()` 一进来就 openAIPanel()；✕ 一按只剩
//      `display:none`，而**方面按钮还在页面上、还点得动** —— 点下去 select() 只把内容
//      画进那块看不见的区域，用户看到的是「点了没反应」。
//   ② 页面级那颗按钮（`☯ 看不懂？试试自动解析`，配置项 `barBtnId`）同日一并删掉。
//      两个理由：一是面板开着时它会 toggle 成关闭，用户报的「点『试试解析』，解析块
//      反而消失」就是它；二是用户拍板（原文）「我不想要这个按钮，折叠功能你完全可以
//      添加在那个 ai 解析的板块里面」—— 控件该长在它作用的那块东西里，不是长在页头。
//      今天起「有卦就有块」：页面排完盘直接调 `refreshAIPanel()`，块自己出现在卦象下面，
//      内容默认是「开始解卦」那一颗按钮，**点了才发请求**。
//   ③ `closeAIPanel()` 只剩**浮层模式点遮罩**这一条路（见文件末的 overlay 监听）。
//      页内模式（六爻/梅花/八字三页都是页内）没有遮罩可点，所以那三页上的块**关不掉**
//      —— 这是故意的：AI 块是排盘结果的一部分，盘在，块就在。用户原话：「ai 块是必须
//      出现的，不需要隐藏」。
//
// 「字太多想收起来看下面的盘」这个需求改由 `toggleAIPanelFold()` 承担：只折**正文**，
// 表头与「展开 ▸」控件始终留在屏幕上。⚠ **收起 ≠ 不看**，所以折叠绝不调 `closeAIPanel()`
// （那里面有 `abortAIStream()`，会把正在跑的解析真掐掉、游客那唯一一次免费机会随之作废）。
// 八字那块（`bazi_ai_panel.js::setCollapsed()`）早就是这么做的，两处语义必须一致。

// 追问按钮的文案。**只有这一处定义**：它同时被 `sendFollowUp()`（发完要还原）、
// `refreshAIPanel()`（换卦要还原）用到，抄成两份的话改了模板里那份、
// 另一份就会把按钮还原成旧字（`aiTxt` 那套配置没有这一项）。
export var AI_FOLLOW_SEND_TEXT = '发送';

export var MH_AI_PANEL_HTML = `
<!-- AI 面板背景遮罩 -->
<div class="ai-panel-overlay" id="aiPanelOverlay"></div>

<!-- AI 面板 -->
<div class="ai-panel" id="aiPanel">
  <div class="ai-panel-header">
    <span class="ai-panel-heading">
      <span id="aiPanelTitle">☯ 自动解析</span>
      <!-- 生成式 AI 标识：解读区必须能一眼看出这段字是模型生成的。
           《AI 使用与风险说明》第七条承诺「界面上会标明」，靠的就是这枚标签 ——
           删了它，文档里那句话就成了空话。三页（六爻 / 梅花 / 八字）共用这一份模板。 -->
      <span class="ai-gen-label">AI 生成 · 仅供参考</span>
    </span>
    <!-- 折叠控件：长文挡住下面的盘时收起来用。**只折正文，不停解析** —— 见
         ai_panel.js 的 toggleAIPanelFold()。文案与八字那块的 .bz-caret 逐字相同。
         ⚠ 这段注释在**模板字符串里面**：不许出现反引号，会把整个模板截断。 -->
    <button type="button" class="ai-fold-btn" id="aiFoldBtn"
            onclick="toggleAIPanelFold()" aria-expanded="true" aria-controls="aiPanelBody">
      <span class="ai-caret">收起 ▾</span></button>
  </div>
  <div class="ai-panel-body" id="aiPanelBody">
    <div class="ai-response" id="aiResponse"></div>
    <div class="ai-followup-hist" id="aiFollowHist"></div>
    <div class="ai-followup-bar" id="aiFollowBar">
      <textarea class="ai-followup-input" id="aiFollowInput" placeholder="追问…" rows="2"></textarea>
      <div class="ai-followup-row">
        <button class="ai-followup-send" id="aiFollowBtn" onclick="sendFollowUp()">${AI_FOLLOW_SEND_TEXT}</button>
      </div>
    </div>
  </div>
</div>`;

// ★ 阶段 4：从「import 就把面板塞进 body」改成「第一次要用时才塞」。
// 老文件是 classic script，只有页面显式 `<script src="/js/ai_panel.js">` 才会注入；
// 搬成 ESM 之后，只要模块图上任何一个文件 import 到它（例如 `/mhys/history.html`
// 为了 METHOD_NAMES 引了 mhysRender），注入就会发生 —— 而这一页从来没有 AI 面板，
// 视觉基线上直接多出一整块「自动解析 / 追问」。
// 现在由 aiInlineHost() 与 refreshAIPanel()（= 真正要用面板的两个入口）触发，
// 时机仍晚于 DOM 就绪，行为与老页一致。
export function ensureAIPanelMounted() {
  if (!document.body) return false;
  if (document.getElementById('aiPanel')) return true;
  var box = document.createElement('div');
  box.innerHTML = MH_AI_PANEL_HTML;
  while (box.firstChild) document.body.appendChild(box.firstChild);
  bindPanelOverlayClose();
  return true;
}

// ===== AI 智能解析 =====
//
// 正在跑的那次解析只留**一个句柄**，而且就是 XHR 自己的句柄（见 `abortAIStream`）。
// 形如 `{ xhr, respDiv, seq, aborted, timerId, elapsed }`。
// Opt-in lifecycle for adapters whose aspect can change independently of the panel.
var aiFollowUp = null;
export function abortAIFollowUp() {
  var request = aiFollowUp;
  if (!request) return;
  request.aborted = true;
  aiFollowUp = null;
  try { request.xhr.abort(); } catch (e) { /* already ended */ }
}

export var aiStream = null;
export var aiStreamSeq = 0;
export var aiPanelOpen = false;

/**
 * 中断正在跑的那次解析（`closeAIPanel` 与「换方面」都走它）。
 *
 * ⚠ **原实现是个假的中断**：`aiStreamAbort = new AbortController(); …; abort()`。
 * `abort()` 只对把 `signal` 传进去的请求有效，而本文件的请求走的是
 * `XMLHttpRequest` —— 那个 signal 从头到尾没接到任何东西上，所以 `abort()`
 * 一次也没停过任何请求。2026-09-25 用驱动脚本实测坐实（`drive_liuyao_page.js` ⑪）：
 * 用户收起面板之后，服务端**照样把第二段正文写完**、连接正常收尾（`aborts: []`）。
 *
 * 现在：直接掐 XHR，并在每个回调里先看 `aborted`。被掐掉的那次**不算数** ——
 * 不渲染、不保存、不置「游客已用过一次」、不写回记录。理由很简单：**用户没看见的
 * 解析不该扣他的次数**。原来那次被中途丢掉的解析：token 照扣、游客唯一的一次机会
 * 照烧、正文一个字都没显示出来 —— 用户再点就是「免费次数已用完」，
 * 于是「叉掉之后就不能重启了」。
 */
export function abortAIStream() {
  var s = aiStream;
  if (!s) return;
  aiStream = null;
  s.aborted = true;
  if (s.timerId) { clearInterval(s.timerId); s.timerId = 0; }
  try { s.xhr.abort(); } catch (e) { /* 已经结束了 */ }
}

/**
 * 后端拼在正文末尾的记账尾巴，**切出来单独显示**（不再一律抹掉）。
 *
 * 后端流式返回的是**裸文本 + 一行魔法尾巴**：
 *   `\n\n---\n消耗积分：Z`
 * 它不是正文，是记账信息。
 *
 * 演进史（别把中间那个坑再踩回去）：原实现只在「存进记录」那一处 `lastIndexOf`
 * 抹了一次，**显示用的 fullText 没抹** → 用户看到正文最后挂着一行「消耗 Token：…」，
 * 存下来的却没有，同一份内容两个样。后来统一成「显示与保存都抹掉」→ 干净了，
 * 但**用户看不到自己扣了多少**。
 *
 * 2026-09-25 用户拍板：「每个解析都要显示消耗的积分数目」「把这个改称积分」。
 * 故本版：
 *   · 正文 = 尾巴之前的部分（顺手把尾巴前那条 `---` 也去掉 —— 原来只 `\s+$`，
 *     去不掉横线，正文末尾会挂一条分隔线）；
 *   · 尾巴 = 一行小字，显示在正文下面（`.ai-points`）；
 *   · **两个标记都认**：老记录里存的是旧字「消耗 Token：」，只认新标记的话，
 *     历史解读的尾巴会被当成正文渲染出来。
 *
 * ⚠ 标记必须与后端 `POINTS_LABEL` 逐字一致。将来流式改真 SSE 事件时，删掉本段
 * 与后端 `pointsTrailer()` 即可（见 3.5.4 / 阶段 3 的计划）。
 */
/** 共享尾账解析保留旧 Token 单位，新积分不再换算。 */
export function stripTokenTrailer(t) {
  return t ? splitPoints(t).body : t;
}

export function pointsText(t) {
  return splitPoints(t).points;
}

/** 记账行的小字 HTML；没尾巴时返回空串（不占位）。 */
export function pointsHtml(t) {
  var p = pointsText(t);
  return p ? '<div class="ai-points">' + escHtml(pointsLabel(p)) + '</div>' : '';
}

/**
 * 存进记录里的形态 = **正文 + 记账行**。
 *
 * 为什么尾巴要跟着入库：用户要「每个解析都显示消耗的积分数目」，而记录页是把
 * `ai_analysis` 原样喂给 `resp.innerHTML` 的 —— 入库时抹掉，历史解读就永远看不到
 * 那一行（只能看到刚跑完的那一次）。展示端走同一个 `stripTokenTrailer()`，所以
 * 存进去的尾巴不会被当成正文渲染。
 *
 * 正文为空时不存尾巴：那就是「只有记账行、没有解读」，没有存的道理。
 */
export function withPoints(t) {
  var body = stripTokenTrailer(t || '').trim();
  var p = pointsText(t);
  return (body && p) ? body + '\n\n---\n' + p : body;
}

/** 取页面给的配置。缺字段一律回落到「不会崩」的默认值，便于单页试跑 */
export function AIC() { return window.AI_PANEL_CONF || {}; }
export function aiHasChart() { var c = AIC(); return c.hasChart ? !!c.hasChart() : true; }
export function aiTopic() { var c = AIC(); return c.topic ? (c.topic() || '') : ''; }
export function aiRecordId() { var c = AIC(); return c.recordId ? c.recordId() : null; }
export function aiSaved() { var c = AIC(); return c.saved ? (c.saved() || '') : ''; }
export function aiSetSaved(v) { var c = AIC(); if (c.setSaved) c.setSaved(v); }
export function aiPayload() { var c = AIC(); return c.payload ? c.payload() : null; }

// ── 2026-09-25 加的三个可选钩子（不给 = 原行为，见文件头注释）─────────────
//
// ⚠ `parsePath` 是**函数**（和 `topic`/`recordId` 那些一样惰性读），所以必须
// **调用它**。第一版这里写的是 `return c.parsePath || '/api/chat/send';` —— 把函数
// 本身交回给了 `xhr.open()`，于是 URL 变成把函数体当路径的那个鬼东西：
//   POST /my-charts/function%20()%20%7B%20return%20'/api/bazi/parse';%20%7D
// 它落到静态文件那条分支、回一个 404 正文，而 `onRefusal` 不认 404、`onprogress`
// 又把非 2xx 静音了 —— 屏幕上就永远停在「正在检索古籍，即将开始解读...」。
// **八字那条线的解读一次都没成功过**，六爻/梅花看不出来（它们走默认值，不给钩子）。
// 是 `duipan/drive_bazi_page.js` ①② 里那本「服务端收到过什么」的流水把它照出来的。
export function aiParsePath() { var c = AIC(); return c.parsePath ? c.parsePath() : '/api/chat/send'; }
export function aiBuildBody(message, payload) {
  var c = AIC();
  if (c.buildBody) return c.buildBody(message, payload);
  return { message: message, cardType: c.cardType || '', cardData: payload };
}
export function aiOnRefusal(xhr, respDiv) {
  var c = AIC();
  return c.onRefusal ? !!c.onRefusal(xhr, respDiv) : false;
}
/** 页面自己认非 2xx 吗？只为「非 2xx 的响应体别当正文灌进去」这一处判断用。 */
export function aiHasRefusal() { return !!AIC().onRefusal; }
export function aiTxt(name, dflt) { var v = AIC()[name]; return v == null ? dflt : v; }

/**
 * 放不放行这次解析。页面可自己拦（八字那侧：游客不许解「综合」——
 * 拦在这里，用户才能**先听懂理由**，而不是点完收到一个 403）。
 * 页面若拦了，自己负责把话说清楚（它能把提示画进 `#aiResponse`）。
 */
export function aiCanStart() {
  var c = AIC();
  return c.canStart ? !!c.canStart() : true;
}

/**
 * 追问栏该不该露出来。
 *
 * 八字那页暂时不适用（它的「追问」还没定形态 —— 五方面已经各占一条，追问算哪一条没想清），
 * 所以由页面用 `noFollowUp: true` 关掉。**不是**把按钮藏起来就算完：每处
 * `classList.add('show')` 都得走这里，否则流一结束它自己会冒出来。
 */
export function aiNoFollowUp() { return !!AIC().noFollowUp; }
export function showFollowBar() {
  if (aiNoFollowUp()) return;
  var fbar = document.getElementById('aiFollowBar');
  if (fbar) fbar.classList.add('show');
}

/**
 * 折叠 / 展开 AI 块 —— **只折正文，绝不停解析**。
 *
 * ⚠ 这是这块面板最容易写错的地方，写错的样子是「用户看着正在跑的解析，点了一下折叠，
 *   解析没了（或跑完了屏幕上一直空着），额度还扣了」。所以这里**只切一个 class**
 *   （`folded`），隐藏交给 CSS（`.ai-panel.folded .ai-panel-body{display:none}`）：
 *   XHR 一个字节都不碰、DOM 照写不误，展开回来是完整正文，一个字不丢。
 *   **绝不**在这里调 `closeAIPanel()` —— 那里面有 `abortAIStream()`。
 *   八字那块（`bazi_ai_panel.js::setCollapsed()`）是同一套语义，改一处要想另一处。
 *
 * 为什么要有折叠：解析一大段，把下面的盘挤到屏幕外，用户得来回滚。折起来＝
 * 「我看盘的时候你别占地方」，不是「我不看了」。
 */
export function setAIPanelFolded(c) {
  var p = document.getElementById('aiPanel');
  if (!p) return;
  p.classList.toggle('folded', !!c);
  var btn = document.getElementById('aiFoldBtn');
  if (!btn) return;
  // 无障碍：按钮说得出自己现在按下去会发生什么（与 bazi 那块一致）
  btn.setAttribute('aria-expanded', c ? 'false' : 'true');
  var caret = btn.querySelector('.ai-caret');
  if (caret) caret.textContent = c ? '展开 ▸' : '收起 ▾';
}

export function toggleAIPanelFold() {
  var p = document.getElementById('aiPanel');
  if (!p) return;
  setAIPanelFolded(!p.classList.contains('folded'));
}

/**
 * 页面**换了一份盘**（梅花/六爻的「原地再排一次」）之后叫它一声。
 *
 * 为什么要叫：面板里的正文是**上一卦**的。换卦时数据层已经把它清空了
 * （`mhys_render.js::renderResult()` 重置 `savedAnalysis`），但**屏幕上那块 DOM 还在**
 * —— 用户看到的是「第二卦的盘 + 第一卦的解读」。形式完全正常、内容是错的，
 * 这是最坏的一种错（用户会照着上一卦的建议去做事），所以必须在展示层也盖掉。
 *
 * 四件事：
 *   1. 正在跑的那次解析**属于上一卦**：掐掉。它跑完只会把上一卦的正文重新填回
 *      `savedAnalysis`，把刚清掉的旧绑定又粘回来。
 *   2. 追问历史属于上一卦：清掉（它跟正文不是同一个 DOM 节点，不会被 `showAIHome()` 覆盖）。
 *   3. 按**当前**这一卦重画首页视图（没解过 → 「开始解卦」；游客已用 → 登录引导；
 *      记录页带进来的已存解析 → 直接展示）。
 *   4. **把块摆出来**（`openAIPanel()`），并且**展开**。
 *
 * ⚠ 第 4 条是新约定（2026-09-25 用户拍板：「ai 块是必须出现的，不需要隐藏」）：页面
 *   排完盘就调它，块自己出现在卦象下面，页头不再有那颗按钮。所以这里**不再看
 *   `aiPanelOpen`** —— 「有盘就有块」由引擎保证，页面不必先判断面板状态。
 *   折叠是用户对**上一卦那段长文**做的动作，新盘的正文是新的，顺手展开：
 *   否则用户会看到「刚排完盘，块在、但是空的」，跟块没出现一样懵。
 *
 * ⚠ 这里**只是摆出来**，不发起任何请求：请求要用户自己点「开始解卦」。
 */
export function refreshAIPanel() {
  ensureAIPanelMounted();
  abortAIStream();
  var hist = document.getElementById('aiFollowHist');
  if (hist) hist.innerHTML = '';
  var input = document.getElementById('aiFollowInput');
  if (input) { input.value = ''; input.disabled = false; }
  var btn = document.getElementById('aiFollowBtn');
  if (btn) { btn.disabled = false; btn.textContent = AI_FOLLOW_SEND_TEXT; }
  var fbar = document.getElementById('aiFollowBar');
  if (fbar) fbar.classList.remove('show');
  setAIPanelFolded(false);
  showAIHome();
  openAIPanel();
}

/**
 * 面板的放置位置。
 *
 * ⚠ 用户报的「六爻前端显示问题很大」，主体就是这个：面板原先是 `position:fixed`
 * 的底部浮层 + 全屏遮罩，结果页上它**正好盖住刚排出来的卦象表** ——
 * 用户点了「看不懂？试试自动解析」，然后自己的盘就看不见了，盘与解读互相遮挡，
 * 谁都读不完整。
 *
 * 有正文容器时改成**放进正文流**，排在盘下面：从上往下读就是
 * 「先看盘 → 再看解读」，符合北极星那条（服务于不懂的人），也不再遮任何东西。
 *
 * ⚠ 找宿主不能只认 `#resultArea`：那是**排盘页**（原地出结果）的容器名，
 * 而**记录页**（`liuyao/result.html`、`mhys/result.html`，从历史列表点进来的）
 * 用的是 `#contentArea`。少了这一条，记录页就退回 position:fixed 的浮层 ——
 * 用户 2026-09-25 报的「点开的排盘记录不是把 AI 解析介入页面，而是叠在页面上面」
 * 就是这个，六爻与梅花两个记录页都中。页面也可用 `AI_PANEL_CONF.hostSelector`
 * 自己指定（各页容器名以后若再改，改 conf 就行，不必动引擎）。
 *
 * 宿主 `#aiInlineHost` 是容器的**兄弟**、只建一次：容器每次排盘都会
 * `innerHTML = …` 重建，面板若挂在容器**内部**会被一起清掉。
 */
export function aiInlineHost() {
  ensureAIPanelMounted();
  var sel = AIC().hostSelector;
  var area = sel ? document.querySelector(sel) : null;
  if (!area) area = document.getElementById('resultArea');
  if (!area) area = document.getElementById('contentArea');
  if (!area || !area.parentNode) return null;
  var host = document.getElementById('aiInlineHost');
  if (!host) {
    host = document.createElement('div');
    host.id = 'aiInlineHost';
    area.parentNode.insertBefore(host, area.nextSibling);
  }
  return host;
}

export function openAIPanel() {
  // **先确保面板已经建出来**：面板改成惰性挂载（见 ensureAIPanelMounted 的注释）之后，
  // 「刚进页面就打开」这条路（八字页 mount() 的默认分支）会在面板还没建时调到这里 ——
  // 老版面板是 classic script 在顶层注入的，`getElementById` 必然拿得到，所以老版不需要这句。
  // 少了它：`p` 为 null → 直接 return → 面板停在 `display:none`，
  // 用户看到的是「方面栏与『解读这一方面』按钮都在，但解读区一片空白」
  // （八字详情页冷打开必现；点一下方面才会被 `select()` 顺带打开）。
  ensureAIPanelMounted();
  var p = document.getElementById('aiPanel');
  var o = document.getElementById('aiPanelOverlay');
  if (!p || !o) return;
  var host = aiInlineHost();
  aiPanelOpen = true;
  if (host) {
    if (p.parentNode !== host) host.appendChild(p);
    p.classList.add('inline', 'open');
    o.classList.remove('open');
  } else {
    p.classList.add('open');
    o.classList.add('open');
  }
}

/**
 * 收起面板 —— **并且真的停掉正在跑的那次解析**。
 *
 * 走这里的是**浮层模式**点遮罩（文件末的 overlay 监听）。语义是：**收起 = 不看了，停掉**。
 * 所以收起之后不再有「后台偷偷跑完」的那次解析，也就不会再出现
 * 「屏幕上是空的、额度却被扣掉」。
 *
 * ⚠ 页内模式（六爻/梅花/八字三页）**没有遮罩可点**，所以那三页的块关不掉 ——
 * 故意的，见文件头那段（「ai 块是必须出现的，不需要隐藏」）。想少占地方请走
 * `toggleAIPanelFold()`：折正文、不停流。**别拿它当收起用**。
 *
 * （若哪天想改成「收起但让它跑完、回来接着看」，只需把下面这行
 * `abortAIStream()` 删掉 —— 其余状态机已经能处理「面板关着而流在跑」，
 * 重开时会把它贴回来。）
 */
export function closeAIPanel() {
  aiPanelOpen = false;
  var p = document.getElementById('aiPanel');
  var o = document.getElementById('aiPanelOverlay');
  if (p) p.classList.remove('open');
  if (o) o.classList.remove('open');
  abortAIStream();
}

export function showAIToast(msg) {
  var el = document.createElement('div');
  el.textContent = msg;
  Object.assign(el.style, {
    position:'fixed', bottom:'5rem', left:'50%', transform:'translateX(-50%)',
    background:'rgba(0,0,0,0.75)', color:'#fff', padding:'0.5rem 1rem',
    borderRadius:'8px', fontSize:'0.78rem', zIndex:'200',
    maxWidth:'360px', textAlign:'center', lineHeight:'1.5',
    animation:'aiFadeIn 0.2s'
  });
  document.body.appendChild(el);
  setTimeout(function(){ el.remove(); }, 2500);
}

async function sendFollowUp() {
  var anonFollowKey = AIC().anonFollowKey || '';
  // 未登录用户可追问一次
  if (!AUTH.isLoggedIn()) {
    if (localStorage.getItem(anonFollowKey)) {
      var resp = document.getElementById('aiResponse');
      showLoginPrompt(resp);
      var fbar = document.getElementById('aiFollowBar');
      if (fbar) fbar.classList.remove('show');
      return;
    }
  }
  var input = document.getElementById('aiFollowInput');
  var q = input.value.trim();
  if (!q) return;

  var btn = document.getElementById('aiFollowBtn');
  btn.disabled = true;
  btn.textContent = '追问中…';
  input.value = '';
  input.disabled = true;

  // 追加追问历史
  var hist = document.getElementById('aiFollowHist');
  var item = document.createElement('div');
  item.className = 'ai-followup-item';
  item.innerHTML = '<div class="fq"><span class="fq-label">追问：</span>'+escHtml(q)+'</div><div class="ai-loading"><div class="ai-spinner"></div><span>输出中……</span></div>';
  hist.appendChild(item);
  // 滚动到底部
  var body = document.getElementById('aiPanelBody');
  setTimeout(function(){ body.scrollTop = body.scrollHeight; }, 50);

  // 隐藏追问栏（等流结束后再显示）
  var fbar = document.getElementById('aiFollowBar');
  fbar.classList.remove('show');

  var token = AUTH.getToken();
  var headers = { 'Content-Type':'application/json' };
  if (token) headers['Authorization'] = 'Bearer '+token;

  var xhr = new XMLHttpRequest();
  var request = AIC().scopedLifecycle ? { xhr: xhr, aborted: false } : null;
  if (request) { abortAIFollowUp(); aiFollowUp = request; }
  xhr.open('POST', aiParsePath());
  for (var k in headers) xhr.setRequestHeader(k, headers[k]);

  // ⚠ 上一份解读里**带记账行**（存记录时就存了它，见下方 `withPoints`），
  // 但喂给模型的「之前解读」不能捎上「消耗积分：…」那行 —— 那是给我们记账的，
  // 不是卦理内容。所以这里先切掉。
  var prevAnswer = stripTokenTrailer(aiSaved() || '');
  var fullText = '';
  var failed = false;
  xhr.onerror = xhr.ontimeout = function() { failed = true; };

  xhr.onprogress = function() {
    if (request && request.aborted) return;
    // 所有调用方都拒绝把非 2xx 的错误体当作解读正文。
    if (xhr.status < 200 || xhr.status >= 300) return;
    var newText = xhr.responseText.substring(fullText.length);
    if (newText) {
      fullText = xhr.responseText;
      var ansDiv = item.querySelector('.ai-followup-answer') || document.createElement('div');
      if (!ansDiv.className) { ansDiv.className = 'ai-followup-answer'; item.appendChild(ansDiv); }
      ansDiv.innerHTML = renderMarkdown(stripTokenTrailer(fullText)) + pointsHtml(fullText);
      body.scrollTop = body.scrollHeight;
    }
  };

  xhr.onloadend = function() {
    if (request && request.aborted) return;
    if (aiFollowUp === request) aiFollowUp = null;
    btn.disabled = false;
    btn.textContent = '发送';
    input.disabled = false;
    input.focus();
    // 「输出中……」那句转圈得先撤掉：非 2xx 时不撤，屏幕上就永远停在「输出中」
    var spin = item.querySelector('.ai-loading');
    if (spin) spin.remove();
    showFollowBar();
    if (failed || xhr.status < 200 || xhr.status >= 300 || !fullText) input.value = q;
    // 优先保留页面自己的拒绝提示（八字：403 → 追问要登录）。
    if (aiOnRefusal(xhr, item)) return;
    // 401 → 清除错误内容并弹出登录窗口
    if (handleApiUnauthorized(xhr, item)) return;
    if (failed || xhr.status < 200 || xhr.status >= 300 || !fullText) {
      input.value = q;
      showAIRequestFailure(xhr, item, false);
      return;
    }
    // 未登录用户标记已使用追问次数
    if (!AUTH.isLoggedIn() && anonFollowKey) {
      localStorage.setItem(anonFollowKey, '1');
    }
  };

  var payload = Object.assign({}, aiPayload());
  payload.followUp = q;
  payload.context = prevAnswer;
  xhr.send(JSON.stringify(aiBuildBody(q, payload)));
}

export function showAIHome() {
  ensureAIPanelMounted();     // 惰性挂载：进到这里之前面板 DOM 可能还没插进页面
  var resp = document.getElementById('aiResponse');
  var hdr = document.getElementById('aiPanelTitle');
  if (hdr) hdr.textContent = aiTxt('title', '☯ 自动解析');
  resp.className = 'ai-response show';

  // 正在解析：把**那一次**的正文贴回来，而不是画一个「开始解卦」按钮。
  // （原来这里无条件画按钮：老流还在跑，屏幕上却摆出「可以开始」；用户点下去
  //  要么又开一条流、要么被游客门拦住 —— 看到的都跟真实状态不符。实测见 ⑪。）
  if (aiStream && !aiStream.aborted && aiStream.respDiv) {
    if (hdr) hdr.textContent = aiTxt('busyTitle', '☯ 正在解析');
    resp.innerHTML = '';
    resp.appendChild(aiStream.respDiv);
    return;
  }

  var anonUsedKey = AIC().anonUsedKey || '';

  // 已有保存的解析 → 直接展示，并显示追问栏。
  // ⚠ **这一条必须在下面那道游客门之前。** 游客那一次免费机会已经**花在这段解析上**了，
  // 它是用户付过的东西。原先门在前，于是「关掉面板再打开」看到的是登录引导块、
  // 自己刚跑出来的解析没了 —— 用户报的「原来的 AI 解析块消失了」有一半就是它。
  // 「游客只能解一次」那道门在 `startButtonClicked()` 里还有一道，那边拦得住「再解一次」；
  // 这里放行只是**给他看已经解出来的那一份**，不是再送一次。
  if (aiSaved()) {
    showSavedAnalysis();
    return;
  }

  // 未登录用户且已使用过解析次数 → 引导注册
  if (!AUTH.isLoggedIn() && anonUsedKey && localStorage.getItem(anonUsedKey)) {
    showLoginPrompt(resp);
    return;
  }

  // 无保存解析 → 显示开始按钮
  resp.innerHTML = '<div style="text-align:center;padding:1.5rem 0">' +
    '<div style="font-size:0.82rem;color:var(--text-dim);margin-bottom:1.2rem">'
      + escHtml(aiTxt('startHint', '点击下方按钮开始解卦分析')) + '</div>' +
    '<button class="ai-start-btn" onclick="startButtonClicked()">'
      + escHtml(aiTxt('startText', '☯ 开始解卦')) + '</button>' +
    '</div>';
}

export function aiRequestFailureMessage(xhr) {
  var error = {};
  try { error = JSON.parse(xhr.responseText || '{}'); } catch (e) { /* 不展示协议原文。 */ }
  var code = error.code || error.error;
  if (['quota_exceeded', 'insufficient_points', 'insufficient_quota'].includes(code)
      || (typeof error.error === 'string' && /积分(不足|已用完)/.test(error.error))) {
    return '积分不足，请到账户查看可用积分。';
  }
  if (['rate_limited', 'rate_limit_exceeded', 'too_many_requests'].includes(code)) {
    var seconds = Number(error.retryAfter || error.cooldown || (xhr.getResponseHeader && xhr.getResponseHeader('Retry-After')));
    return Number.isFinite(seconds) && seconds > 0
      ? '请求过于频繁，请在 ' + Math.ceil(seconds) + ' 秒后重试。'
      : '请求过于频繁，请稍后重试。';
  }
  return '本次解读未完成。请先到记录中确认保存结果和积分消耗。';
}

export function showAIRequestFailure(xhr, target, retryButton) {
  var partial = target.querySelector('.ai-loading') ? '' : target.innerHTML;
  target.innerHTML = partial + '<div class="ai-error" role="alert">' + escHtml(aiRequestFailureMessage(xhr)) + '</div>'
    + (retryButton ? '<button class="ai-start-btn" onclick="startButtonClicked()">重新生成</button>' : '');
}

export function showLoginPrompt(respEl) {
  if (AIC().loginPrompt) { AIC().loginPrompt(respEl); return; }
  respEl.innerHTML = '<div style="text-align:center;padding:1.5rem 1rem">' +
    '<div style="font-size:1.2rem;margin-bottom:0.5rem">🔒</div>' +
    '<div style="font-size:0.9rem;font-weight:600;color:var(--text);margin-bottom:0.3rem">免费解析次数已用完</div>' +
    '<div style="font-size:0.75rem;color:var(--text-dim);line-height:1.7;margin-bottom:1rem">注册登录后即可使用全部功能<br>游客可免费解析一次；注册登录后每周享 <strong style="color:var(--accent)">10 积分</strong>（北京时间周一零点刷新）</div>' +
    '<div style="display:flex;gap:0.5rem;justify-content:center">' +
      '<a href="javascript:void(0)" onclick="openAuthModal(\'register\')" class="ai-start-btn" style="display:inline-block;text-decoration:none">注册</a>' +
      '<a href="javascript:void(0)" onclick="openAuthModal(\'login\')" class="ai-start-btn" style="display:inline-block;text-decoration:none;background:#fff;color:var(--accent);border:1px solid var(--accent);box-shadow:none">登录</a>' +
    '</div>' +
    '</div>';
}

export function startButtonClicked() {
  // 排盘页在起卦之前也能点开面板（表头那颗按钮），此时还没有卦可解 —— 说一句就回去
  if (!aiHasChart()) { showAIToast(AIC().noChartHint || '先起一卦，再来看解析'); return; }
  if (!aiCanStart()) return;
  var anonUsedKey = AIC().anonUsedKey || '';
  if (!AUTH.isLoggedIn() && anonUsedKey && localStorage.getItem(anonUsedKey)) {
    var resp = document.getElementById('aiResponse');
    showLoginPrompt(resp);
    return;
  }
  if (aiSaved()) {
    showSavedAnalysis();
  } else {
    startAIStream();
  }
}

export function showSavedAnalysis() {
  ensureAIPanelMounted();
  var resp = document.getElementById('aiResponse');
  resp.className = 'ai-response show';
  // 存的正文里带着记账行，切出来显示成小字（老记录没有记账行 → 什么都不显示）
  resp.innerHTML = '<div class="ai-result">' + renderMarkdown(stripTokenTrailer(aiSaved()))
    + pointsHtml(aiSaved()) + '</div>';
  var hdr = document.getElementById('aiPanelTitle');
  if (hdr) hdr.textContent = aiTxt('doneTitle', '☯ 已保存的解析');
  // 显示追问输入栏（页面用 noFollowUp 关掉时不显示）
  showFollowBar();
}

async function startAIStream() {
  abortAIStream();   // 不并发两条流：上面那次还在跑就先掐掉（否则两条流抢同一块屏）
  ensureAIPanelMounted();   // 惰性挂载：直接调 startAIStream 时（没走 aiInlineHost）面板可能还没插

  var resp = document.getElementById('aiResponse');
  resp.className = 'ai-response show';

  try {
    var s = { xhr: null, respDiv: null, aborted: false, timerId: 0, elapsed: 0, seq: ++aiStreamSeq };
    aiStream = s;

    var token = AUTH.getToken();
    var headers = { 'Content-Type':'application/json' };
    if (token) headers['Authorization'] = 'Bearer '+token;

    var xhr = new XMLHttpRequest();
    s.xhr = xhr;
    xhr.open('POST', aiParsePath());
    for (var k in headers) xhr.setRequestHeader(k, headers[k]);

    var fullText = '';
    var failed = false;
    var respDiv = document.createElement('div');
    s.respDiv = respDiv;
    respDiv.className = 'ai-result';
    respDiv.innerHTML = '<div class="ai-loading"><div class="ai-spinner"></div>'
      + '<span class="ai-wait"></span></div>';
    // 文案由页面给，故用 textContent 塞（别让配置里的字能变成标签）
    respDiv.querySelector('.ai-wait').textContent = '正在生成解读…';
    resp.innerHTML = '';
    resp.appendChild(respDiv);

    // 等待秒数走字。**模型不出字的那段时间，屏幕上也该是「活着」的** ——
    // 原来是一个不动的转圈，用户唯一能得到的结论就是「卡住了」（他报的就是这个词）。
    // 这里不设超时门槛：多长算长是模型与网络的事，我们只如实报数，让用户自己决定
    // 要不要收起面板（收起是真取消，见 closeAIPanel）。
    s.timerId = setInterval(function () {
      if (s.aborted) return;
      var w = respDiv.querySelector('.ai-wait');
      if (!w) { clearInterval(s.timerId); s.timerId = 0; return; }
      s.elapsed += 1;
      w.textContent = '正在生成解读…'
        + '（已等 ' + s.elapsed + ' 秒）';
    }, 1000);

    xhr.onprogress = function() {
      if (s.aborted) return;
      // 错误响应不能进入正文、缓存、记录或游客成功标记。
      if (xhr.status < 200 || xhr.status >= 300) return;
      var newText = xhr.responseText.substring(fullText.length);
      if (newText) {
        fullText = xhr.responseText;
        if (s.timerId) { clearInterval(s.timerId); s.timerId = 0; }
        respDiv.innerHTML = renderMarkdown(stripTokenTrailer(fullText)) + pointsHtml(fullText);
        resp.scrollTop = resp.scrollHeight;
      }
    };

    xhr.onerror = xhr.ontimeout = function() {
      failed = true;
      if (s.aborted) return;
      if (fullText) {
        respDiv.innerHTML = renderMarkdown(stripTokenTrailer(fullText)) + pointsHtml(fullText)
          + '<p style="color:#991b1b;font-size:0.75rem;margin-top:0.5rem">⚠ 传输中断，以上为已接收内容</p>';
      } else {
        respDiv.innerHTML = '';
      }
    };

    xhr.onloadend = function() {
      if (s.timerId) { clearInterval(s.timerId); s.timerId = 0; }
      // 被中途收起而掐掉的那次解析：到此为止。**不渲染、不保存、不置游客标记、不写回记录**
      // —— 用户没看见的东西不该扣他的次数（原来这里一路往下跑，正好相反）。
      if (s.aborted) return;
      if (aiStream === s) aiStream = null;
      if (!failed && xhr.status >= 200 && xhr.status < 300 && fullText) showFollowBar();
      var body = document.getElementById('aiPanelBody');
      if (body) setTimeout(function(){ body.scrollTop = body.scrollHeight; }, 100);

      // 非 2xx：先给页面一个机会自己处理（八字那侧要认「游客次数用完，请登录」）。
      // 页面处理了就到这儿为止 —— **不保存、不置「游客已用过」、不渲染正文**。
      if (aiOnRefusal(xhr, respDiv)) return;

      // 401 → 清除错误内容并弹出登录窗口
      if (handleApiUnauthorized(xhr, respDiv)) return;

      if (failed || xhr.status < 200 || xhr.status >= 300 || !fullText) {
        showAIRequestFailure(xhr, respDiv, true);
        return;
      }

      // 正文与记账行一起入库存（见 `withPoints`：记录页也要看得到扣了多少积分）。
      // 老行为是「入库只留正文」—— 那时显示端统一抹尾巴，留着也没用；现在显示端
      // 会把尾巴切出来显示，故存它。（原来这里单独写了一次 lastIndexOf。）
      var analysisText = fullText ? withPoints(fullText) : '';
      var recId = aiRecordId();
      if (analysisText && recId) {
        fetch(AIC().recordsPath + '/' + recId + '/ai', {
          method:'PATCH',
          headers:headers,
          body:JSON.stringify({ analysis: analysisText })
        }).catch(function(){});
      }
      if (fullText) {
        var saved = analysisText || fullText;
        aiSetSaved(saved);
        var anonUsedKey = AIC().anonUsedKey || '';
        if (!AUTH.isLoggedIn() && anonUsedKey) {
          localStorage.setItem(anonUsedKey, '1');
        }
      }
    };

    var payload = aiPayload();
    xhr.send(JSON.stringify(aiBuildBody(aiTopic(), payload)));

  } catch (e) {
    if (e.name !== 'AbortError') {
      console.error('[ai-panel]', e);
      showAIRequestFailure({ status: 0 }, resp, true);
    }
  }
}

// ── 这里原来有一个 `autoStartAI()`：「结果出来后自动开始解读，面板直接打开，
// 不等用户再点一次」。2026-09-25 用户拍板**删掉**：「三个的 ai 解析都不要自动开始了，
// 要点击才开始」—— 排完盘就自动发一次请求、扣一次积分，用户没得选。
//
// 两个调用点（`mhys/index.html`、`liuyao/index.html` 的 `showResultHere()`）已一并删掉；
// 实测全站再无调用者，故函数本身也删了 —— 留着一个没人调的函数，下次改自动行为的人
// 会先看见它、以为它还活着。（**别再按老办法加回来**：要自动开始，先问用户。）
//
// ⚠ 与它不同、**保留**的一条路：八字登录回跳
// （`bazi_ai_panel.js` 里 `select(pending, { autoStart: true })`）。那条路上用户
// 已经点过「解读这一方面」，只是中途被登录弹窗打断，回来接着跑 —— 是「接着做」，
// 不是「替他做决定」。别顺手把它也删了。

// overlay 点击关闭（用 JS 监听避免误触）—— 原先各页各写一份（result.html 那个
// `setTimeout(checkBar)` 定时器，2026-09-25 随页头按钮一起删了），现在搬到面板
// 自己的文件里：面板在哪一页就在哪一页生效，不必每页各写一次。
function bindPanelOverlayClose() {
  var overlay = document.getElementById('aiPanelOverlay');
  if (!overlay || overlay.dataset.bound) return;
  overlay.dataset.bound = '1';
  overlay.addEventListener('click', function(e) {
    if (e.target === overlay) closeAIPanel();
  });
}

// 阶段 4：模块 A 的 state 由模块 B 写入，ESM 的 import 绑定不可赋值，所以给写方一对 setter。

// ── 阶段 4 桥：本模块生成的 HTML 里还是内联 `onclick="xxx()"`，这些名字必须是全局 ──
// `src/web/js/*.js` 是 classic script，顶层函数自动挂 window；搬成 ESM 之后不挂了，
// 内联处理器会抛 `xxx is not defined`（面板按钮点了没反应、控制台一条 pageerror）。
// 死期：阶段 5 把这批 HTML 换成真实事件监听，与 installGlobals 一起删。
if (typeof window !== 'undefined') {
  window.startButtonClicked = startButtonClicked;
  window.toggleAIPanelFold = toggleAIPanelFold;
  window.sendFollowUp = sendFollowUp;
}
