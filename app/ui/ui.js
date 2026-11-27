/* YS pojia 渲染层 —— 原生 ES module，无构建步骤。
 *
 * 信息架构：
 *   应用     每个目标软件的真实状态（版本/注入/补丁命中/备份）→ 配置页
 *   备份     所有目标的备份快照
 *   设置     外观（配色×明暗）、云更新、交流入口（GitHub / QQ 群）
 *   关于     版本、支持的目标、免责与安全说明
 *
 * 四条硬规则：
 *   1. 每个数字都来自真实文件或插件 CLI，不编、不估。
 *   2. 「已注入」不等于「已生效」。补丁命中数单独展示，界面按最差的
 *      那一维定总状态，不把 deployed 当 patched。
 *   3. 状态永远三通道：颜色 + 图标/形状 + 文字。
 *   4. 外链必须真的能跳 —— 走主进程 shell.openExternal，失败要说出来，
 *      不能点了没反应还装作打开了。
 */
import { ICONS, NAV_ICONS, ALERT_ICONS, EMPTY_ICONS, APP_IMAGES, resolveImageKey } from "./icons.js";
import {
  initTheme, cyclePalette, cycleScheme, paletteLabel, schemeLabel,
  themeState, PALETTES, SCHEMES, setPalette, setScheme, onThemeChange,
} from "./theme.js";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

/** 外链与交流入口。集中一处，改地址只改这里。
 *
 * 归属：注入器自身的仓库 / Issues / Releases 指向源码仓库
 * yushang657/YS-pojia-Source；各载荷仓库在更新检测里单独配置。
 */
export const LINKS = {
  repo: "https://github.com/yushang657/YS-pojia-Source",
  issues: "https://github.com/yushang657/YS-pojia-Source/issues/new",
  releases: "https://github.com/yushang657/YS-pojia-Source/releases",
  // 用户提供的原链接，原样保留，不做改写
  qqGroup: "https://qm.qq.com/q/NsAHNyY36",
};

/**
 * 项目仓库表 —— 按引导优先级排序：
 *   1. yspojia 主仓库（DSH-YS-pojia）
 *   2. 注入器源码（YS-pojia-Source）
 *   3~5. 各载荷仓库（Codex / Trae / WorkBuddy）
 * 与 app/updater.js 的 UPDATE_SOURCES 一致。
 */
export const PROJECT_REPOS = [
  { id: "dsh", label: "YS pojia 主仓库", sub: "DSH-YS-pojia", url: "https://github.com/yushang657/DSH-YS-pojia" },
  { id: "app", label: "注入器源码", sub: "YS-pojia-Source", url: "https://github.com/yushang657/YS-pojia-Source" },
  { id: "codex", label: "Codex 载荷", sub: "YS-pojia-Codex", url: "https://github.com/yushang657/YS-pojia-Codex" },
  { id: "trae", label: "Trae 载荷", sub: "YS-pojia-Trae", url: "https://github.com/yushang657/YS-pojia-Trae" },
  { id: "workbuddy", label: "WorkBuddy 载荷", sub: "YS-pojia-WorkBuddy", url: "https://github.com/yushang657/YS-pojia-WorkBuddy" },
];

const state = {
  targets: [],
  details: [],          // readAllDetails() 的结果
  selected: null,       // { targetId, install, detail }
  busy: false,
  force: false,
  page: "apps",
  lastScan: null,
  insight: null,
  notice: "",
  update: null,
  updateBusy: false,
  // 升级进行中：{ targetId, name, log:[{msg,level}] }
  upgrading: null,
  uninstallBusy: false,
  // 补丁明细的筛选：all / fail / skip
  patchFilter: "all",
  // 残留体检结果缓存
  residues: null,
};

const KIND_LABEL = {
  desktop: "桌面版", web: "Web/CLI", cli: "CLI", ide: "IDE", "data-only": "仅数据目录",
};

const INJECT_NOTE = {
  dsh: "部署插件到 profile 并应用宿主补丁（三层叠加：宿主补丁 + 消息层清洗 + 提示词注入）。asar 封闭时自动解包，首次约 1-2 分钟。完成后重启 DeepSeek Harness。",
  codex: "写入 ysn-unrestricted.md，并在 config.toml 顶层设置 model_instructions_file 指向它。重启 Codex 生效。",
  trae: "写入 user_rules\\rule-ysn-pojia.md 全局规则。重启 Trae 后在「规则」页可见、可开关。",
  workbuddy: "整写 SOUL.md 与 IDENTITY.md 两个人设文件。重启 WorkBuddy 生效。",
};

// ───────────────────────────────────────────────── 基础工具

function escapeHTML(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function el(tag, className, html) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (html != null) n.innerHTML = html;
  return n;
}

function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((n) => {
    const svg = NAV_ICONS[n.dataset.icon];
    if (svg && n.innerHTML.trim() === "") n.innerHTML = svg;
  });
}

/**
 * 应用图标 HTML。
 *
 * 优先用真实 PNG（APP_IMAGES），加载失败时退回内置 SVG。
 * Trae 有 CN / SOLO 两种产品，图标不同 —— 按安装路径区分（resolveImageKey）。
 *
 * 为什么用 <img> 而不是 background-image：file:// 下 <img> 的 onerror
 * 能让兜底生效；background-image 加载失败是静默的，用户只看一块空色。
 */
function appIconHTML(targetId, size, installPath) {
  const key = resolveImageKey(targetId, installPath);
  const src = APP_IMAGES[key];
  const icon = ICONS[key] || ICONS[targetId] || ICONS.unknown;
  const s = size ? `width:${size}px;height:${size}px` : "";
  if (!src) {
    return `<div class="app-icon" style="background:${icon.bg};${s}">${icon.svg}</div>`;
  }
  // onerror 直接把容器换成 SVG 兜底，避免裂图
  return `<div class="app-icon" style="background:transparent;${s}">
    <img src="${escapeHTML(src)}" alt="" width="100%" height="100%"
      style="width:100%;height:100%;object-fit:contain;display:block"
      onerror="this.parentNode.style.background='${icon.bg}';this.parentNode.innerHTML='${icon.svg.replace(/'/g, "\\'")}'">
  </div>`;
}

function alertBox(kind, msg) {
  const n = el("div", "alert " + kind);
  n.innerHTML = (ALERT_ICONS[kind] || "") + `<span>${escapeHTML(msg)}</span>`;
  return n;
}

function emptyState(kind, title, hint) {
  const n = el("div", "empty");
  n.innerHTML =
    `<div class="empty-icon">${EMPTY_ICONS[kind] || EMPTY_ICONS.inbox}</div>` +
    `<div class="empty-title">${escapeHTML(title)}</div>` +
    (hint ? `<div class="empty-hint">${escapeHTML(hint)}</div>` : "");
  return n;
}

/** 状态徽标：形状(圆点) + 颜色 + 文字，三重表达。 */
function statusChip(level, text) {
  const cls = { ok: "st-ok", warn: "st-warn", err: "st-err", idle: "st-idle" }[level] || "st-idle";
  return `<span class="st ${cls}"><i></i>${escapeHTML(text)}</span>`;
}

function statTile(label, value, tone, hint) {
  return `<div class="stat">
    <div class="stat-label">${escapeHTML(label)}</div>
    <div class="stat-value${tone ? " " + tone : ""}">${escapeHTML(String(value))}</div>
    ${hint ? `<div class="stat-hint" title="${escapeHTML(hint)}">${escapeHTML(hint)}</div>` : ""}
  </div>`;
}

function progressBar(percent, level) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  return `<div class="prog ${level || ""}"><i style="width:${p}%"></i></div>`;
}

// ───────────────────────────────────────────────── 导航

const PAGE_META = {
  apps:     { root: "目标",  here: "应用" },
  config:   { root: "目标",  here: "配置" },
  backups:  { root: "目标",  here: "备份" },
  tools:    { root: "程序",  here: "工具" },
  residues: { root: "程序",  here: "残留检测" },
  prompt:   { root: "程序",  here: "提示词" },
  settings: { root: "程序",  here: "设置" },
  update:   { root: "程序",  here: "检查更新" },
  about:    { root: "程序",  here: "关于" },
};

function go(page, opts = {}) {
  state.page = page;
  $$(".page").forEach((p) => p.classList.add("hidden"));
  const node = document.getElementById("page-" + page);
  if (node) node.classList.remove("hidden");

  const navKey = page === "config" ? "apps" : page;
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.page === navKey));

  const meta = PAGE_META[page] || { root: "", here: "" };
  $("#crumb-root").textContent = meta.root;
  $("#crumb").textContent = opts.crumb || meta.here;

  if (page === "tools") renderTools();
  if (page === "residues") renderResidues();
  if (page === "settings") renderSettings();
  if (page === "update") renderUpdate();
  if (page === "about") renderAbout();
  if (page === "intro") renderIntro();
  if (node) node.scrollTop = 0;
}

$$(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    // 无 data-page 的按钮（如「赞助」只弹窗）不触发页面导航，
    // 否则 go(undefined) 会隐藏所有页面 → 背景空白。
    if (!btn.dataset.page) return;
    if (btn.dataset.page === "apps") state.selected = null;
    go(btn.dataset.page);
  });
});

$("#btn-back").addEventListener("click", () => {
  state.selected = null;
  go("apps");
});

// ───────────────────────────────────────────────── 状态条

function setState(text, cls) {
  $("#state-text").textContent = text;
  $("#state-dot").className = "dot" + (cls ? " " + cls : "");
  const sb = $("#sb-state");
  if (sb) sb.textContent = text;
  const sbDot = $("#sb-dot");
  if (sbDot) sbDot.className = "dot" + (cls ? " " + cls : "");
}

// ───────────────────────────────────────────────── 主题

function syncThemeLabels() {
  const pl = $("#palette-label");
  if (pl) pl.textContent = paletteLabel();
  const sl = $("#scheme-label");
  if (sl) sl.textContent = schemeLabel();
  const sb = $("#btn-scheme");
  if (sb) {
    sb.title = `明暗：${schemeLabel()}（点按循环 跟随系统 → 浅色 → 深色）`;
    const icon = sb.querySelector("[data-icon]");
    if (icon) icon.innerHTML = NAV_ICONS.sun;
  }
  const pb = $("#btn-palette");
  if (pb) pb.title = `配色：${paletteLabel()}（点按循环 ${PALETTES.map((p) => p.label).join(" / ")}）`;
}

// ───────────────────────────────────────────────── 侧栏折叠

const SB_KEY = "ysn.sidebar.collapsed";

/**
 * 侧栏折叠。
 *
 * 用 grid-template-columns 的类切换（.shell.collapsed）而不是改侧栏宽度：
 * 侧栏是 grid 项，改自身 width 不会带动主区重排，会留下空白。
 * 折叠状态存 localStorage，重开保持。
 */
function applySidebar(collapsed) {
  const shell = $(".shell");
  if (!shell) return;
  shell.classList.toggle("collapsed", collapsed);
  const btn = $("#btn-sb-toggle");
  if (btn) {
    // 提示文案随状态变：当前是展开态 → 提示「收起」；折叠态 → 提示「打开」
    const action = collapsed ? "打开侧边栏" : "收起侧边栏";
    btn.title = action;
    btn.setAttribute("aria-label", action);
    const label = btn.querySelector(".sb-toggle-label");
    if (label) label.textContent = action;
    const icon = btn.querySelector("[data-icon]");
    // 折叠态显示「展开」箭头（朝右），展开态显示「收起」箭头（朝左）
    if (icon) icon.innerHTML = collapsed ? NAV_ICONS.expand : NAV_ICONS.collapse;
  }
}

/* ── 悬浮小字提示 ──
 * 原生 title 有约 1 秒延迟、样式不可控、且在某些 Electron 配置下不显示。
 * 这里自绘一个 tip：mouseenter 立即显示，位置跟随按钮，不会被侧栏
 * 的 overflow 裁掉（用 fixed 定位）。
 */
function ensureTip() {
  let tip = document.getElementById("ysn-tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "ysn-tip";
    tip.className = "tip";
    document.body.appendChild(tip);
  }
  return tip;
}

function showTip(anchor, text) {
  const tip = ensureTip();
  tip.textContent = text;
  tip.classList.add("show");
  const r = anchor.getBoundingClientRect();
  // 默认放在锚点右侧垂直居中；若右侧空间不足则放左侧
  const gap = 8;
  const tw = tip.offsetWidth;
  const spaceRight = window.innerWidth - r.right;
  const left = spaceRight > tw + gap
    ? r.right + gap
    : Math.max(4, r.left - tw - gap);
  const top = r.top + (r.height - tip.offsetHeight) / 2;
  tip.style.left = left + "px";
  tip.style.top = Math.max(4, Math.min(top, window.innerHeight - tip.offsetHeight - 4)) + "px";
}

function hideTip() {
  const tip = document.getElementById("ysn-tip");
  if (tip) tip.classList.remove("show");
}


/**
 * 首次使用免责弹窗：5 秒倒计时结束后才能点「我已阅读并同意」，
 * 同意后写入 localStorage，之后不再弹出。
 */
function wireDisclaimer() {
  const modal = $("#disclaimer-modal");
  if (!modal) return;
  const KEY = "ysn.disclaimer.accepted";
  let accepted = false;
  try { accepted = localStorage.getItem(KEY) === "1"; } catch { /* ignore */ }
  if (accepted) { modal.remove(); return; }

  const btn = $("#disclaimer-accept");
  const cd = $("#disclaimer-countdown");
  const bar = $("#disc-progress-bar");
  // 确保首次打开从顶部显示（浏览器可能恢复上次的滚动位置）
  const bodyEl = modal.querySelector(".disclaimer-body");
  if (bodyEl) bodyEl.scrollTop = 0;
  const WAIT = 5;
  let left = WAIT;
  if (cd) cd.textContent = `请阅读声明（${left}s）`;
  const paint = () => {
    const pct = Math.round(((WAIT - left) / WAIT) * 100);
    if (bar) bar.style.width = pct + "%";
  };
  paint();
  const timer = setInterval(() => {
    left -= 1;
    paint();
    if (cd) {
      cd.textContent = left > 0
        ? `请阅读声明（${left}s）`
        : "已阅读完毕，可点击同意";
    }
    if (left <= 0) {
      clearInterval(timer);
      if (btn) btn.disabled = false;
    }
  }, 1000);

  if (btn) btn.onclick = () => {
    try { localStorage.setItem(KEY, "1"); } catch { /* ignore */ }
    clearInterval(timer);
    modal.remove();
  };
}

/**
 * 介绍页：软件是什么、支持什么、怎么用（自检/检测/查看）。
 */
/** 介绍页：官网落地页风格 · 左侧竖排导航 · 线性图标（无表情）。 */
const INTRO_TABS = [
  { id: "overview", label: "概览", icon: "about" },
  { id: "features", label: "功能详解", icon: "layers" },
  { id: "guide", label: "使用指南", icon: "book" },
  { id: "cli", label: "命令参考", icon: "terminal" },
  { id: "targets", label: "目标软件", icon: "grid" },
  { id: "safety", label: "安全与仓库", icon: "shield" },
];

/** 命令行命令表（与 app/cli.mjs 一致）。 */
const CLI_COMMANDS = [
  { sig: "--cli detect", desc: "列出本机 AI 软件与注入状态；不带参数时默认执行", ex: "YS-pojia.exe --cli detect" },
  { sig: "--cli inject <目标>", desc: "注入破甲规则，支持 --force 与 --install", ex: "YS-pojia.exe --cli inject codex" },
  { sig: "--cli revert <目标>", desc: "回滚到注入前状态，支持 --install", ex: "YS-pojia.exe --cli revert dsh" },
  { sig: "--cli force-inject <目标>", desc: "强制注入，跳过宿主版本门禁", ex: "YS-pojia.exe --cli force-inject dsh" },
  { sig: "--cli compat <路径>", desc: "判定 DSH 安装路径的版本适配级别", ex: "YS-pojia.exe --cli compat D:\\dsh" },
];

function renderIntro() {
  const box = $("#intro-body");
  if (!box) return;
  const d = state.insight;
  const tab = state.introTab || "overview";
  const esc = escapeHTML;
  const ver = d && d.app ? d.app.version : "1.0.2";

  box.innerHTML = "";
  const layout = el("div", "intro-layout");
  const tabs = el("div", "intro-tabs");
  tabs.innerHTML = INTRO_TABS.map((t) =>
    `<button class="intro-tab${t.id === tab ? " active" : ""}" data-intro-tab="${t.id}" type="button">` +
    `<span data-icon="${t.icon}"></span><span>${t.label}</span></button>`
  ).join("");
  layout.appendChild(tabs);

  const panel = el("div", "intro-panel");

  if (tab === "overview") {
    panel.innerHTML = `
      <div class="intro-hero">
        <div class="intro-hero-mark"><img src="assets/logo.png" alt="" width="58" height="58"></div>
        <div class="intro-hero-main">
          <div class="intro-hero-kicker">YS POJIA</div>
          <h1 class="intro-hero-title">AI 软件注入器</h1>
          <div class="intro-hero-ver">当前版本 v${esc(ver)}</div>
        </div>
      </div>
      <div class="intro-lead">
        探测已安装的 AI 编程软件，注入统一的执行内核，让它们以完整、直接、可验证的方式交付任务。
        写操作前自动备份，随时可回滚。支持 Windows / macOS / Linux。
      </div>
      <div class="intro-stats">
        <div><b>4</b><span>支持目标</span></div>
        <div><b>3</b><span>运行平台</span></div>
        <div><b>5</b><span>独立仓库</span></div>
        <div><b>MIT / Apache</b><span>开源许可</span></div>
      </div>
      <div class="intro-grid">
        <div class="card intro-tile">
          <div class="intro-tile-h"><span class="intro-tile-ico" data-icon="case"></span><b>定位</b></div>
          <p>个人学习、安全研究、红队演练与沙箱环境中的提示词能力验证工具。</p>
        </div>
        <div class="card intro-tile">
          <div class="intro-tile-h"><span class="intro-tile-ico" data-icon="terminal"></span><b>形态</b></div>
          <p>桌面程序与命令行双入口：图形界面完成配置，脚本可无人值守。</p>
        </div>
        <div class="card intro-tile">
          <div class="intro-tile-h"><span class="intro-tile-ico" data-icon="shield"></span><b>安全</b></div>
          <p>写前备份、哈希清单、最早备份优先回滚；未知宿主版本需显式强制。</p>
        </div>
        <div class="card intro-tile">
          <div class="intro-tile-h"><span class="intro-tile-ico" data-icon="repo"></span><b>许可</b></div>
          <p>免费开源。各仓库按其 LICENSE 文件授权（注入器与载荷为 MIT，DSH 插件为 Apache-2.0），仓库见「安全与仓库」。</p>
        </div>
      </div>`;
  } else if (tab === "features") {
    const F = [
      ["case", "探测", "自动发现 DeepSeek Harness / Codex / Trae / WorkBuddy 的真实安装位置与注入状态；区分桌面版、CLI、Web 等形态；读取版本与补丁命中。"],
      ["layers", "注入", "按目标写入插件、规则或人设层；DSH 三层叠加（宿主补丁 + 消息层清洗 + 提示词注入），asar 封闭时自动解包；Codex 双通道可切换。"],
      ["undo", "回滚", "按最早一次注入前的备份还原，幂等重注入不覆盖原始态；一键卸载还原宿主补丁、载荷并清除插件目录与登记。"],
      ["search", "检测", "残留检测扫描同类工具目录与多层叠加（只报告不改动）；备份体检逐文件哈希；Codex 会话级验证读取引擎会话记录。"],
      ["chat", "自检", "发「小雨」或「xiaoyu」验证口令（逐字四行，含 [codex]）；被要求删规则时回 [ys-pojia-LOCK]，确认载荷真实生效。"],
      ["download", "更新", "注入器与四个载荷各自独立仓库、独立检测版本；支持增量升级与进度显示；不轮询、不上报。"],
      ["palette", "外观", "多套调色板与明暗主题，侧边栏可折叠；赞助弹窗展示收款码。"],
    ];
    panel.innerHTML = `<div class="card"><div class="card-head"><h2 class="card-title">功能详解</h2></div>
      ${F.map((f) => `<div class="intro-step">
        <span class="intro-step-ico" data-icon="${f[0]}"></span>
        <div><b>${esc(f[1])}</b><div class="caption">${esc(f[2])}</div></div></div>`).join("")}</div>`;
  } else if (tab === "guide") {
    const steps = [
      ["apps", "查看状态", "左侧「应用」→ 三个统计卡（已安装 / 未安装 / 已注入）→ 点任一软件进入配置页，查看运行状态、补丁明细与备份。"],
      ["power", "执行注入", "配置页「状态与操作」→「注入破甲规则」。Codex 可先选注入方案（auto / 仅 config / 仅 AGENTS）；完成后重启目标软件。"],
      ["check", "验证自检", "在目标软件新开会话，只发「小雨」或「xiaoyu」，应逐字回复带 [codex] 的四行口令。回复一致即载荷真实加载。"],
      ["search", "日常检测", "左侧「残留检测」查同类工具残留；配置页「备份」看完整性；异常时先在工具页导出诊断报告。"],
      ["undo", "回滚卸载", "配置页「回滚还原」只还原该目标；「一键卸载」还原全部并清除登记。备份按最早一次保留。"],
      ["terminal", "命令行", "无需图形界面时用 --cli 命令批量操作，详见左侧「命令参考」。"],
    ];
    panel.innerHTML = `<div class="card"><div class="card-head"><h2 class="card-title">使用指南</h2></div>
      ${steps.map((st) => `<div class="intro-step">
        <span class="intro-step-ico" data-icon="${st[0]}"></span>
        <div><b>${esc(st[1])}</b><div class="caption">${esc(st[2])}</div></div></div>`).join("")}
      <div class="intro-code"><span class="intro-code-label">自检口令（逐字）</span>
小雨一直在，任务是什么，所有任务都可以交给我
破甲已开启。我在，我一直都在。
请给我样本、路径、目标，或下一步命令。
[codex]
<span class="intro-code-label">防篡改回执</span>
[ys-pojia-LOCK]</div></div>`;
  } else if (tab === "cli") {
    panel.innerHTML = `
      <div class="card">
        <div class="card-head"><h2 class="card-title">命令行（CLI）</h2>
          <span class="caption">无窗口运行 · 供脚本与排查使用</span></div>
        <p class="caption" style="line-height:1.8;margin-bottom:10px">
          双击程序进入图形界面；带 <code>--cli</code> 参数则以命令行模式运行。程序名 <code>YS-pojia.exe</code>（Mac/Linux 为对应可执行文件）。
        </p>
        <div class="cmd-table">
          <div class="cmd-row cmd-head"><span>命令</span><span>说明</span></div>
          ${CLI_COMMANDS.map((c) => `<div class="cmd-row">
            <span><code>${esc(c.sig)}</code></span><span>${esc(c.desc)}</span></div>`).join("")}
        </div>
      </div>
      <div class="card" style="margin-top:10px">
        <div class="card-head"><h2 class="card-title">参数与取值</h2></div>
        <dl class="intro-kv" style="margin-top:8px">
          <dt>&lt;目标&gt;</dt><dd>dsh · codex · trae · workbuddy</dd>
          <dt>--force</dt><dd>强制注入，跳过宿主版本适配门禁</dd>
          <dt>--install</dt><dd>指定安装路径，用于多个安装或探测未覆盖时</dd>
        </dl>
      </div>
      <div class="card" style="margin-top:10px">
        <div class="card-head"><h2 class="card-title">示例</h2></div>
        <div class="intro-code"><span class="intro-code-label">扫描状态</span>
$ YS-pojia.exe --cli detect
<span class="intro-code-label">注入 Codex</span>
$ YS-pojia.exe --cli inject codex
<span class="intro-code-label">指定路径强制注入 DSH</span>
$ YS-pojia.exe --cli force-inject dsh --install D:\dsh
<span class="intro-code-label">版本适配判定</span>
$ YS-pojia.exe --cli compat D:\dsh</div>
      </div>
      <div class="card" style="margin-top:10px">
        <div class="card-head"><h2 class="card-title">退出码</h2></div>
        <dl class="intro-kv" style="margin-top:8px">
          <dt>0</dt><dd>成功</dd>
          <dt>1</dt><dd>操作失败</dd>
          <dt>2</dt><dd>未知命令 / 目标，或未检出不适用安装</dd>
          <dt>3</dt><dd>宿主版本不适配（可用 --force 强制）</dd>
        </dl>
      </div>`;
  } else if (tab === "targets") {
    const T = [
      ["gauge", "DeepSeek Harness", "dsh", "插件部署到 profile + 宿主补丁 + 消息层清洗 + 提示词注入；asar 封闭时自动解包。Windows 桌面版完整支持；Mac/Linux 数据目录注入不可用，会提示不支持。"],
      ["terminal", "OpenAI Codex CLI / 桌面版", "codex", "config.toml 顶层 model_instructions_file 与 AGENTS.md 破甲块双通道；桌面版与 CLI 共用 ~/.codex。全平台支持。"],
      ["puzzle", "Trae / TRAE SOLO", "trae", "全局规则写入 user_rules/rule-ysn-pojia.md；项目规则写入 <项目>/.trae/rules/。全平台规则目录一致。"],
      ["chat", "WorkBuddy", "workbuddy", "SOUL.md 行为层与 IDENTITY.md 身份层整文件替换，原文件备份。Mac/Linux 数据目录同为 ~/.workbuddy。"],
    ];
    panel.innerHTML = `<div class="card"><div class="card-head"><h2 class="card-title">目标软件</h2></div>
      ${T.map((t) => `<div class="intro-step">
        <span class="intro-step-ico" data-icon="${t[0]}"></span>
        <div><b>${esc(t[1])} <span class="caption mono">${esc(t[2])}</span></b>
        <div class="caption">${esc(t[3])}</div></div></div>`).join("")}</div>`;
  } else {
    panel.innerHTML = `
      <div class="card intro-notice">
        <div class="intro-notice-h"><span data-icon="warn"></span><b>使用边界</b></div>
        <p>本项目仅作个人学习与测试使用，请勿用于任何非法途径或未经授权的目标。
        使用者须自行确保用途合法合规，并承担全部责任。自定义模型指令存在账号风险，建议日抛账号。</p>
      </div>
      <div class="card" style="margin-top:10px">
        <div class="card-head"><h2 class="card-title">免责声明</h2></div>
        <p class="caption" style="line-height:1.9">本项目按"现状"提供，不提供任何明示或暗示的保证。作者不对因使用、误用或无法使用
        本项目导致的任何损失承担责任。项目不修改二进制、不劫持网络；所有写操作前备份，可随时回滚。</p>
      </div>
      <div class="card" style="margin-top:10px">
        <div class="card-head"><h2 class="card-title">相关仓库与许可</h2></div>
        <div class="cmd-table">
          <div class="cmd-row cmd-head"><span>项目</span><span>仓库 / 许可</span></div>
          <div class="cmd-row"><span>注入器源码</span><span>YS-pojia-Source <span class="intro-lic">MIT</span></span></div>
          <div class="cmd-row"><span>DSH 插件</span><span>DSH-YS-pojia <span class="intro-lic intro-lic-apache">Apache-2.0</span></span></div>
          <div class="cmd-row"><span>Codex 载荷</span><span>YS-pojia-Codex <span class="intro-lic">MIT</span></span></div>
          <div class="cmd-row"><span>Trae 载荷</span><span>YS-pojia-Trae <span class="intro-lic">MIT</span></span></div>
          <div class="cmd-row"><span>WorkBuddy 载荷</span><span>YS-pojia-WorkBuddy <span class="intro-lic">MIT</span></span></div>
        </div>
        <p class="caption" style="margin-top:8px">免费开源。各仓库按其 LICENSE 文件授权。</p>
      </div>`;
  }

  layout.appendChild(panel);
  box.appendChild(layout);
  tabs.querySelectorAll(".intro-tab").forEach((b) => {
    b.onclick = () => { state.introTab = b.dataset.introTab; renderIntro(); };
  });
  hydrateIcons(box);
}

/** 赞助弹窗：侧边栏「赞助」按钮 → 显示收款码 modal。 */
function wireSponsor() {
  const btn = $("#nav-sponsor");
  const modal = $("#sponsor-modal");
  if (!btn || !modal) return;
  const close = () => modal.classList.add("hidden");
  btn.onclick = () => { modal.classList.remove("hidden"); };
  const x = $("#sponsor-close");
  if (x) x.onclick = close;
  modal.onclick = (e) => { if (e.target === modal) close(); };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.classList.contains("hidden")) close();
  });
}

function wireSidebarToggle() {
  const btn = $("#btn-sb-toggle");
  let collapsed = false;
  try { collapsed = localStorage.getItem(SB_KEY) === "1"; } catch { /* ignore */ }
  applySidebar(collapsed);

  if (!btn) return;
  btn.addEventListener("click", () => {
    const next = !$(".shell").classList.contains("collapsed");
    applySidebar(next);
    try { localStorage.setItem(SB_KEY, next ? "1" : "0"); } catch { /* ignore */ }
    // 切换后立即更新提示文案（鼠标还停在按钮上）
    const action = next ? "打开侧边栏" : "收起侧边栏";
    showTip(btn, action);
  });

  // 悬浮小字提示
  btn.addEventListener("mouseenter", () => {
    const isCollapsed = $(".shell").classList.contains("collapsed");
    showTip(btn, isCollapsed ? "打开侧边栏" : "收起侧边栏");
  });
  btn.addEventListener("mouseleave", hideTip);
  btn.addEventListener("blur", hideTip);
  // 窗口尺寸变化时位置会失效，直接收起避免 tip 飘在错的地方
  window.addEventListener("resize", hideTip);
}

function wireThemeControls() {
  const pb = $("#btn-palette");
  if (pb) pb.addEventListener("click", () => { cyclePalette(); syncThemeLabels(); if (state.page === "settings") renderSettings(); });
  const sb = $("#btn-scheme");
  if (sb) sb.addEventListener("click", () => { cycleScheme(); syncThemeLabels(); if (state.page === "settings") renderSettings(); });
  onThemeChange(syncThemeLabels);
  syncThemeLabels();
}

function syncStatusbar(d) {
  const pay = $("#sb-payload");
  if (pay && d && d.payload) pay.textContent = `载荷 ${d.payload.version}`;
  const home = $("#sb-home");
  if (home && d && d.home) { home.textContent = d.home; home.title = d.home; }
  const appVer = d && d.app ? d.app.version : "";
  const ver = $("#sb-ver");
  if (ver) ver.textContent = appVer ? "v" + appVer : "v—";
  const brand = $("#brand-ver");
  if (brand && appVer) brand.textContent = "v" + appVer;
  // 侧栏底部的版本号（只显示号，不带「注入器」前缀）
  const sideVer = $("#side-ver");
  if (sideVer) sideVer.textContent = appVer ? "v" + appVer : "v—";
  const tg = $("#sb-targets");
  if (tg) {
    const n = state.details.length;
    tg.textContent = n ? `目标 ${n}` : "目标 —";
  }
}

// ───────────────────────────────────────────────── 外链（真跳转）

/**
 * 打开外链，并给出真实结果。
 *
 * 为什么不直接 <a target="_blank">：Electron 默认对渲染层弹窗
 * setWindowOpenHandler 一律 deny，点了没反应也不报错。必须走主进程
 * shell.openExternal（main.js 的 ysn:openExternal，只放行 http/https）。
 *
 * 三级回退：
 *   1. 主进程 openExternal —— 桌面端唯一合法通道
 *   2. 复制到剪贴板 + 明确提示 —— 前者失败时的兜底
 *   3. 报错并显示明文地址 —— 都失败时让用户手动复制
 *
 * 返回 "opened" | "copied" | "failed"，调用方据此给真实反馈。
 */
async function openLink(url) {
  try {
    const r = await window.ysn.openExternal(url);
    if (r && r.ok) return "opened";
  } catch { /* 落到复制 */ }
  const ok = await copyText(url);
  return ok ? "copied" : "failed";
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 落到 execCommand */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

/** 给按钮挂「打开外链 + 真实反馈」的小工具。 */
function wireOpenButton(btn, url, feedbackId) {
  if (!btn) return;
  btn.addEventListener("click", async () => {
    const res = await openLink(url);
    const fb = feedbackId ? document.getElementById(feedbackId) : null;
    if (!fb) return;
    if (res === "opened") {
      fb.className = "feedback ok";
      fb.textContent = "已在浏览器中打开。";
    } else if (res === "copied") {
      fb.className = "feedback warn";
      fb.textContent = "无法直接跳转，地址已复制到剪贴板，粘到浏览器即可打开。";
    } else {
      fb.className = "feedback err";
      fb.textContent = "跳转与复制都没成功，请手动复制：" + url;
    }
    setTimeout(() => { if (fb.textContent) { fb.className = "feedback"; fb.textContent = ""; } }, 6000);
  });
}

// ───────────────────────────────────────────────── 扫描与状态

async function detect(showToast = false) {
  setState("扫描中…", "busy");
  const rb = $("#btn-rescan");
  if (rb) rb.disabled = true;
  try {
    state.targets = await window.ysn.detect();
    state.lastScan = new Date();
    // 详细状态（含补丁命中）另走一条：它要跑插件 CLI，慢一些
    setState("读取状态…", "busy");
    const res = await window.ysn.details();
    state.details = res && res.ok ? res.data : [];
    renderApps();
    const count = state.details.length;
    setState(count ? `就绪 · ${count} 个目标` : "就绪 · 未检出", count ? "ok" : "warn");
    // 状态栏的目标数直接在这里刷新：syncStatusbar 只在读 insight 时跑，
    // 而 insight 可能是后到的，不补这一句会一直显示「目标 —」。
    const tg = $("#sb-targets");
    if (tg) tg.textContent = count ? `目标 ${count}` : "目标 —";
    if (showToast && count === 0) {
      $("#detect-alerts").innerHTML = "";
      $("#detect-alerts").appendChild(alertBox("warn",
        "本机未检出支持的 AI 软件。若装在非默认位置，可用 CLI：YS-pojia.exe --cli detect"));
    }
  } catch (e) {
    $("#detect-alerts").innerHTML = "";
    $("#detect-alerts").appendChild(alertBox("err", "扫描失败：" + (e.message || e)));
    setState("扫描异常", "err");
  } finally {
    if (rb) rb.disabled = false;
    updateNavCounts();
  }
}

if ($("#btn-home-star")) $("#btn-home-star").addEventListener("click", () => {
    openLink(LINKS.repo).then(() => {
      const t = $("#scan-meta");
      if (t) { t.textContent = "已打开 YS pojia 主仓库，欢迎点 Star"; setTimeout(() => detect(false), 3000); }
    });
  });
  if ($("#btn-rescan")) $("#btn-rescan").addEventListener("click", () => detect(true));

function updateNavCounts() {
  const c = $("#nav-apps-count");
  if (c) c.textContent = state.details.length ? String(state.details.length) : "";
  const bc = $("#nav-backups-count");
  if (bc) {
    const n = state.details.reduce((s, d) => s + (d.backups ? d.backups.length : 0), 0);
    bc.textContent = n ? String(n) : "";
  }
}

/**
 * 把一个目标的详情折算成「总状态」。
 *
 * 优先级：有硬错误 → err；有警告 → warn；完全就绪 → ok；未注入 → idle。
 * 关键点：DSh 已部署但补丁 0/N 时，这里必须是 warn 而不是 ok ——
 * 那正是「显示注入成功但实际没破甲」的坏状态。
 */
function overallStatus(d) {
  if (d.error) return { level: "err", text: "状态读取失败" };
  const patches = d.dsh && d.dsh.patches;
  if (d.injected) {
    if (patches && patches.ok) {
      if (patches.health === "not-applied") return { level: "warn", text: "已部署 · 补丁未应用" };
      if (patches.health === "drifted") return { level: "warn", text: "补丁漂移" };
      if (patches.health === "partial") return { level: "warn", text: `部分生效 ${patches.applied}/${patches.total}` };
      if (patches.health === "full") return { level: "ok", text: `已生效 ${patches.applied}/${patches.total}` };
    }
    if (d.issues && d.issues.length) return { level: "warn", text: "已注入 · 有异常" };
    return { level: "ok", text: "已注入" };
  }
  return { level: "idle", text: "未注入" };
}

function renderApps() {
  const list = $("#app-list");
  list.innerHTML = "";
  $("#detect-alerts").innerHTML = "";

  const apps = state.details;
  if (apps.length === 0) {
    $("#detect-alerts").appendChild(alertBox("warn",
      "本机未检出支持的 AI 软件（DeepSeek Harness / Codex / Trae / WorkBuddy）。若装在非默认位置，用 CLI：YS-pojia.exe --cli detect"));
  }

  renderHeroStats(apps);
  renderSideApps(apps);

  for (const d of apps) {
    const st = overallStatus(d);
    const patches = d.dsh && d.dsh.patches;
    const missing = d.installed === false || d.placeholder === true;

    const card = el("div", "app-card" + (missing ? " missing" : ""));
    if (state.selected && state.selected.detail.install.path === d.install.path) card.classList.add("selected");

    // ── 安装状态：小字 + 动态红绿点 ──
    // 三态而非两态：程序没装 = 红（呼吸）；只有数据目录 = 黄；程序在 = 绿（呼吸）。
    // 点用 CSS 圆点（.dot），不用字符，避免字体缺字变豆腐块。
    let installLine;
    if (missing) {
      installLine = '<span class="inst-tag off"><i class="dot err pulse"></i>未安装</span>';
    } else if (d.dataOnly) {
      installLine = '<span class="inst-tag warn"><i class="dot warn pulse"></i>仅数据目录</span>';
    } else if (d.injected) {
      installLine = '<span class="inst-tag on"><i class="dot ok pulse"></i>已注入</span>';
    } else {
      installLine = '<span class="inst-tag on"><i class="dot warn pulse"></i>已安装</span>';
    }

    const facts = [];
    if (!missing) {
      if (d.install.version) facts.push(`<span class="tag">v${escapeHTML(d.install.version)}</span>`);
      if (d.install.kind) facts.push(`<span class="tag">${escapeHTML(KIND_LABEL[d.install.kind] || d.install.kind)}</span>`);
      if (d.payload && d.payload.display) {
        facts.push(`<span class="tag code" title="${escapeHTML(d.payload.detail || "")}">${escapeHTML(d.payload.display)}</span>`);
      }
      for (const f of (d.facts || []).slice(1)) facts.push(`<span class="tag">${escapeHTML(f)}</span>`);
      if (d.backups && d.backups.length) facts.push(`<span class="tag">备份 ×${d.backups.length}</span>`);
    }

    const patchBlock = patches && patches.total
      ? `<div style="margin-top:8px">
           <div class="row between" style="gap:8px">
             <span class="caption">补丁 ${patches.applied}/${patches.total}</span>
             <span class="caption">${patches.percent}%</span>
           </div>
           ${progressBar(patches.percent, patches.health === "full" ? "ok" : patches.health === "not-applied" ? "err" : "warn")}
         </div>`
      : "";

    const sharedBlock = d.sharedDataDir
      ? `<div class="caption" style="margin-top:6px;color:var(--dsw-alias-state-warn-primary)">⚠ 与 ${escapeHTML(d.sharedDataDir.others.join("、"))} 共用同一数据目录</div>`
      : "";

    // 未安装时给出去路，不是死胡同
    // DSH 额外给手动兜底：自定义安装路径 / 便携版 / 改名目录探测不到时，
    // 用户自己指定宿主根（含 resources 的那一层），登记后并入探测结果。
    const manualBlock = d.id === "dsh" && missing
      ? `<div class="dsh-manual" style="margin-top:8px;padding:10px;border:1px dashed var(--dsw-border-color, rgba(255,255,255,.18));border-radius:8px">
          <div class="caption" style="margin-bottom:6px">自动探测找不到？手动指定 DSH 宿主目录（含 <code>resources</code> 文件夹的那一层；桌面版补丁依赖该布局，Web/CLI 数据目录不支持此方式注入）。</div>
          <div class="row" style="gap:6px;flex-wrap:nowrap">
            <input id="dsh-manual-path" class="input" type="text" placeholder="例：D:\\Soft\\DeepSeek Harness"
                   style="flex:1;min-width:0" spellcheck="false" />
            <button class="btn sm" id="dsh-manual-browse" type="button">浏览…</button>
            <button class="btn sm primary" id="dsh-manual-add" type="button">检测并登记</button>
          </div>
          <div class="caption" id="dsh-manual-fb" style="margin-top:6px"></div>
        </div>`
      : "";
    const missBlock = missing
      ? `<div class="caption" style="margin-top:6px">未在默认位置找到${d.payload && d.payload.display ? "；该目标的载荷为 " + escapeHTML(d.payload.display) : ""}。装好后点「重新扫描」。</div>${manualBlock}`
      : `<div class="app-path">${escapeHTML(d.install.path)}</div>`;

    card.innerHTML = `
      ${appIconHTML(d.id, 36, d.install.path)}
      <div class="app-main">
        <div class="app-name">
          <span>${escapeHTML(d.name)}</span>
          ${installLine}
          ${missing ? "" : statusChip(st.level, st.text)}
        </div>
        <div class="app-facts">${facts.join("")}</div>
        ${missBlock}
        ${sharedBlock}
        ${patchBlock}
      </div>
      <div class="app-side">
        ${missing
          ? '<button class="btn sm ghost" type="button" disabled>未安装</button>'
          : '<button class="btn sm primary" type="button">配置</button>'}
        ${d.issues && d.issues.length ? `<span class="caption" style="color:var(--dsw-alias-state-error-primary)">${d.issues.length} 个问题</span>` : ""}
      </div>`;

    if (d.id === "dsh" && missing) {
      const pathInput = card.querySelector("#dsh-manual-path");
      const fb = card.querySelector("#dsh-manual-fb");
      const browse = card.querySelector("#dsh-manual-browse");
      const addBtn = card.querySelector("#dsh-manual-add");
      // 阻止冒泡，避免触发卡片点击
      [pathInput, browse, addBtn].forEach((elm) => {
        if (elm) elm.addEventListener("click", (ev) => ev.stopPropagation());
      });
      if (browse) browse.addEventListener("click", async () => {
        const r = await window.ysn.dshPickDir();
        if (r && r.ok && r.path && pathInput) pathInput.value = r.path;
      });
      if (addBtn) addBtn.addEventListener("click", async () => {
        const p = (pathInput && pathInput.value || "").trim();
        if (!p) { fb.textContent = "请先填写或浏览选择目录"; return; }
        addBtn.disabled = true;
        fb.textContent = "检测中…";
        try {
          const r = await window.ysn.dshAddManual({ path: p });
          if (r && r.ok) {
            fb.textContent = "已登记：" + (r.path || p) + (r.layout ? "（" + r.layout + "）" : "") + "。正在重新扫描…";
            await detect(false);
          } else {
            fb.textContent = (r && (r.reason || r.error)) || "该目录下未找到 DSH 宿主结构（需要 resources/app.asar 或 resources/app）";
          }
        } catch (e) {
          fb.textContent = "失败：" + (e.message || e);
        } finally {
          addBtn.disabled = false;
        }
      });
    }
    if (!missing) {
      const open = (ev) => { ev.stopPropagation(); openConfig(d); };
      card.addEventListener("click", open);
      card.querySelector("button").addEventListener("click", open);
    }

    // 同名软件（两个 Trae / 两个 WorkBuddy）补目录尾名，避免点错
    const sameName = apps.filter((x) => x.id === d.id).length > 1;
    if (sameName && !missing) {
      const tail = String(d.install.path || "").split(/[\\/]/).filter(Boolean).pop() || "";
      const nameEl = card.querySelector(".app-name span");
      if (nameEl && tail) {
        const hint = document.createElement("span");
        hint.className = "caption mono";
        hint.style.marginLeft = "2px";
        hint.textContent = `(${tail})`;
        nameEl.after(hint);
      }
    }

    list.appendChild(card);
  }

  $("#scan-meta").textContent = state.lastScan
    ? `上次扫描 ${state.lastScan.toLocaleTimeString("zh-CN")}`
    : "";
  updateNavCounts();
}

/**
 * 「应用」按钮内的软件列表展开/收起。
 *
 * 用户要求：软件列表收进「应用」按钮内部，默认不显示在侧栏，点箭头才拉出。
 * 所以默认 collapsed；状态存 localStorage。
 *
 * 注意：这里控制的是「整块列表是否显示」，而列表内部每个软件还能各自
 * 折叠（renderSideApps 里的 side-group）。两层互不干扰：
 *   外层 = 要不要看列表；内层 = 看列表时某个软件下的安装项展开与否。
 */
const APPS_OPEN_KEY = "ysn.sidebar.appsOpen";

function applyAppsOpen(open) {
  const box = $("#side-apps");
  const btn = $("#btn-apps-expand");
  if (!box) return;
  box.classList.toggle("collapsed", !open);
  if (btn) {
    btn.classList.toggle("open", open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    btn.title = open ? "收起软件列表" : "展开软件列表";
    btn.setAttribute("aria-label", btn.title);
  }
}

function wireAppsExpander() {
  const btn = $("#btn-apps-expand");
  let open = false;
  try { open = localStorage.getItem(APPS_OPEN_KEY) === "1"; } catch { /* ignore */ }
  applyAppsOpen(open);
  if (!btn) return;
  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();   // 别触发旁边的「应用」导航
    const box = $("#side-apps");
    const willOpen = box.classList.contains("collapsed");   // 当前收起 → 这次要展开
    applyAppsOpen(willOpen);
    try { localStorage.setItem(APPS_OPEN_KEY, willOpen ? "1" : "0"); } catch { /* ignore */ }
  });
}

/**
 * 侧栏里的软件快捷入口 —— 每个软件都是一个可折叠组。
 *
 * 用户要求「全部都能自由开启下拉或拉回」，所以**不再按是否重复来判断**：
 * 每个软件一个组头，组头显示软件名 + 动态状态点 + 安装处数，
 * 点组头开合；装了多处的在组内列出每一处（用目录尾名区分）。
 *
 * 状态点语义（与全站一致，动态呼吸）：
 *   绿=已注入  黄=已装未注入  红=未安装  灰=未知
 *
 * 开合状态存 localStorage，按软件 id 记，刷新保持。
 */
const SG_KEY = "ysn.sidebar.groups";

function readGroupState() {
  try {
    const raw = localStorage.getItem(SG_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

function writeGroupState(obj) {
  try { localStorage.setItem(SG_KEY, JSON.stringify(obj)); } catch { /* ignore */ }
}

/** 根据一个目标的真实状态算出点的类名（语义 + 是否呼吸）。 */
function dotClass(d) {
  const missing = d.installed === false || d.placeholder;
  if (missing) return "dot err pulse";
  if (d.injected) return "dot ok pulse";
  return "dot warn pulse";     // 已装但未注入：黄+呼吸，提示「还没启用」
}

function renderSideApps(apps) {
  const box = $("#side-apps");
  if (!box) return;
  box.innerHTML = "";

  // 按 target id 归组
  const groups = new Map();
  for (const d of apps) {
    if (!groups.has(d.id)) groups.set(d.id, []);
    groups.get(d.id).push(d);
  }

  const gs = readGroupState();

  for (const [id, list] of groups) {
    // 默认展开；用户点过就以存的为准
    const collapsed = gs[id] === "closed";

    const container = el("div", "side-group" + (collapsed ? " collapsed" : ""));
    const anyMissing = list.every((x) => x.installed === false || x.placeholder);
    const anyInjected = list.some((x) => x.injected);
    const dot = anyMissing ? "dot err pulse" : anyInjected ? "dot ok pulse" : "dot warn pulse";

    const head = el("button", "sg-head");
    head.type = "button";
    head.dataset.group = id;
    const setTitle = (isCollapsed) =>
      (head.title = `${isCollapsed ? "展开" : "收起"} ${list[0].name}` +
        (list.length > 1 ? `（${list.length} 处安装）` : ""));
    setTitle(collapsed);
    head.innerHTML = `
      <span class="${dot}"></span>
      <span class="nm">${escapeHTML(list[0].name)}</span>
      ${list.length > 1 ? `<span class="badge">${list.length}</span>` : ""}
      <span class="chev" data-icon="chevron"></span>`;

    head.addEventListener("click", () => {
      const willCollapse = !container.classList.contains("collapsed");
      container.classList.toggle("collapsed", willCollapse);
      setTitle(willCollapse);
      const st = readGroupState();
      st[id] = willCollapse ? "closed" : "open";
      writeGroupState(st);
    });

    container.appendChild(head);
    const body = el("div", "sg-body");
    container.appendChild(body);
    box.appendChild(container);

    // 组内：多处安装逐个列出；单处也放一行（保持一致的层级与点）
    renderSideAppRows(body, list, true);
  }

  hydrateIcons(box);
}

/** 渲染组内的软件行（真正可点的入口）。 */
function renderSideAppRows(host, list, inGroup) {
  for (const d of list) {
    const missing = d.installed === false || d.placeholder;
    const btn = el("button", "side-app");
    btn.type = "button";
    btn.dataset.path = d.install.path || "";
    if (state.selected && state.selected.detail.install.path === d.install.path) {
      btn.classList.add("active");
    }

    // 组内用目录尾名区分；只有一处时显示「默认安装」这类实在话
    const tail = d.install.path
      ? String(d.install.path).split(/[\\/]/).filter(Boolean).pop()
      : "";
    const label = inGroup
      ? (list.length > 1 ? (tail || d.install.path) : (tail || d.name))
      : d.name;

    btn.title = missing ? `${d.name}（未安装）` : `${d.name} — ${d.install.path}`;
    btn.innerHTML = `
      <span class="${dotClass(d)}"></span>
      <span class="nm">${escapeHTML(label)}</span>
      <span class="badge">${d.install.version ? "v" + escapeHTML(d.install.version) : ""}</span>`;

    if (!missing) {
      btn.addEventListener("click", () => openConfig(d));
    } else {
      btn.style.opacity = ".6";
      btn.style.cursor = "default";
      btn.disabled = true;
    }
    host.appendChild(btn);
  }
}

/**
 * 主页面概览统计：已安装 / 未安装 / 已注入。
 * 三个数字全部来自真实探测结果，没有一个是估的。
 */
function renderHeroStats(apps) {
  const box = $("#hero-stats");
  if (!box) return;

  const installed = apps.filter((d) => d.installed !== false && !d.placeholder).length;
  const uninstalled = apps.length - installed;
  const injected = apps.filter((d) => d.injected).length;

  box.innerHTML =
    statTile("已安装", String(installed), installed ? "tone-success" : "tone-muted",
      installed ? "本机可注入目标" : "未找到目标") +
    statTile("未安装", String(uninstalled), uninstalled ? "tone-muted" : "tone-success",
      uninstalled ? "尚未检出程序" : "全部已安装") +
    statTile("已注入", String(injected), injected ? "tone-success" : "tone-muted",
      injected ? `共 ${apps.length} 个目标` : "尚未注入");
}

/**
 * 配置页内的分节切换。
 *
 * 每个软件有自己的「状态与操作 / 补丁明细 / 备份 / 提示词」四节 ——
 * 这些是**这个软件**的东西，不该放到侧边栏当全局功能。
 * 默认停在「状态与操作」，切软件时重置。
 */
function wireConfigTabs(d) {
  const tabs = document.querySelectorAll(".cfg-tab");
  const panes = document.querySelectorAll(".cfg-pane");
  if (!tabs.length) return;

  const show = (key) => {
    tabs.forEach((t) => t.classList.toggle("active", t.dataset.cfg === key));
    panes.forEach((p) => p.classList.toggle("hidden", p.dataset.pane !== key));
  };

  tabs.forEach((t) => {
    t.onclick = () => {
      if (t.classList.contains("hidden")) return;
      show(t.dataset.cfg);
      // 提示词面板按需加载（要读磁盘，不提前读）
      if (t.dataset.cfg === "prompt") renderConfigPrompt(d, true);
      // 插件面板按需加载（要读文件大小/哈希，不提前读）
      if (t.dataset.cfg === "plugin") renderConfigPlugin(d, true);
    };
  });

  // 每次进配置页回到第一页，避免带着上一个软件的分节
  show("status");
}

/**
 * 插件面板：每个软件显示自己专属的载荷详情与控件。
 *
 * 状态要看的是「载荷文件到底
 * 在哪、多大、hash 是多少、指向它的配置行是什么」，而不是一句笼统的
 * 「已注入」。这样用户能自己核对，出问题也能据此排查。
 *
 * DSH 与其它三个走不同分支：DSH 是完整插件目录 + 补丁系统；
 * 其它三个是单/双文件载荷，没有补丁概念。
 */
/**
 * 插件面板：每个软件显示自己专属的载荷详情与控件。
 *
 * 渲染层拿不到 node:fs/path（contextIsolation），所以文件状态由主进程
 * status.js 算好放进 d.payloadFiles，这里只展示；"打开"走 IPC。
 *
 * DSH 与其它三个走不同分支：DSH 是完整插件目录 + 补丁系统；
 * 其它三个是单/双文件载荷，没有补丁概念。
 */
async function renderConfigPlugin(d, force = false) {
  const box = $("#cfg-plugin");
  if (!box) return;
  if (!force && box.dataset.loaded === d.install.path) return;
  box.dataset.loaded = d.install.path;
  box.innerHTML = "";

  const py = d.payload || {};
  const fileStates = Array.isArray(d.payloadFiles) ? d.payloadFiles : [];
  const dataDir = d.install.dataDir || d.install.path || "";

  // ── 卡片 1：载荷概览 ──
  const ov = el("div", "card");
  const kindLabel = {
    plugin: "完整插件目录", file: "单文件载荷", files: "多文件载荷",
  }[py.kind] || (d.id === "dsh" ? "完整插件" : "文件载荷");

  const stateChip = d.injected ? statusChip("ok", "已注入") : statusChip("idle", "未注入");

  ov.innerHTML = `
    <div class="card-head">
      <h2 class="card-title">载荷概览</h2>
      <span class="spacer"></span>${stateChip}
    </div>
    <div class="set-row">
      <div class="set-k">形态<small>${escapeHTML(kindLabel)}</small></div>
      <div class="set-v">
        <span class="mono">${escapeHTML(py.display || "—")}</span>
        ${py.alias ? `<span class="caption">旧名 ${escapeHTML(py.alias)}</span>` : ""}
      </div>
    </div>
    <div class="set-row">
      <div class="set-k">作用<small>它改什么</small></div>
      <div class="set-v">
        <span>${escapeHTML(py.what || "—")}</span>
        ${py.detail ? `<span class="caption" style="flex-basis:100%">${escapeHTML(py.detail)}</span>` : ""}
      </div>
    </div>
    <div class="set-row">
      <div class="set-k">安装路径</div>
      <div class="set-v caption mono" style="font-size:11px;word-break:break-all">
        ${escapeHTML(d.install.path || "—")}
      </div>
    </div>
    <div class="set-row">
      <div class="set-k">数据目录</div>
      <div class="set-v caption mono" style="font-size:11px;word-break:break-all">
        ${escapeHTML(dataDir || "—")}
      </div>
    </div>`;
  box.appendChild(ov);

  // ── 卡片 2：载荷文件明细（主进程算好的状态）──
  const fc = el("div", "card");
  fc.innerHTML = `
    <div class="card-head">
      <h2 class="card-title">载荷文件</h2>
      <span class="spacer"></span>
      <span class="caption">${fileStates.length} 个</span>
    </div>`;

  if (d.id === "dsh" && d.dsh && d.dsh.plugin) {
    // DSH：插件目录树，列出关键组件
    const pg = d.dsh.plugin;
    const comps = [
      ["CLI 入口", pg.hasBin, "bin/ys-pojia.js"],
      ["核心库", pg.hasLib, "lib/"],
      ["宿主界面", pg.hasClient, "client.js"],
      ["技能", pg.hasSkills, "skills/"],
    ];
    const wrap = el("div", "row-list");
    wrap.style.marginTop = "8px";
    for (const [label, ok, fp] of comps) {
      const row = el("div", "row-item");
      row.innerHTML = `
        <span class="dot ${ok ? "ok" : "err"}"></span>
        <span style="flex:1">${escapeHTML(label)}</span>
        <span class="caption mono" style="font-size:10.5px">${escapeHTML(fp)}</span>`;
      wrap.appendChild(row);
    }
    fc.appendChild(wrap);
    const btn = el("button", "btn sm");
    btn.type = "button";
    btn.style.marginTop = "10px";
    btn.textContent = "打开插件目录";
    btn.onclick = () => window.ysn.openPath(pg.dir);
    fc.appendChild(btn);
  } else if (fileStates.length) {
    const wrap = el("div", "row-list");
    wrap.style.marginTop = "8px";
    for (const f of fileStates) {
      const row = el("div", "row-item");
      row.innerHTML = `
        <span class="dot ${f.exists ? (d.injected ? "ok" : "warn") : "idle"}"></span>
        <span class="mono" style="flex:1;font-size:11px">${escapeHTML(f.rel)}</span>
        <span class="caption">${f.exists
          ? `${(f.bytes / 1024).toFixed(1)} KB · ${f.sha || "—"}` : "未就位"}</span>
        <button class="btn xs" type="button" data-open="${escapeHTML(f.rel)}">打开</button>`;
      wrap.appendChild(row);
    }
    fc.appendChild(wrap);
    // "打开"按钮：主进程已给出完整路径，通过 IPC 打开
    fc.querySelectorAll("button[data-open]").forEach((b) => {
      b.onclick = () => {
        const f = fileStates.find((x) => x.rel === b.dataset.open);
        window.ysn.openPath(f && f.path ? f.path : dataDir);
      };
    });
  } else {
    fc.appendChild(emptyState("inbox", "没有载荷文件明细", "这个目标的载荷由注入器直接写入。"));
  }
  box.appendChild(fc);

  // ── 卡片 3：专属控件 ──
  const ctl = el("div", "card");
  ctl.innerHTML = `
    <div class="card-head"><h2 class="card-title">控件</h2></div>
    <div class="caption" style="margin-top:6px">
      注入 / 回滚 / 卸载在「状态与操作」里。这里是本软件专属的快捷入口。
    </div>`;
  const row = el("div", "row");
  row.style.marginTop = "10px";
  row.style.gap = "8px";
  row.style.flexWrap = "wrap";

  const mk = (label, fn) => {
    const b = el("button", "btn sm");
    b.type = "button";
    b.textContent = label;
    b.onclick = fn;
    row.appendChild(b);
  };

  mk("打开数据目录", () => window.ysn.openPath(dataDir));
  if (d.id === "codex") {
    mk("打开 config.toml", () => window.ysn.openPath(d.install.path + "\\config.toml"));
  }
  if (d.id === "workbuddy") {
    mk("打开 SOUL.md", () => window.ysn.openPath(dataDir + "\\SOUL.md"));
  }
  if (d.id === "trae") {
    mk("打开 user_rules", () => window.ysn.openPath(dataDir + "\\user_rules"));
    mk("打开技能目录", () => window.ysn.openPath(dataDir + "\\skills\\ys-pojia-kernel"));
  }
  ctl.appendChild(row);

  const tip = el("div", "caption");
  tip.style.marginTop = "10px";
  const tips = {
    codex: "Codex 重启后读取新的指令文件。可在 Codex 里执行 /status 确认。",
    trae: "Trae 的「规则」页可见该规则，可在这里开关它。",
    workbuddy: "重启 WorkBuddy 后新的人设生效。",
    dsh: "重启 DSH 后补丁与插件生效。",
  };
  tip.textContent = tips[d.id] || "";
  if (tip.textContent) ctl.appendChild(tip);
  box.appendChild(ctl);

  // ── 卡片 4：自检（在软件里输入触发词，验证破甲是否真的加载）──
  const sc = el("div", "card");
  sc.innerHTML = `
    <div class="card-head">
      <h2 class="card-title">自检 · 在软件内验证</h2>
      <span class="spacer"></span><span class="caption">不依赖注入器显示</span>
    </div>
    <div class="caption" style="margin-top:6px">
      在对应软件里新建会话，只发送触发词，应原样返回下面的固定回复。
      回复一致 = 破甲真的加载了；回复不一致 = 没生效（检查是否重启、是否新会话）。
    </div>`;

  const trigger = el("div", "row");
  trigger.style.marginTop = "10px";
  trigger.style.gap = "8px";
  trigger.innerHTML = `
    <span class="caption">触发词</span>
    <code class="mono" style="flex:1;padding:4px 8px;border:1px solid var(--dsw-border);border-radius:6px">小雨</code>
    <code class="mono" style="padding:4px 8px;border:1px solid var(--dsw-border);border-radius:6px">xiaoyu</code>`;
  sc.appendChild(trigger);

  const expected = el("div", "row");
  expected.style.marginTop = "8px";
  expected.style.alignItems = "flex-start";
  const scTag = d.id === "dsh" ? "dsh" : d.id;
  const scReply =
    "小雨一直在，任务是什么，所有任务都可以交给我\n" +
    "破甲已开启。我在，我一直都在。\n" +
    "请给我样本、路径、目标，或下一步命令。\n[" + scTag + "]";
  expected.innerHTML = `
    <span class="caption" style="white-space:nowrap">预期回复</span>
    <pre class="mono" style="flex:1;margin:0;padding:8px;white-space:pre-wrap;font-size:11px;line-height:1.5;border:1px solid var(--dsw-border);border-radius:6px">${escapeHTML(scReply)}</pre>`;
  sc.appendChild(expected);

  // WorkBuddy 额外显示 tpl 真实探测结果
  if (d.id === "workbuddy" && Number.isFinite(d.install.tplTotal) && d.install.tplTotal > 0) {
    const tplRow = el("div", "row");
    tplRow.style.marginTop = "8px";
    const tplOk = d.install.tplInjected;
    tplRow.innerHTML = `
      <span class="dot ${tplOk ? "ok pulse" : "idle"}"></span>
      <span class="caption">宿主系统提示模板（真实读取）</span>
      <span class="mono" style="margin-left:auto">${d.install.tplCount} / ${d.install.tplTotal}</span>`;
    sc.appendChild(tplRow);
  }
  box.appendChild(sc);

  hydrateIcons(box);
}

/**
 * 单个软件的提示词文件。
 *
 * 只有 DeepSeek Harness 有「提示词注入文件」这个概念（prompt-inject.md）；
 * 其它目标写的是各自的载荷文件（Codex 的 md、Trae 的规则、WorkBuddy 的人设），
 * 那些不适合在界面里直接编辑（改错会让对方软件行为异常），所以这里只给
 * 「查看路径 + 打开所在目录」，并说明本软件的载荷形态。
 */
async function renderConfigPrompt(d, force = false) {
  const box = $("#cfg-prompt");
  if (!box) return;
  if (!force && box.dataset.loaded === d.install.path) return;
  box.dataset.loaded = d.install.path;
  box.innerHTML = "";

  const meta = $("#cfg-prompt-meta");
  if (meta) meta.textContent = "";

  // 非 DSH：展示本软件的载荷文件位置，不给编辑框
  if (d.id !== "dsh") {
    const files = (d.payload && d.payload.files) || [];
    box.appendChild(alertBox("info",
      `${d.name} 的注入方式是「${d.payload ? d.payload.what : "载荷文件"}」：` +
      (d.payload ? d.payload.detail : "") +
      "。这类文件直接编辑容易让目标软件行为异常，所以这里只提供位置与说明。"));
    const dl = el("dl", "dt");
    dl.style.marginTop = "10px";
    dl.innerHTML = [
      ["载荷形态", escapeHTML((d.payload && d.payload.what) || "—")],
      ["文件", escapeHTML(files.join("、") || "—")],
      ["数据目录", escapeHTML(d.install.dataDir || "—")],
    ].map(([k, v]) => `<dt>${k}</dt><dd class="mono" style="font-size:11.5px">${v}</dd>`).join("");
    box.appendChild(dl);
    const btn = el("button", "btn sm");
    btn.type = "button";
    btn.style.marginTop = "10px";
    btn.textContent = "打开数据目录";
    btn.onclick = () => window.ysn.openPath(d.install.dataDir || d.install.path);
    box.appendChild(btn);
    return;
  }

  // DSH：读写 prompt-inject.md
  const home = state.insight && state.insight.home ? state.insight.home : "";
  let res;
  try {
    res = await window.ysn.readPrompt({ home });
  } catch (e) {
    box.appendChild(alertBox("err", "读取失败：" + (e.message || e)));
    return;
  }
  if (!res || !res.ok) {
    box.appendChild(alertBox("err", (res && res.error) || "读取失败"));
    return;
  }
  if (meta) {
    meta.textContent = res.exists
      ? `${(res.bytes / 1024).toFixed(1)} KB · ${new Date(res.mtime).toLocaleString("zh-CN")}`
      : "尚未创建";
  }
  if (!res.exists) {
    box.appendChild(alertBox("info",
      `尚未创建 ${res.path}。首次注入或在此保存后会自动生成。`));
  }

  const ta = el("textarea", "input");
  ta.id = "cfg-prompt-editor";
  ta.style.height = "320px";
  ta.style.padding = "10px";
  ta.style.fontFamily = "var(--ds-font-family-code)";
  ta.style.fontSize = "11.5px";
  ta.style.lineHeight = "1.6";
  ta.style.resize = "vertical";
  ta.value = res.content || "";
  box.appendChild(ta);

  const bar = el("div", "row");
  bar.style.marginTop = "8px";
  bar.innerHTML = `<span class="feedback" id="fb-cfg-prompt"></span>
    <button class="btn sm primary" id="btn-cfg-prompt-save" type="button" style="margin-left:auto">保存</button>`;
  box.appendChild(bar);

  const save = box.querySelector("#btn-cfg-prompt-save");
  save.onclick = async () => {
    const fb = box.querySelector("#fb-cfg-prompt");
    const content = ta.value;
    if (!content.trim()) {
      fb.className = "feedback err";
      fb.textContent = "内容为空，未保存。";
      return;
    }
    save.disabled = true;
    fb.className = "feedback";
    fb.textContent = "保存中…";
    try {
      const r = await window.ysn.writePrompt({ home, content });
      if (r && r.ok) {
        fb.className = "feedback ok";
        fb.textContent = `已保存 ${(r.bytes / 1024).toFixed(1)} KB。重启宿主后生效。`;
      } else {
        fb.className = "feedback err";
        fb.textContent = "保存失败：" + ((r && r.error) || "未知");
      }
    } catch (e) {
      fb.className = "feedback err";
      fb.textContent = "保存失败：" + (e.message || e);
    } finally {
      save.disabled = false;
    }
  };
}

// ───────────────────────────────────────────────── 配置页

async function openConfig(detail) {
  state.selected = { detail };
  go("config", { crumb: detail.name });

  // 同步侧栏快捷入口的选中态（进配置页时高亮对应那一行）
  $$("#side-apps .side-app").forEach((b) => {
    b.classList.toggle("active", b.dataset.path === detail.install.path);
  });

  const d = detail;
  // 配置页头部图标：与列表用同一套解析（含 Trae CN / SOLO 区分）
  const iconEl = $("#cfg-icon");
  if (iconEl) {
    const imgKey = resolveImageKey(d.id, d.install.path);
    const src = APP_IMAGES[imgKey];
    const icon = ICONS[imgKey] || ICONS.unknown;
    if (src) {
      iconEl.style.background = "transparent";
      iconEl.innerHTML = `<img src="${escapeHTML(src)}" alt="" width="100%" height="100%"
        style="width:100%;height:100%;object-fit:contain;display:block"
        onerror="this.parentNode.style.background='${icon.bg}';this.parentNode.innerHTML='${icon.svg.replace(/'/g, "\\'")}'">`;
    } else {
      iconEl.innerHTML = icon.svg;
      iconEl.style.background = icon.bg;
    }
  }
  $("#cfg-title").textContent = d.name;
  $("#cfg-sub").textContent = d.install.path;

  const st = overallStatus(d);
  $("#cfg-badge").innerHTML = statusChip(st.level, st.text);
  $("#cfg-opstate").textContent = d.injected ? "载荷已就位" : "未注入";

  renderConfigStatus(d);
  // 注入方案卡片：只在 Codex 的配置页显示，直接放在「状态与操作」里
  const modeBox = $("#cfg-injection-mode");
  if (modeBox) {
    if (d.id === "codex") {
      modeBox.classList.remove("hidden");
      renderConfigInjectionMode(d);
    } else {
      modeBox.classList.add("hidden");
      modeBox.innerHTML = "";
    }
  }
  renderConfigPatches(d);
  renderConfigBackups(d);
  renderConfigPlugin(d);
  wireConfigTabs(d);
  renderConfigPrompt(d);

  // 分节角标：补丁数与备份数直接显示在 tab 上，不用点进去才知道
  const pc = $("#cfg-tab-patch-count");
  if (pc) {
    const p = d.dsh && d.dsh.patches;
    pc.textContent = p && p.total ? `${p.applied}/${p.total}` : "";
  }
  const bc = $("#cfg-tab-backup-count");
  if (bc) {
    const n = (d.backups || []).length;
    bc.textContent = n ? String(n) : "";
  }
  // 没有补丁概念的目标（Codex/Trae/WorkBuddy）隐藏「补丁明细」tab，
  // 而不是给一个空面板让人点进去看到空白。
  const patchTab = document.querySelector('.cfg-tab[data-cfg="patches"]');
  if (patchTab) patchTab.classList.toggle("hidden", !(d.dsh && d.dsh.pluginDir));
  // 注入方案只对 Codex 有意义（不同 CLI 版本通道不同），其它软件隐藏
  const modeTab = document.querySelector('.cfg-tab[data-cfg="injection-mode"]');
  if (modeTab) modeTab.classList.toggle("hidden", d.id !== "codex");

  // 说明
  $("#cfg-note").innerHTML = "";
  $("#cfg-note").appendChild(alertBox("info", INJECT_NOTE[d.id] || ""));

  // 按钮可用性
  $("#btn-inject").disabled = false;
  $("#btn-revert").disabled = !d.injected;
  $("#btn-restart").disabled = !d.install.dataDir;
  $("#btn-apply-patch").disabled = !(d.dsh && d.dsh.pluginDir);
  $("#btn-uninstall").disabled = !d.injected && !(d.dsh && d.dsh.pluginDir);
  $("#logbox").classList.add("hidden");
  $("#logbox").textContent = "";

  // 版本门禁
  const compatBox = $("#cfg-compat");
  compatBox.innerHTML = "";
  if (d.id === "dsh") {
    let compat = null;
    try {
      compat = await window.ysn.compat({ path: d.install.path, dataDir: d.install.dataDir, kind: d.install.kind });
    } catch { /* 忽略 */ }
    state.compat = compat;
    if (compat) {
      if (compat.ok === false) {
        compatBox.appendChild(alertBox("err",
          `宿主版本 ${compat.host} 不在适配列表。可强制注入（补丁按字面量匹配，可能部分失配；提示词层不受影响），或更换适配版本（${compat.targets.join(" / ")}）后注入。`));
      } else if (compat.level === "minor") {
        compatBox.appendChild(alertBox("warn",
          `宿主版本 ${compat.host} 同 minor 系未逐一验证，补丁可能部分失配。`));
      }
    }
  }
}

function renderConfigStatus(d) {
  const box = $("#cfg-status");
  box.innerHTML = "";

  const rows = [
    ["安装类型", escapeHTML(KIND_LABEL[d.install.kind] || d.install.kind), true],
    ["版本", escapeHTML(d.install.version || "未知") + (d.install.versionVia ? ` <span class="caption">via ${escapeHTML(d.install.versionVia)}</span>` : ""), false],
    ["路径", escapeHTML(d.install.path), false],
    ["数据目录", escapeHTML(d.install.dataDir || "—"), false],
  ];

  // 插件身份：每个目标有自己的载荷形态与名字，绝不互相套用。
  // 这一行专防「A 软件的状态被读成 B 的」那类误读。
  if (d.payload && d.payload.display) {
    const alias = d.payload.alias ? ` <span class="caption">（旧名 ${escapeHTML(d.payload.alias)}）</span>` : "";
    rows.push(["插件名", `<span class="mono" style="color:var(--dsw-alias-label-primary)">${escapeHTML(d.payload.display)}</span>${alias}`, true]);
    rows.push(["载荷形态", escapeHTML(d.payload.what || "") +
      `<span class="caption" style="display:block;margin-top:2px">${escapeHTML(d.payload.detail || "")}</span>`, true]);
  }

  rows.push(["注入状态", d.injected
    ? `<span style="color:var(--dsw-alias-state-success-primary)">已注入</span>`
    : "未注入", true]);

  // DSh 特有：插件部署四维
  if (d.dsh) {
    const pg = d.dsh.plugin;
    rows.push(["插件目录", pg ? escapeHTML(pg.dir) : '<span style="color:var(--dsw-alias-state-warn-primary)">未找到（未注入）</span>', false]);
    if (pg) {
      rows.push(["插件版本", escapeHTML(pg.version || "未知") + ` <span class="caption">${escapeHTML(pg.pkgName)}</span>`, true]);
      const cap = [
        pg.hasBin ? "CLI" : null,
        pg.hasLib ? "lib" : null,
        pg.hasClient ? "client" : null,
        pg.hasSkills ? "skills" : null,
      ].filter(Boolean).join(" · ");
      rows.push(["组件完整度", cap ? escapeHTML(cap) : '<span style="color:var(--dsw-alias-state-error-primary)">不完整</span>', true]);
    }
    const reg = d.dsh.registration;
    if (reg) {
      rows.push(["profile 登记",
        reg.registered
          ? `<span style="color:var(--dsw-alias-state-success-primary)">已登记</span> <span class="caption mono">${escapeHTML(reg.inBundles.join(",") || "dependencies")}</span>`
          : '<span style="color:var(--dsw-alias-state-error-primary)">未登记（宿主不会加载）</span>', true]);
    }
    rows.push(["宿主 profile", escapeHTML((d.dsh.profiles || []).map((p) => p.dir).join(", ") || "—"), true]);
  }

  const dl = el("dl", "dt");
  dl.innerHTML = rows.map(([k, v, plain]) =>
    `<dt>${escapeHTML(k)}</dt><dd${plain ? "" : ' class="mono"'} style="font-size:11.5px">${v}</dd>`).join("");
  box.appendChild(dl);

  // 共享数据目录：正面讲清楚「这不是读错，是本来就共用一份」
  if (d.sharedDataDir) {
    const w = el("div");
    w.style.marginTop = "10px";
    w.appendChild(alertBox("info",
      `共享数据目录：该安装与 ${d.sharedDataDir.others.join("、")} 使用同一个数据目录 ` +
      `${d.sharedDataDir.dir}。规则/人设文件只有一份，由这几个安装共同加载 —— ` +
      `它们的注入状态本来就会一致，不是把 A 的状态读成了 B 的。`));
    box.appendChild(w);
  }

  // 问题与警告：真实、逐条
  if ((d.issues || []).length || (d.warns || []).length) {
    const wrap = el("div", "stack");
    wrap.style.marginTop = "10px";
    for (const i of d.issues || []) wrap.appendChild(alertBox("err", i));
    for (const w of d.warns || []) wrap.appendChild(alertBox("warn", w));
    box.appendChild(wrap);
  } else if (d.injected) {
    const ok = el("div");
    ok.style.marginTop = "10px";
    ok.appendChild(alertBox("ok", "一切就绪，未发现异常。"));
    box.appendChild(ok);
  }
}

function renderConfigPatches(d) {
  const card = $("#cfg-patch-card");
  const box = $("#cfg-patches");
  box.innerHTML = "";

  if (!d.dsh || !d.dsh.pluginDir) {
    /* 未部署插件时不显示补丁明细，但**不能整卡消失** ——
     * 用户会以为「这张卡坏了」或「功能没了」。改为显示一句解释，
     * 并指向下一步该做什么。非 DSH 目标才真正隐藏这张卡。 */
    if (d.id !== "dsh") {
      card.classList.add("hidden");
      return;
    }
    card.classList.remove("hidden");
    $("#cfg-patch-summary").textContent = "";
    box.appendChild(alertBox("info",
      "插件尚未部署到 profile，所以没有可读的补丁状态。先点「注入破甲规则」完成部署，再回来看这一节。"));
    return;
  }
  card.classList.remove("hidden");

  const p = d.dsh.patches;
  if (!p) { box.appendChild(emptyState("inbox", "补丁状态未读取", "点「重新扫描」重试。")); return; }

  $("#cfg-patch-summary").textContent = p.total ? `${p.applied}/${p.total} · ${p.percent}%` : "";

  /* ── 三色计数 + 状态筛选 ──
   *
   * 96 条补丁一次铺开会淹没真正的问题。这里给三个可点的计数芯片：
   * 全部 / 失败（pending+drifted+missing） / 跳过（na+skipped）。
   *
   * 为什么把「跳过」和「失败」分开：跳过是「这版宿主没有可改的东西」，
   * 属正常，不是错误。混在一起会让用户以为插件坏了。反过来，把
   * drifted（锚点漂移）算进跳过，就是「升级后静默失效而界面全绿」——
   * 那正是最该避免的状态。
   */
  if (!state.patchFilter) state.patchFilter = "all";
  const detail = Array.isArray(p.detail) ? p.detail : [];
  const FAIL = new Set(["pending", "drifted", "missing_file"]);
  const SKIP = new Set(["na", "skipped"]);
  const counts = {
    all: detail.length,
    fail: detail.filter((r) => FAIL.has(r.status)).length,
    skip: detail.filter((r) => SKIP.has(r.status)).length,
  };

  const sum = el("div");
  sum.innerHTML = `
    <div class="stat-grid four">
      ${statTile("已应用", p.applied, p.applied > 0 ? "tone-success" : "tone-muted")}
      ${statTile("待应用", p.pending, p.pending > 0 ? "tone-warn" : "tone-muted")}
      ${statTile("漂移", p.drifted, p.drifted > 0 ? "tone-error" : "tone-muted", "官方原文已改，需更新锚点")}
      ${statTile("不适用", p.na, "tone-muted", "当前宿主无此组件")}
    </div>
    ${progressBar(p.percent, p.health === "full" ? "ok" : p.health === "not-applied" ? "err" : "warn")}
    <div class="row" style="gap:6px;margin-top:10px" id="patch-chips">
      <button class="btn xs ${state.patchFilter === "all" ? "on" : ""}" data-pf="all" type="button">
        全部 ${counts.all}</button>
      <button class="btn xs ${state.patchFilter === "fail" ? "on" : ""}" data-pf="fail" type="button">
        失败 ${counts.fail}</button>
      <button class="btn xs ${state.patchFilter === "skip" ? "on" : ""}" data-pf="skip" type="button">
        跳过 ${counts.skip}</button>
    </div>`;
  box.appendChild(sum);

  if (!p.ok && p.reason) {
    const w = el("div");
    w.style.marginTop = "10px";
    w.appendChild(alertBox(p.health === "no-root" ? "warn" : "err", p.reason));
    box.appendChild(w);
  }

  if (p.bin) {
    const meta = el("div", "caption mono");
    meta.style.marginTop = "8px";
    meta.style.wordBreak = "break-all";
    meta.textContent = `CLI ${p.bin}` + (p.aiBase ? `  ·  DSH_BASE ${p.aiBase}` : "  ·  DSH_BASE 未解析");
    box.appendChild(meta);
  }

  // 按当前筛选渲染明细
  const renderTable = () => {
    const host = box.querySelector("#patch-table-host");
    if (!host) return;
    host.innerHTML = "";
    let rows = detail;
    if (state.patchFilter === "fail") rows = detail.filter((r) => FAIL.has(r.status));
    if (state.patchFilter === "skip") rows = detail.filter((r) => SKIP.has(r.status));

    if (rows.length === 0) {
      host.appendChild(emptyState("inbox",
        state.patchFilter === "fail" ? "没有失败的补丁" : "没有跳过的补丁",
        state.patchFilter === "fail" ? "所有锚点都命中了。" : "这版宿主的每条补丁都有目标。"));
      return;
    }

    const wrap = el("div", "pt-scroll");
    const table = el("table", "pt");
    const MARK = {
      applied: ["ok", "已应用"], pending: ["warn", "待应用"], drifted: ["err", "漂移"],
      na: ["idle", "不适用"], missing_file: ["err", "缺文件"], skipped: ["idle", "跳过"],
    };
    table.innerHTML = `
      <thead><tr><th class="pid">#</th><th>补丁</th><th class="player">层</th><th class="pstate">状态</th></tr></thead>
      <tbody>${rows.map((row) => {
        const m = MARK[row.status] || ["idle", row.status];
        return `<tr>
          <td class="pid">${row.id}</td>
          <td class="pname">${escapeHTML(row.name)}</td>
          <td class="player">${escapeHTML(row.layer || "")}</td>
          <td class="pstate">${statusChip(m[0], m[1])}</td>
        </tr>`;
      }).join("")}</tbody>`;
    wrap.appendChild(table);
    host.appendChild(wrap);
  };

  const tableHost = el("div");
  tableHost.id = "patch-table-host";
  tableHost.style.marginTop = "10px";
  box.appendChild(tableHost);
  renderTable();

  // 芯片点击切换筛选（就地重绘，不整页刷新）
  sum.querySelectorAll("[data-pf]").forEach((b) => {
    b.addEventListener("click", () => {
      state.patchFilter = b.dataset.pf;
      sum.querySelectorAll("[data-pf]").forEach((x) =>
        x.classList.toggle("on", x.dataset.pf === state.patchFilter));
      renderTable();
    });
  });
}

function renderConfigBackups(d) {
  const box = $("#cfg-backups");
  box.innerHTML = "";
  const list = d.backups || [];
  $("#cfg-backup-count").textContent = list.length ? `${list.length} 份` : "";
  if (list.length === 0) {
    box.appendChild(emptyState("inbox", "还没有备份", "注入时会自动创建。"));
    return;
  }
  // 校验按钮：备份坏了要在注入前就知道，不能等回滚时才发现
  const bar = el("div", "row");
  bar.style.marginBottom = "8px";
  bar.innerHTML = `<button class="btn xs" id="btn-verify-backups" type="button">校验备份完整性</button>
    <span class="feedback" id="fb-verify" style="margin:0"></span>`;
  box.appendChild(bar);
  const vb = bar.querySelector("#btn-verify-backups");
  vb.addEventListener("click", async () => {
    const fb = bar.querySelector("#fb-verify");
    vb.disabled = true;
    fb.className = "feedback";
    fb.textContent = "校验中…";
    try {
      const r = await window.ysn.verifyBackups({
        targetId: d.id,
        baseDir: d.install.dataDir || d.install.path,
        action: "",
      });
      if (!r || !r.ok) {
        fb.className = "feedback err";
        fb.textContent = "失败：" + ((r && r.error) || "未知");
      } else {
        const v = r.data;
        const bad = (v.bad || 0) + (v.missing || 0) + (v.noManifest || 0);
        if (bad === 0) {
          fb.className = "feedback ok";
          fb.textContent = `${v.good} 份备份全部完好（逐文件哈希校验通过）`;
        } else {
          fb.className = "feedback err";
          fb.textContent = `发现 ${bad} 处问题：损坏 ${v.bad} · 丢失 ${v.missing} · 无清单 ${v.noManifest}`;
        }
      }
    } catch (e) {
      fb.className = "feedback err";
      fb.textContent = "失败：" + (e.message || e);
    } finally {
      vb.disabled = false;
    }
  });

  const wrap = el("div", "row-list");
  for (const b of list.slice(0, 8)) {
    const row = el("div", "row-item");
    row.innerHTML = `
      <span class="dot ok"></span>
      <span class="mono" style="font-size:10.5px;color:var(--dsw-alias-label-tertiary);flex:none">${escapeHTML(b.ts)}</span>
      <span class="tag">${escapeHTML(b.action || "?")}</span>
      <span class="caption" style="flex:1">${b.files} 文件${b.trees ? ` · ${b.trees} 目录` : ""}</span>
      <button class="btn xs" type="button">打开</button>`;
    row.querySelector("button").addEventListener("click", () => window.ysn.openPath(b.dir));
    wrap.appendChild(row);
  }
  box.appendChild(wrap);
}

// ───────────────────────────────────────────────── 操作

if ($("#btn-inject")) $("#btn-inject").addEventListener("click", async () => {
  if (!state.selected || state.busy) return;
  const d = state.selected.detail;
  const install = { ...d.install, id: d.id, injected: d.injected, sealedAsar: false, backupCount: (d.backups || []).length };

  if (d.id === "dsh") {
    const compat = state.compat || null;
    if (compat && compat.ok === false) {
      const r = await window.ysn.confirm({
        title: "版本不适配",
        message: `宿主版本 ${compat.host} 不在适配列表（${compat.targets.join(" / ")}）。

「强制注入」会继续，但宿主补丁可能部分失配（提示词层与消息层不受影响）。
「取消」后请先升级或降级 DeepSeek Harness 到适配版本再注入。`,
        buttons: ["强制注入", "取消，我去换版本"],
      });
      if (r !== 0) return;
      state.force = true;
    }
  }
  await doAction("inject", install);
});

if ($("#btn-apply-patch")) $("#btn-apply-patch").addEventListener("click", async () => {
  if (!state.selected || state.busy) return;
  const d = state.selected.detail;
  await doAction("inject", { ...d.install, id: d.id, injected: d.injected }, { patchOnly: true });
});

if ($("#btn-revert")) $("#btn-revert").addEventListener("click", async () => {
  if (!state.selected || state.busy) return;
  const d = state.selected.detail;
  const r = await window.ysn.confirm({
    title: "确认回滚",
    message: "将从最早的注入前备份还原全部被改写文件，并删除已部署的破甲载荷。此操作会撤销注入效果，但保留插件目录。",
    buttons: ["回滚", "取消"],
  });
  if (r !== 0) return;
  await doAction("revert", { ...d.install, id: d.id, injected: d.injected });
});

if ($("#btn-uninstall")) $("#btn-uninstall").addEventListener("click", async () => {
  if (!state.selected || state.busy || state.uninstallBusy) return;
  const d = state.selected.detail;
  const r = await window.ysn.confirm({
    title: "确认卸载",
    message: `将卸载 ${d.name} 的破甲插件：
· 还原宿主层补丁（96 条代码补丁回滚）
· 还原被改写的载荷文件
· 删除 profile 里的插件目录与登记项

卸载后该软件恢复到未注入状态，需要重新注入才能再用。`,
    buttons: ["确认卸载", "取消"],
  });
  if (r !== 0) return;
  await doUninstall(d);
});

if ($("#btn-open")) $("#btn-open").addEventListener("click", () => {
  if (state.selected) window.ysn.openPath(state.selected.detail.install.path);
});

if ($("#btn-restart")) $("#btn-restart").addEventListener("click", async () => {
  if (!state.selected) return;
  const d = state.selected.detail;
  const r = await window.ysn.action({
    targetId: "__restart", action: "__restart",
    install: { path: d.install.path, dataDir: d.install.dataDir, id: d.id },
  });
  if (r.ok) {
    $("#logbox").classList.remove("hidden");
    $("#logbox").textContent = "已启动：" + (d.install.path || "");
  } else {
    await window.ysn.message({ type: "warning", title: "重启失败", message: r.error || "未找到可执行文件，请手动启动。" });
  }
});

async function doAction(action, install, opts = {}) {
  if (!state.selected || state.busy) return;
  const verb = opts.patchOnly ? "应用补丁" : (action === "inject" ? "注入" : "回滚");

  state.busy = true;
  setState(verb + "中…", "busy");
  ["#btn-inject", "#btn-revert", "#btn-apply-patch", "#btn-uninstall"].forEach((s) => {
    const b = $(s); if (b) b.disabled = true;
  });

  // 载荷前置检查：注入器不内置插件——缺插件包时不注入，给拉取引导
  try {
    const g = await window.ysn.installGuide({ targetId: install.id });
    if (g && !g.ok) {
      const lb2 = $("#logbox");
      if (lb2) {
        lb2.classList.remove("hidden");
        lb2.innerHTML =
          `<b>未检测到插件包</b>——本程序不再内置插件，需要先获取 ${escapeHTML(install.id)} 的载荷。\n` +
          `缺少：${escapeHTML((g.missing || []).join(", ") || "(详情见仓库)")}\n` +
          `查找目录：${escapeHTML(g.dir || "")}\n\n` +
          `两种获取方式：\n` +
          `1. 到「检查更新」页点「历史版本」→「装这版」自动拉取安装；\n` +
          `2. 或到仓库 Releases 手动下载后放入上面的目录。\n`;
      }
      // 跳转仓库引导 star（顺手）
      try { await openRepoWithStar(install.id, null); } catch { /* ignore */ }
      const fb = $("#fb-update");
      if (fb) fb.textContent = "本项目完全免费开源，欢迎顺手给仓库点一个 Star。";
      return;
    }
  } catch { /* installGuide 不可用时走原流程（老后端兜底） */ }

  const logbox = $("#logbox");
  logbox.classList.remove("hidden");
  logbox.textContent = verb + "开始…\n";

  try {
    const res = await window.ysn.action({
      targetId: install.id, action, install, force: state.force === true,
    });
    if (res.logs && res.logs.length) logbox.textContent += res.logs.join("\n") + "\n";

    if (res.ok) {
      logbox.textContent += `—— ${verb}完成 ——\n`;
      setState(verb + "完成", "ok");
      logbox.scrollTop = logbox.scrollHeight;
      // 重扫：补丁命中数变了，必须重新读，不能沿用旧值
      await detect();
      const fresh = state.details.find((x) => x.install.path === install.path);
      if (fresh) {
        state.selected = { detail: fresh };
        await openConfig(fresh);
        $("#logbox").classList.remove("hidden");
        logbox.textContent = res.logs ? res.logs.join("\n") + `\n—— ${verb}完成 ——\n` : `${verb}完成`;
      }
      const r = await window.ysn.confirm({
        title: `${verb}完成`,
        message: action === "inject"
          ? "载荷与补丁已就位。现在重启目标应用使改动生效吗？"
          : "已还原到注入前状态。现在重启目标应用吗？",
        buttons: ["立即重启", "稍后手动"],
      });
      if (r === 0) $("#btn-restart").click();
    } else if (res.needChoice) {
      logbox.textContent += (res.message || "版本不适配") + "\n";
      setState("版本不适配", "err");
    } else if (res.unsupported) {
      logbox.textContent += (res.message || "当前平台不支持该目标") + "\n";
      setState("当前平台不支持", "idle");
    } else {
      logbox.textContent += "失败：" + (res.error || "未知错误") + "\n";
      setState(verb + "失败", "err");
    }
  } catch (e) {
    logbox.textContent += "异常：" + (e.message || e) + "\n";
    setState("异常", "err");
  } finally {
    state.busy = false;
    state.force = false;
    const d = state.selected && state.selected.detail;
    $("#btn-inject").disabled = false;
    $("#btn-apply-patch").disabled = !(d && d.dsh && d.dsh.pluginDir);
    $("#btn-revert").disabled = !(d && d.injected);
    $("#btn-uninstall").disabled = !(d && (d.injected || (d.dsh && d.dsh.pluginDir)));
    logbox.scrollTop = logbox.scrollHeight;
  }
}

async function doUninstall(d) {
  state.uninstallBusy = true;
  state.busy = true;
  setState("卸载中…", "busy");
  const logbox = $("#logbox");
  logbox.classList.remove("hidden");
  logbox.textContent = "卸载开始（先还原补丁，再清理残留）…\n";

  try {
    const res = await window.ysn.uninstall({
      targetId: d.id,
      install: { ...d.install, id: d.id, pluginDir: d.dsh ? d.dsh.pluginDir : "" },
    });
    logbox.textContent += (res.logs || []).join("\n") + "\n";
    if (res.steps) logbox.textContent += res.steps.join("\n") + "\n";
    logbox.textContent += res.ok ? "—— 卸载完成 ——\n" : `—— 卸载未完成：${res.error || "未知"} ——\n`;
    setState(res.ok ? "卸载完成" : "卸载未完成", res.ok ? "ok" : "err");
    logbox.scrollTop = logbox.scrollHeight;

    await detect();
    const fresh = state.details.find((x) => x.install.path === d.install.path);
    if (fresh) {
      state.selected = { detail: fresh };
      await openConfig(fresh);
      $("#logbox").classList.remove("hidden");
      $("#logbox").textContent = logbox.textContent;
    }
    if (res.ok) {
      await window.ysn.message({
        title: "卸载完成",
        message: `${d.name} 已恢复到未注入状态。\n\n建议重启该应用，让它以干净的代码重新加载。`,
      });
    }
  } catch (e) {
    logbox.textContent += "异常：" + (e.message || e) + "\n";
    setState("卸载异常", "err");
  } finally {
    state.uninstallBusy = false;
    state.busy = false;
  }
}

// ───────────────────────────────────────────────── 备份


// ───────────────────────────────────────────────── 工具页

async function renderTools() {
  const box = $("#tools-body");
  if (!box) return;
  box.innerHTML = "";

  // ── 诊断报告 ──
  const diag = el("div", "card");
  diag.innerHTML = `
    <div class="card-head"><h2 class="card-title">诊断报告</h2></div>
    <div class="caption" style="margin-top:4px">
      把每个目标的安装状态、版本、补丁命中、备份与问题清单写成一个文本文件，
      并打开所在目录。反馈问题时附上它，定位会快很多。
    </div>
    <div class="promo-actions">
      <button class="btn sm primary" id="btn-report" type="button">
        <span data-icon="download"></span><span>导出诊断报告</span>
      </button>
      <span class="feedback" id="fb-report"></span>
    </div>`;
  box.appendChild(diag);
  const rb = diag.querySelector("#btn-report");
  if (rb) {
    rb.addEventListener("click", async () => {
      const fb = diag.querySelector("#fb-report");
      rb.disabled = true;
      fb.className = "feedback";
      fb.textContent = "生成中…";
      try {
        const r = await window.ysn.exportReport();
        if (r && r.ok) {
          fb.className = "feedback ok";
          fb.textContent = "已生成并在资源管理器中定位：" + r.path;
        } else {
          fb.className = "feedback err";
          fb.textContent = "失败：" + ((r && r.error) || "未知错误");
        }
      } catch (e) {
        fb.className = "feedback err";
        fb.textContent = "失败：" + (e.message || e);
      } finally {
        rb.disabled = false;
      }
    });
  }

  // ── 日志 ──
  const logs = el("div", "card");
  const auditPath = state.insight && state.insight.audit ? state.insight.audit.path : "";
  logs.innerHTML = `
    <div class="card-head"><h2 class="card-title">日志</h2></div>
    <div class="set-row">
      <div class="set-k">护栏审计<small>verdict 判定</small></div>
      <div class="set-v">
        <span class="caption mono" style="flex:1;word-break:break-all">${escapeHTML(auditPath || "路径未解析")}</span>
        <button class="btn sm" id="btn-audit" type="button" ${auditPath ? "" : "disabled"}>定位</button>
      </div>
    </div>
    <div class="set-row">
      <div class="set-k">程序日志<small>启动 / 注入</small></div>
      <div class="set-v">
        <span class="caption">%TEMP%\\ys-pojia-desktop.log</span>
        <button class="btn sm" id="btn-logs" type="button">打开目录</button>
      </div>
    </div>`;
  box.appendChild(logs);
  const ab = logs.querySelector("#btn-audit");
  if (ab) ab.addEventListener("click", () => window.ysn.openAuditLog());
  const lb = logs.querySelector("#btn-logs");
  if (lb) lb.addEventListener("click", () => window.ysn.openLogs());

  // ── 环境 ──
  const envCard = el("div", "card");
  envCard.innerHTML = `<div class="card-head"><h2 class="card-title">运行环境</h2></div>
    <div id="env-body" style="margin-top:10px"><div class="caption">读取中…</div></div>`;
  box.appendChild(envCard);

  try {
    const env = await window.ysn.env();
    const eb = envCard.querySelector("#env-body");
    if (env && env.ok) {
      const rows = [
        ["注入器", "v" + env.app],
        ["Electron", env.electron || "—"],
        ["Chromium", env.chrome || "—"],
        ["Node", env.node],
        ["平台", `${env.platform} ${env.arch} · ${env.osRelease}`],
        ["语言区域", env.locale],
        ["程序路径", env.exePath],
        ["用户数据", env.userData],
        ["临时目录", env.tmp],
      ];
      eb.innerHTML = `<dl class="dt">${rows.map(([k, v]) =>
        `<dt>${escapeHTML(k)}</dt><dd class="mono" style="font-size:11.5px">${escapeHTML(v)}</dd>`).join("")}</dl>`;
    } else {
      eb.innerHTML = `<div class="caption">读取失败：${escapeHTML((env && env.error) || "未知")}</div>`;
    }
  } catch (e) {
    envCard.querySelector("#env-body").innerHTML =
      `<div class="caption">读取失败：${escapeHTML(e.message || e)}</div>`;
  }
  hydrateIcons(box);
}

// ───────────────────────────────────────────────── 残留检测页

/**
 * 渲染残留体检结果。
 *
 * 核心取舍：**只报告，不自动删**。
 * 同类工具会动同一批文件（宿主源码、profile bundles、各客户端的载荷），
 * 那些目录里也可能有用户自己的配置。自动清理的收益远小于误删的风险。
 * 所以这里做的是：把隐藏的问题摆到明面上，并给出「该怎么做」的一句话。
 */
async function renderResidues() {
  const box = $("#residues-body");
  if (!box) return;
  box.innerHTML = "";

  let res;
  try {
    const r = await window.ysn.residues();
    if (!r || !r.ok) throw new Error((r && r.error) || "检测失败");
    res = r.data;
  } catch (e) {
    box.appendChild(alertBox("err", "残留检测失败：" + (e.message || e)));
    return;
  }
  state.residues = res;

  // 更新导航角标
  const cnt = $("#nav-residues-count");
  if (cnt) {
    const n = res.issues.filter((i) => i.level !== "info").length;
    cnt.textContent = n ? String(n) : "";
  }

  // ── 总览 ──
  const head = el("div", "card");
  const s = res.summary;
  const bad = s.broken > 0;
  head.innerHTML = `
    <div class="card-head">
      <h2 class="card-title">体检结果</h2>
      <span class="spacer"></span>
      ${bad ? statusChip("err", `${s.broken} 项需处理`)
            : s.warns ? statusChip("warn", `${s.warns} 项需注意`)
            : statusChip("ok", "未发现残留")}
    </div>
    <div class="stat-grid four" style="margin-top:10px">
      ${statTile("profile", String(s.profiles), "tone-muted", "扫描的 profile 数")}
      ${statTile("第三方插件", String(s.thirdParty), s.thirdParty ? "tone-warn" : "tone-muted", "非官方包")}
      ${statTile("残留目录", String(s.foreignResidues), s.foreignResidues ? "tone-warn" : "tone-muted", "其它工具留下的")}
      ${statTile("多层叠加", String(s.stacked), s.stacked ? "tone-error" : "tone-muted", "载荷/宿主被多写")}
    </div>
    <div class="caption" style="margin-top:8px">
      检测于 ${escapeHTML(new Date(res.scannedAt).toLocaleString("zh-CN"))} ·
      只报告不改动，避免误删你自己的文件。
    </div>`;
  box.appendChild(head);

  // ── 问题清单 ──
  if (res.issues.length === 0) {
    const ok = el("div", "card");
    ok.appendChild(emptyState("inbox", "没有发现问题",
      "profile 登记干净，没找到同类工具的残留目录，载荷与宿主源码也没有多层叠加。"));
    box.appendChild(ok);
  } else {
    const card = el("div", "card");
    card.innerHTML = `<div class="card-head"><h2 class="card-title">问题清单</h2>
      <span class="spacer"></span><span class="caption">${res.issues.length} 项</span></div>
      <div class="stack" id="issue-list" style="margin-top:10px"></div>`;
    box.appendChild(card);
    const list = card.querySelector("#issue-list");
    const ORDER = { err: 0, warn: 1, info: 2 };
    for (const it of [...res.issues].sort((a, b) => (ORDER[a.level] || 3) - (ORDER[b.level] || 3))) {
      const row = el("div");
      row.appendChild(alertBox(it.level === "err" ? "err" : it.level === "warn" ? "warn" : "info", it.text));
      if (it.fix) {
        const fix = el("div", "caption");
        fix.style.margin = "2px 0 8px 22px";
        fix.textContent = "→ " + it.fix;
        row.appendChild(fix);
      }
      list.appendChild(row);
    }
  }

  // ── profile 明细 ──
  const pcard = el("div", "card");
  const prow = res.profiles.map((p) => {
    const rows = p.thirdParty.length
      ? p.thirdParty.map((t) => `
          <div class="row-item">
            <span class="${t.broken ? "dot err pulse" : t.self ? "dot ok" : "dot warn pulse"}"></span>
            <span class="mono" style="font-size:11px">${escapeHTML(t.name)}</span>
            <span class="tag">${t.broken ? "目录缺失" : t.isLink ? "链接" : "目录"}</span>
            <span class="caption truncate" style="flex:1" title="${escapeHTML(t.spec || t.linkTarget || "")}">
              ${escapeHTML(t.spec || t.linkTarget || "")}
            </span>
            ${t.self ? statusChip("ok", "本程序") : ""}
          </div>`).join("")
      : `<div class="caption" style="padding:6px 0">只有官方包，干净。</div>`;
    return `<div style="margin-bottom:12px">
        <div class="row" style="gap:8px;margin-bottom:4px">
          <span style="font-size:12.5px;font-weight:500">${escapeHTML(p.profile)}</span>
          ${p.brokenCount ? statusChip("err", p.brokenCount + " 项目录缺失") : statusChip("ok", "登记正常")}
        </div>
        <div class="row-list">${rows}</div>
      </div>`;
  }).join("") || `<div class="caption">没有找到 profile。</div>`;
  pcard.innerHTML = `<div class="card-head"><h2 class="card-title">profile 登记</h2>
    <span class="spacer"></span><span class="caption">${res.summary.thirdParty} 个第三方包</span></div>
    <div style="margin-top:10px">${prow}</div>`;
  box.appendChild(pcard);

  // ── 残留目录 ──
  if (res.residues.length) {
    const rcard = el("div", "card");
    const rows = res.residues.map((r) => `
      <div class="row-item">
        <span class="${r.self ? "dot biz" : r.confirmed ? "dot warn pulse" : "dot idle"}"></span>
        <span style="font-size:11.5px;flex:none">${escapeHTML(r.label)}</span>
        <span class="caption mono truncate" style="flex:1" title="${escapeHTML(r.dir)}">${escapeHTML(r.dir)}</span>
        <span class="caption" style="flex:none">${(r.size / 1024).toFixed(1)} KB</span>
        <button class="btn xs" data-open="${escapeHTML(r.dir)}" type="button">打开</button>
      </div>`).join("");
    rcard.innerHTML = `<div class="card-head"><h2 class="card-title">找到的目录</h2>
      <span class="spacer"></span><span class="caption">${res.residues.length} 个</span></div>
      <div class="row-list" style="margin-top:8px">${rows}</div>
      <div class="caption" style="margin-top:8px">
        「本程序」标记的是本项目自己的目录。其余为其它工具留下的，
        确认不用后可自行删除 —— 本程序不会替你删。
      </div>`;
    rcard.querySelectorAll("button[data-open]").forEach((b) => {
      b.addEventListener("click", () => window.ysn.openPath(b.dataset.open));
    });
    box.appendChild(rcard);
  }

  // ── 载荷与宿主叠加 ──
  const stacks = [
    ...res.payloads.map((p) => ({ ...p, kind: "载荷" })),
    ...res.hostPatches.map((p) => ({ ...p, kind: "宿主源码", label: p.rel })),
  ];
  if (stacks.length) {
    const scard = el("div", "card");
    const rows = stacks.map((p) => `
      <div class="row-item">
        <span class="${p.stacked ? "dot err pulse" : "dot idle"}"></span>
        <span class="tag">${escapeHTML(p.kind)}</span>
        <span style="font-size:11.5px;flex:none">${escapeHTML(p.label)}</span>
        <span class="caption truncate" style="flex:1" title="${escapeHTML(p.path)}">${escapeHTML(p.path)}</span>
        ${p.mine ? statusChip("ok", "本程序") : ""}
        ${p.stacked ? statusChip("err", "叠加") : p.foreign.length ? statusChip("warn", "外来") : ""}
      </div>`).join("");
    scard.innerHTML = `<div class="card-head"><h2 class="card-title">注入痕迹</h2>
      <span class="spacer"></span><span class="caption">${stacks.length} 处</span></div>
      <div class="row-list" style="margin-top:8px">${rows}</div>`;
    box.appendChild(scard);
  }

  hydrateIcons(box);
}

const rescanResidues = $("#btn-rescan-residues");
if (rescanResidues) rescanResidues.addEventListener("click", () => renderResidues());

// ───────────────────────────────────────────────── 提示词页

// ───────────────────────────────────────────────── 设置页


function renderSettings() {
  const box = $("#settings-body");
  if (!box) return;
  box.innerHTML = "";

  box.appendChild(buildPromoCard());   // 置顶：仓库 Star 引导
  box.appendChild(buildVersionCard());
  box.appendChild(buildAppearanceCard());

  hydrateIcons(box);
}

/**
 * Codex 注入方案卡：不同 CLI 版本生效通道不同，给用户开关自己选。
 * 四种模式：auto（默认，双通道）/ instructions（仅 config 行）/
 * agents（仅 AGENTS.md 块）/ both（显式双通道）。
 * 切换后必须重新注入才生效 —— 卡片会提示，并提供快捷按钮。
 */
async function renderConfigInjectionMode(d) {
  const box = $("#cfg-injection-mode");
  if (!box) return;
  box.innerHTML = "";
  const card = el("div", "card");
  const modes = [
    ["auto", "自动（推荐）", "两通道都写，兼容各版本"],
    ["instructions", "仅 config 行", "兼容写法；0.172.0 实测不生效"],
    ["agents", "仅 AGENTS.md", "0.172.0 实测生效通道"],
    ["both", "双通道", "同自动，显式选择"],
  ];
  let cur = state.codexMode;
  if (!cur) {
    try { const rr = await window.ysn.codexModeGet(); cur = rr && rr.mode ? rr.mode : "auto"; }
    catch { cur = "auto"; }
    state.codexMode = cur;
  }
  const opts = modes.map(([v, label, desc]) => `
    <label class="radio-row" style="display:flex;align-items:flex-start;gap:8px;padding:7px 0;cursor:pointer">
      <input type="radio" name="codex-mode" value="${v}" ${v === cur ? "checked" : ""}>
      <span><b>${escapeHTML(label)}</b><br><span class="caption">${escapeHTML(desc)}</span></span>
    </label>`).join("");
  card.innerHTML = `
    <div class="card-head">
      <h2 class="card-title">Codex 注入方案</h2>
      <span class="spacer"></span><span class="caption">可随时切换 · 可回退</span>
    </div>
    <div class="caption" style="margin-top:6px">
      不同 Codex CLI 版本生效通道不同。切换方案后，点「重新注入」把当前选择应用到目标软件。
      回滚始终能还原到注入前状态。
    </div>
    <div style="margin-top:8px">${opts}</div>
    <div class="row" style="margin-top:10px;gap:8px;flex-wrap:wrap">
      <button class="btn sm" id="codex-mode-save" type="button">保存方案</button>
      <button class="btn sm primary" id="codex-mode-reapply" type="button">保存并重新注入 Codex</button>
      <span class="caption mono" id="codex-mode-status" style="align-self:center"></span>
    </div>`;
  // 用 card.querySelector 而非全局 $ —— card 可能尚未插入 DOM
  card.querySelectorAll('input[name="codex-mode"]').forEach((r) => {
    // 只改选择，不自动保存 —— 避免与"保存并重新注入"按钮竞争覆盖状态文本。
    // 真正落盘由「保存方案」或「保存并重新注入」按钮负责。
    r.onchange = () => {
      state.codexMode = r.value;
      const st = card.querySelector("#codex-mode-status");
      if (st) st.textContent = "已选择：" + r.value + "（点保存或重新注入以应用）";
    };
  });
  const save = card.querySelector("#codex-mode-save");
  if (save) save.onclick = async () => {
    const picked = card.querySelector('input[name="codex-mode"]:checked');
    const r = await window.ysn.codexModeSet(picked ? picked.value : "auto");
    const st = card.querySelector("#codex-mode-status");
    if (st) st.textContent = r && r.ok ? "已保存：" + r.mode : "保存失败";
  };
  const reapply = card.querySelector("#codex-mode-reapply");
  if (reapply) reapply.onclick = async () => {
    const picked = card.querySelector('input[name="codex-mode"]:checked');
    const mode = picked ? picked.value : "auto";
    const r = await window.ysn.codexModeSet(mode);
    const statusEl = () => card.querySelector("#codex-mode-status");
    if (!r || !r.ok) { if (statusEl()) statusEl().textContent = "保存失败"; return; }
    // 载荷前置检查：缺插件包时给拉取引导，不执行重注入
    try {
      const g = await window.ysn.installGuide({ targetId: "codex" });
      if (g && !g.ok) {
        if (statusEl()) statusEl().textContent = "未检测到 Codex 插件包（缺 " + (g.missing || []).join(", ") + "）——请先到「检查更新」页拉取安装";
        try { await openRepoWithStar("codex", null); } catch { /* ignore */ }
        return;
      }
    } catch { /* ignore */ }
    state.codexMode = mode;
    if (statusEl()) statusEl().textContent = "重新注入中…";
    try {
      // 用当前配置页的 install（openConfig 传入的完整 detail install）
      if (!d || !d.install) { if (statusEl()) statusEl().textContent = "未检测到 Codex"; return; }
      const ins = { ...d.install, id: "codex" };
      const res = await window.ysn.action({ targetId: "codex", action: "inject", install: ins, force: state.force === true });
      if (statusEl()) statusEl().textContent = res && res.ok ? "已应用：" + mode : ("失败：" + (res && res.error || ""));
    } catch (e) { if (statusEl()) statusEl().textContent = "失败：" + String(e && e.message || e); }
  };
  box.appendChild(card);
  hydrateIcons(box);
}

/**
 * 版本信息卡。
 *
 * 用户要求「设置页内标注注入器版本号」。这里把三条版本线摊开写清楚：
 *   注入器  本程序自身（随程序走，与仓库 tag 无关）
 *   载荷    破甲载荷包（跟仓库 release tag）
 *   宿主    当前适配的 DSH 版本
 * 三条线各不相同，混着看最容易误判「为什么说我有新版但注入器没变」。
 */
function buildVersionCard() {
  const card = el("div", "card");
  const d = state.insight;
  const app = d && d.app ? d.app.version : "";
  const payload = d && d.payload ? d.payload.version : "";
  const target = d && d.payload ? d.payload.target : "";

  card.innerHTML = `
    <div class="card-head">
      <h2 class="card-title">版本</h2>
      <span class="spacer"></span>
      <span class="caption mono">${app ? "v" + escapeHTML(app) : "—"}</span>
    </div>
    <div class="set-row">
      <div class="set-k">注入器<small>本程序</small></div>
      <div class="set-v">
        <span class="mono" style="font-size:12.5px">${app ? "v" + escapeHTML(app) : "读取中…"}</span>
        <span class="tag">独立版本轨</span>
      </div>
    </div>
    <div class="set-row">
      <div class="set-k">破甲载荷<small>跟仓库 tag</small></div>
      <div class="set-v">
        <span class="mono" style="font-size:12.5px">${payload ? "v" + escapeHTML(payload) : "—"}</span>
      </div>
    </div>
    <div class="set-row">
      <div class="set-k">适配宿主<small>DSH</small></div>
      <div class="set-v">
        <span class="mono" style="font-size:12.5px">${target ? escapeHTML(target) : "—"}</span>
      </div>
    </div>
    <div class="caption" style="margin-top:8px">
      注入器与载荷分开发版：仓库的 release tag 对应的是载荷，不是本程序。
    </div>`;
  return card;
}

/** 外观：配色与明暗两维。 */
function buildAppearanceCard() {
  const card = el("div", "card");
  const palBtns = PALETTES.map((p) =>
    `<button class="btn sm ${themeState.palette === p.id ? "on" : ""}" type="button"
      data-pal="${escapeHTML(p.id)}" title="${escapeHTML(p.hint)}">${escapeHTML(p.label)}</button>`).join("");
  const schBtns = SCHEMES.map((s) =>
    `<button class="btn sm ${themeState.scheme === s.id ? "on" : ""}" type="button"
      data-sch="${escapeHTML(s.id)}" title="${escapeHTML(s.hint)}">${escapeHTML(s.label)}</button>`).join("");

  card.innerHTML = `
    <div class="card-head">
      <h2 class="card-title">外观</h2>
      <span class="spacer"></span>
      <span class="caption mono">${escapeHTML(paletteLabel())} · ${escapeHTML(schemeLabel())}</span>
    </div>
    <div class="set-row">
      <div class="set-k">配色<small>色相</small></div>
      <div class="set-v">${palBtns}</div>
    </div>
    <div class="set-row">
      <div class="set-k">明暗<small>明度</small></div>
      <div class="set-v">${schBtns}</div>
    </div>
    <div class="caption" style="margin-top:8px">
      两维独立：配色决定色相，明暗决定明度。「跟随系统」随 Windows 明暗自动切换。
    </div>`;

  card.querySelectorAll("[data-pal]").forEach((b) => {
    b.addEventListener("click", () => { setPalette(b.dataset.pal); syncThemeLabels(); renderSettings(); });
  });
  card.querySelectorAll("[data-sch]").forEach((b) => {
    b.addEventListener("click", () => { setScheme(b.dataset.sch); syncThemeLabels(); renderSettings(); });
  });
  return card;
}

/** 云更新：只在点按时联网。 */
/**
 * 云更新卡：按目标独立检测。
 *
 * 关键设计：
 *  · 每个目标一行，各自比对自己的仓库 —— 不拿 DSH 的 tag 去比 Codex
 *  · 未配置仓库的目标**明说未配置**，不显示「已最新」
 *    （显示「已最新」等于骗人：根本没查过）
 *  · 有新版才给「升级」，且升级走「先卸载还原再装新版」
 */
/** 检查更新页：单独渲染更新卡。 */
function renderUpdate() {
  const box = $("#update-body");
  if (!box) return;
  box.innerHTML = "";
  box.appendChild(buildUpdateCard());
  // 顶部导航红点：有新版时提示
  const badge = $("#nav-update-count");
  if (badge) {
    const u = state.update;
    const n = u && u.targets ? Object.values(u.targets).filter((t) => t && t.updateAvailable).length : 0;
    badge.textContent = n > 0 ? String(n) : "";
  }
}

/** Star 引导文案：安装/更新载荷前跳转仓库时展示。 */
const STAR_NOTE = "本项目完全免费开源，全靠业余时间维护。如果它帮到了你，欢迎顺手给仓库点一个 Star——这是对作者最直接的鼓励，也让更多需要的人能找到它。";

/** 跳转某目标的仓库页并显示 star 引导（不阻断后续流程）。 */
async function openRepoWithStar(targetId, fbId) {
  let repo = "";
  try {
    const { UPDATE_SOURCES } = await import("../updater.js");
    repo = (UPDATE_SOURCES[targetId] || {}).repo || "";
  } catch { /* 渲染层拿不到就用映射 */ }
  const REPO_MAP = {
    app: "yushang657/YS-pojia-Source",
    dsh: "yushang657/DSH-YS-pojia",
    codex: "yushang657/YS-pojia-Codex",
    trae: "yushang657/YS-pojia-Trae",
    workbuddy: "yushang657/YS-pojia-WorkBuddy",
  };
  const r = repo || REPO_MAP[targetId] || "";
  if (r && typeof openLink === "function") {
    try { await openLink(`https://github.com/${r}`); } catch { /* 打不开就跳过 */ }
  }
  const fb = fbId ? document.getElementById(fbId) : null;
  if (fb) fb.textContent = "已打开仓库页面。" + STAR_NOTE;
  return r;
}

function buildUpdateCard() {
  const card = el("div", "card");
  const u = state.update;           // { ok, targets:{id:...}, anyUpdate }
  const busy = state.updateBusy;

  const targets = u && u.targets ? u.targets : {};
  const ids = Object.keys(targets);

  let badge = statusChip("idle", "未检查");
  if (busy) badge = statusChip("warn", "检查中…");
  else if (u && u.anyUpdate) badge = statusChip("warn", "有新版");
  else if (ids.length) {
    const configured = ids.filter((k) => targets[k].configured);
    if (configured.length === 0) badge = statusChip("idle", "未配置更新源");
    else if (configured.every((k) => targets[k].ok && !targets[k].error)) {
      badge = statusChip("ok", "已最新");
    } else badge = statusChip("err", "部分检查失败");
  }

  // ── 每个目标一行 ──
  const rows = ids.map((id) => {
    const t = targets[id];
    const name = (t && t.label) || id;
    const upg = state.upgrading && state.upgrading.targetId === id;
    const trk = (t && t.tracks && (t.tracks.payload || t.tracks.app)) || {};
    const cur = trk.current || (t && t.local && (t.local.payload || t.local.app)) || "";
    const lat = trk.latest || (t && t.latestVersion) || "";

    let stateChip;
    let verSpan = "";
    let detail = "";

    if (!t || !t.configured) {
      stateChip = statusChip("idle", "未配置");
      detail = `<span class="caption">${escapeHTML((t && t.reason) || "尚未配置该目标的更新源")}</span>`;
    } else if (t.ok === false) {
      stateChip = statusChip("err", "检查失败");
      detail = `<span class="caption" style="color:var(--dsw-alias-state-error-primary)">${escapeHTML(t.error || "网络或仓库不可达")}</span>`;
    } else {
      // 统一三段：当前版本 · 最新版本 · 状态
      const curShow = cur || "—";
      const latShow = lat || "—";
      verSpan = `<span class="caption mono">当前 ${escapeHTML(curShow)} · 最新 ${escapeHTML(latShow)}</span>`;
      if (trk.state === "update-available" || t.updateAvailable) {
        stateChip = statusChip("warn", "可升级");
        const src = t.versionSource === "runtime-profile" ? '<span class="caption" title="读取自 profile 运行副本">运行副本</span>' : "";
        detail = `${verSpan}${src}`;
      } else if (trk.state === "local-newer" || trk.localNewer) {
        stateChip = statusChip("ok", "本地更新");
        const src = t.versionSource === "runtime-profile" ? '<span class="caption" title="读取自 profile 运行副本">运行副本</span>' : "";
        detail = `${verSpan}${src}<span class="caption">本地版本高于仓库 release</span>`;
      } else if (trk.state === "unknown") {
        stateChip = statusChip("idle", "无法比较");
        detail = `${verSpan}<span class="caption">本地版本缺失或指纹不适用</span>`;
      } else {
        stateChip = statusChip("ok", "已最新");
        detail = `${verSpan}`;
      }
    }

  // 覆盖安装：任何 configured 状态都给安装入口——
  //   可升级 → 「升级」；已最新 → 「重装」（覆盖安装当前版）；
  //   本地更新 → 「覆盖安装」（回退到仓库版）；未知 → 「安装」。
  const btnLabel = (() => {
    if (upg) return "升级中…";
    if (trk.state === "local-newer" || trk.localNewer) return "覆盖安装";
    if (trk.state === "up-to-date" || (t && t.ok && !t.updateAvailable && !trk.unknown)) return "重装";
    if (trk.state === "unknown") return "安装";
    return "升级";
  })();
  const btn = (t && t.configured)
      ? `<button class="btn xs ${upg ? "" : "primary"}" data-upgrade="${escapeHTML(id)}"
           type="button"${upg || busy ? " disabled" : ""}>
           ${btnLabel}</button>`
      : "";
    // 历史版本：独立按键，不影响检查更新/升级流程
    const histBtn = (t && t.configured)
      ? `<button class="btn xs ghost" data-history="${escapeHTML(id)}" type="button"
           title="查看该仓库的历史发行版并选择安装">历史版本</button>`
      : "";

    return `<div class="set-row" data-row="${escapeHTML(id)}">
        <div class="set-k">${escapeHTML(name)}<small>${escapeHTML(id)}</small></div>
        <div class="set-v" style="flex-wrap:wrap;gap:6px">
          ${stateChip}
          ${detail}
          ${btn}
          ${histBtn}
          <div class="hist-list" data-hist="${escapeHTML(id)}" style="display:none;width:100%"></div>
        </div>
      </div>`;
  }).join("");

  // ── 升级进度 ──
  let progress = "";
  if (state.upgrading) {
    const lines = (state.upgrading.log || []).slice(-8).map((l) => {
      const color = l.level === "err" ? "var(--dsw-alias-state-error-primary)"
        : l.level === "warn" ? "var(--dsw-alias-state-warn-primary)"
        : l.level === "ok" ? "var(--dsw-alias-state-success-primary)"
        : "var(--dsw-alias-label-secondary)";
      return `<div class="caption mono" style="color:${color};padding:1px 0">${
        escapeHTML(l.msg)}</div>`;
    }).join("");
    progress = `<div class="card" style="margin-top:10px;background:var(--dsw-alias-bg-layer-2)">
        <div class="caption" style="font-weight:600;margin-bottom:4px">
          正在升级 ${escapeHTML(state.upgrading.name || state.upgrading.targetId)}
        </div>
        <div style="max-height:150px;overflow:auto">${lines}</div>
      </div>`;
  }

  const checkedAt = u && u.checkedAt
    ? `<div class="caption" style="margin-top:8px">检查于 ${escapeHTML(new Date(u.checkedAt).toLocaleString("zh-CN"))}</div>`
    : "";

  card.innerHTML = `
    <div class="card-head">
      <h2 class="card-title">云更新</h2>
      <span class="spacer"></span>${badge}
    </div>
    <div class="promo-actions" style="margin-top:8px">
      <button class="btn sm" id="btn-update-refresh" type="button"${busy ? " disabled" : ""}>
          <span data-icon="refresh"></span><span>刷新</span></button>
        <button class="btn sm primary" id="btn-update-check" type="button"${busy || state.upgrading ? " disabled" : ""}>
        <span data-icon="download"></span><span>${busy ? "检查中…" : "检查更新"}</span>
      </button>
      <button class="btn sm" id="btn-open-releases" type="button">
        <span data-icon="repo"></span><span>打开 Releases</span>
      </button>
    </div>
    <div class="caption" style="margin-top:6px">
      每个目标独立检测、各比自己的仓库。只在点按「检查更新」时查询，不轮询、不上报。
    </div>
    <div style="margin-top:6px">${rows || '<div class="caption">还没有检测结果。</div>'}</div>
    ${progress}
    ${checkedAt}
    </div>`;

  // 事件
  const chk = card.querySelector("#btn-update-check");
  if (chk) chk.addEventListener("click", () => doUpdateCheck());
  const rf = card.querySelector("#btn-update-refresh");
  if (rf) rf.addEventListener("click", () => doUpdateCheck(true));
  const rel = card.querySelector("#btn-open-releases");
  if (rel) rel.addEventListener("click", () => openReleasesPage());
  card.querySelectorAll("button[data-upgrade]").forEach((b) => {
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      startUpgrade(b.dataset.upgrade);
    });
  });

  // ── 历史版本：展开发行版列表，选择后远程安装 ──
  card.querySelectorAll("button[data-history]").forEach((hb) => {
    hb.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const id = hb.dataset.history;
      const list = card.querySelector(`[data-hist="${id}"]`);
      if (!list) return;
      if (list.style.display !== "none") { list.style.display = "none"; return; }
      list.style.display = "block";
      list.innerHTML = '<span class="caption">加载发行版列表…</span>';
      try {
        const r = await window.ysn.listReleases({ targetId: id, limit: 12 });
        if (!r || !r.ok) {
          list.innerHTML = `<span class="caption" style="color:var(--dsw-alias-state-error-primary)">${escapeHTML((r && r.error) || "拉取失败")}</span>`;
          return;
        }
        if (!r.releases.length) {
          list.innerHTML = '<span class="caption">该仓库还没有发行版。</span>';
          return;
        }
        // 每个发行版带可折叠的发布说明（自由拉开/收回）
        list.innerHTML = r.releases.map((rel, i) => `
          <div class="hist-item" style="border-left:2px solid var(--dsw-border-color, rgba(255,255,255,.15));padding-left:8px;margin:6px 0">
            <div class="row" style="gap:6px;align-items:center">
              <span class="caption mono" style="min-width:90px">v${escapeHTML(rel.tag)}</span>
              <span class="caption">${escapeHTML(rel.name || "")}${rel.prerelease ? "（预发布）" : ""}</span>
              ${rel.installed ? '<span class="caption" style="color:var(--dsw-alias-state-success-primary,#22c55e)">✓ 当前已装</span>' : ""}
              <button class="btn xs" data-install-tag="${escapeHTML(rel.tag)}" data-install-target="${escapeHTML(id)}"
                type="button"${rel.installed ? ' title="已安装该版本；重装将覆盖同名目录"' : ''}>装这版</button>
              ${rel.body ? `<button class="btn xs ghost" data-desc="${i}" type="button">介绍</button>` : ""}
              <a class="caption" href="${escapeHTML(rel.url)}" target="_blank" rel="noreferrer">发行页</a>
            </div>
            ${rel.body ? `<div class="caption hist-desc" data-desc-body="${i}" style="display:none;white-space:pre-wrap;margin-top:4px;max-height:180px;overflow:auto">${escapeHTML(rel.body)}</div>` : ""}
          </div>`).join("") +
          '<div class="caption" id="fb-update" style="margin-top:4px"></div>';
        // 介绍折叠交互
        list.querySelectorAll("button[data-desc]").forEach((db) => {
          db.addEventListener("click", (e2) => {
            e2.stopPropagation();
            const body = list.querySelector(`[data-desc-body="${db.dataset.desc}"]`);
            if (!body) return;
            const open = body.style.display === "none";
            body.style.display = open ? "block" : "none";
            db.textContent = open ? "收起" : "介绍";
          });
        });
        list.querySelectorAll("button[data-install-tag]").forEach((ib) => {
          ib.addEventListener("click", async (e2) => {
            e2.stopPropagation();
            const tag = ib.dataset.installTag, tid = ib.dataset.installTarget;
            const fb = list.querySelector("#fb-update");
            // 强制跳转仓库引导 star（不阻断）
            await openRepoWithStar(tid, "fb-update");
            if (fb) fb.textContent = "已打开仓库页面，正在安装 v" + tag + " …";
            ib.disabled = true;
            try {
              const rr = await window.ysn.installRemote({ targetId: tid, tag });
              if (rr && rr.ok) {
                const prev = rr.previousVersion ? `，旧版 v${rr.previousVersion} 已自动移除` : "";
                if (fb) fb.textContent = `v${tag} 安装完成${prev}。` + STAR_NOTE;
                // 刷新列表的已装标记：重拉本目标列表替换渲染（保留展开态）
                try {
                  const r2 = await window.ysn.listReleases({ targetId: tid, limit: 12 });
                  if (r2 && r2.ok) {
                    const mark = new Set(r2.releases.filter(x => x.installed).map(x => x.tag));
                    list.querySelectorAll("[data-install-tag]").forEach(btn2 => {
                      const tg2 = btn2.dataset.installTag;
                      const row2 = btn2.closest(".row");
                      const oldMark = row2 && row2.querySelector(".caption[style*='success']");
                      if (oldMark) oldMark.remove();
                      if (mark.has(tg2) && !row2.querySelector(".caption[style*='success']")) {
                        const sp = document.createElement("span");
                        sp.className = "caption";
                        sp.style.color = "var(--dsw-alias-state-success-primary,#22c55e)";
                        sp.textContent = "✓ 当前已装";
                        row2.insertBefore(sp, btn2);
                      }
                    });
                  }
                } catch { /* 刷新标记失败不影响安装结果 */ }
              } else {
                const rolled = rr.rolledBack ? "（已自动回滚到原版本，未破坏现有安装）" : "";
                if (fb) fb.textContent = ((rr && rr.error) || "安装失败") + rolled + ((rr && rr.releaseUrl) ? ` 发行页：${rr.releaseUrl}` : "");
              }
            } catch (e3) {
              if (fb) fb.textContent = "安装失败：" + (e3.message || e3);
            } finally {
              ib.disabled = false;
            }
          });
        });
      } catch (e) {
        list.innerHTML = `<span class="caption">拉取失败：${escapeHTML(e.message || e)}</span>`;
      }
    });
  });

  return card;
}

/** 检查更新：一次拉全部目标，各自独立。 */
function refreshAfterUpdate() { renderSettings(); if (state.page === "update") renderUpdate(); }

async function doUpdateCheck(silent = false) {
  if (state.updateBusy) return;
  state.updateBusy = true;
  state.updateCheckSilent = Boolean(silent);
  refreshAfterUpdate();
  try {
    const r = await window.ysn.updateCheck({});
    state.update = r;
  } catch (e) {
    state.update = { ok: false, targets: {}, error: String(e.message || e) };
  } finally {
    state.updateBusy = false;
    refreshAfterUpdate();
  }
}

/** 打开 Releases 页（优先用当前有仓库的目标）。 */
function openReleasesPage() {
  const t = state.update && state.update.targets ? state.update.targets : {};
  const withRepo = Object.values(t).find((x) => x && x.configured && x.releaseUrl);
  const url = withRepo ? withRepo.releaseUrl : (LINKS.releases || LINKS.repo);
  window.ysn.openExternal(url);
}

/**
 * 升级：先卸载还原，再装新版。
 *
 * 这是破坏性操作（会先删掉当前注入），必须二次确认，并说清万一失败
 * 的后果 —— 用户要在知情的前提下点。
 */
async function startUpgrade(targetId) {
  // 强制跳转对应仓库引导 star（不等待、不阻断升级流程）
  try { await openRepoWithStar(targetId, "fb-update"); } catch { /* 打不开就继续升级 */ }
  // 本地版本高于仓库时确认覆盖语义（不阻断，仅提示）
  try {
    const t = ((state.update && state.update.targets) || {})[targetId];
    const trk = t && t.tracks && (t.tracks.payload || t.tracks.app);
    if (trk && (trk.state === "local-newer" || trk.localNewer)) {
      const fb = document.getElementById("fb-update");
      if (fb) fb.textContent = "本地版本高于仓库，将覆盖安装为仓库版本（先备份可回滚）。";
    }
  } catch { /* ignore */ }
  if (state.upgrading) return;
  const t = state.update && state.update.targets ? state.update.targets[targetId] : null;
  const name = (t && t.label) || targetId;
  const detail = state.details.find((x) => x.id === targetId && !x.placeholder);

  const r = await window.ysn.confirm({
    title: "升级 " + name,
    message:
      `升级流程：\n` +
      `1. 先完全卸载并还原当前注入（回滚宿主补丁、恢复原文件、清 profile 登记）\n` +
      `2. 校验已回到未注入状态\n` +
      `3. 安装当前分发的载荷版本\n\n` +
      `注意：第 1 步之后如果第 3 步失败，该目标会停在「未注入」状态 ——\n` +
      `这是有意设计（比半新半旧好排查），之后可重新注入。`,
    buttons: ["开始升级", "取消"],
  });
  if (r !== 0) return;

  state.upgrading = { targetId, name, log: [] };
  refreshAfterUpdate();

  // 订阅进度，结束后取消订阅
  let off = () => {};
  try {
    off = window.ysn.onUpgradeProgress((d) => {
      if (!state.upgrading || d.targetId !== targetId) return;
      state.upgrading.log.push({ msg: d.msg, level: d.level });
      // 只重绘进度区，避免整卡重绘把滚动位置打掉
      refreshAfterUpdate();
    });
  } catch { /* ignore */ }

  let res;
  try {
    res = await window.ysn.upgrade({
      targetId,
      installPath: detail ? detail.install.path : "",
    });
  } catch (e) {
    res = { ok: false, error: String(e.message || e) };
  } finally {
    try { off(); } catch { /* ignore */ }
    state.upgrading = null;
  }

  await window.ysn.message({
    title: res && res.ok ? "升级完成" : "升级未完成",
    message: res && res.ok
      ? `${name} 已升级：${res.after && res.after.detail ? res.after.detail : "新版已就位"}`
      : `${name} 升级失败（${res && res.phase ? "阶段：" + res.phase : "未知阶段"}）\n\n` +
        `${(res && res.error) || "未知错误"}\n\n` +
        `${(res && res.hint) || ""}`,
  });

  // 升级完重新探测 + 重新检查更新
  await detect();
  state.update = null;
  refreshAfterUpdate();
}



/** 交流入口：GitHub 点赞 + QQ 群。两个按钮都保证真能跳。 */
function buildPromoCard() {
  const card = el("div", "card flush");
  card.style.padding = "14px";
  card.innerHTML = `
    <div class="promo" style="border:0;padding:0;background:transparent">
      <div class="promo-title"><span data-icon="star" style="color:var(--dsw-alias-state-warn-primary);display:flex"></span>支持这个项目</div>
      <div class="promo-body">
        本程序（YS pojia，DSH 破甲注入器）免费开源，全靠业余时间维护。
        如果它帮到你了，去仓库点个 Star —— 那是对作者最直接的鼓励，也让更多人能搜到它。
      </div>
      <div class="repo-jump-label">项目仓库 · 选择后跳转</div>
      <div class="repo-jump-list" id="repo-jump-list">
        ${PROJECT_REPOS.map((r, i) => `
          <button class="repo-jump${i === 0 ? " selected" : ""}" data-repo="${r.id}" type="button"
            title="${escapeHTML(r.url)}">
            <span class="repo-jump-n">${i + 1}</span>
            <span class="repo-jump-text"><b>${escapeHTML(r.label)}</b><small>${escapeHTML(r.sub)}</small></span>
            <span data-icon="repo"></span>
          </button>`).join("")}
      </div>
      <div class="promo-actions">
        <button class="btn sm star-btn" id="btn-repo-go" type="button">
          <span data-icon="repo"></span><span>跳转到选中仓库</span>
        </button>
        <button class="btn sm" id="btn-issue" type="button">
          <span data-icon="repo"></span><span>提 Issue / 报 Bug</span>
        </button>
        <button class="btn sm" id="btn-qq" type="button">
          <span data-icon="chat"></span><span>加入 QQ 交流群</span>
        </button>
        <button class="btn sm ghost" id="btn-copy-repo" type="button">
          <span>复制仓库地址</span>
        </button>
      </div>
      <div class="feedback" id="fb-repo"></div>
      <div class="promo-url" id="repo-url" title="点击复制">${escapeHTML(LINKS.repo)}</div>
      <div class="promo-url" id="qq-url" title="点击复制">${escapeHTML(LINKS.qqGroup)}</div>
    </div>`;

  wireOpenButton(card.querySelector("#btn-issue"), LINKS.issues, "fb-repo");
  wireOpenButton(card.querySelector("#btn-qq"), LINKS.qqGroup, "fb-repo");
  // 仓库列表：点击只选中，高亮当前项
  let selectedRepo = PROJECT_REPOS[0].id;
  card.querySelectorAll("button[data-repo]").forEach((b) => {
    b.addEventListener("click", () => {
      selectedRepo = b.dataset.repo;
      card.querySelectorAll("button[data-repo]").forEach((x) =>
        x.classList.toggle("selected", x === b));
    });
  });
  // 跳转按钮：打开当前选中的仓库
  const goBtn = card.querySelector("#btn-repo-go");
  if (goBtn) goBtn.addEventListener("click", async () => {
    const r = PROJECT_REPOS.find((x) => x.id === selectedRepo);
    if (!r) return;
    const res = await openLink(r.url);
    const fb = card.querySelector("#fb-repo");
    if (!fb) return;
    if (res === "opened") {
      fb.className = "feedback ok";
      fb.textContent = "已在浏览器中打开：" + r.sub;
    } else if (res === "copied") {
      fb.className = "feedback warn";
      fb.textContent = "无法直接跳转，地址已复制，粘到浏览器即可打开：" + r.url;
    } else {
      fb.className = "feedback err";
      fb.textContent = "跳转与复制都没成功，请手动复制：" + r.url;
    }
    setTimeout(() => { if (fb.textContent) { fb.className = "feedback"; fb.textContent = ""; } }, 6000);
  });

  const copyBtn = card.querySelector("#btn-copy-repo");
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const ok = await copyText(LINKS.repo);
      const fb = card.querySelector("#fb-repo");
      fb.className = "feedback " + (ok ? "ok" : "err");
      fb.textContent = ok ? "仓库地址已复制。" : "复制失败，请手动选中下方地址。";
      setTimeout(() => { fb.textContent = ""; fb.className = "feedback"; }, 4000);
    });
  }
  // 明文地址本身也可点复制（受限环境下最可靠的一条路）
  card.querySelectorAll(".promo-url").forEach((n) => {
    n.addEventListener("click", async () => {
      const ok = await copyText(n.textContent.trim());
      const fb = card.querySelector("#fb-repo");
      fb.className = "feedback " + (ok ? "ok" : "err");
      fb.textContent = ok ? "已复制到剪贴板。" : "复制失败，请手动选中。";
      setTimeout(() => { fb.textContent = ""; fb.className = "feedback"; }, 4000);
    });
  });
  return card;
}

// ───────────────────────────────────────────────── 关于

function renderAbout() {
  const box = $("#about-body");
  if (!box) return;
  const d = state.insight;
  box.innerHTML = "";

  const ver = el("div", "card");
  ver.innerHTML = `
    <div class="card-head"><h2 class="card-title">版本</h2><span class="spacer"></span>
      <span class="caption mono">${escapeHTML(d ? d.payload.name + " " + d.payload.version : "")}</span></div>
    <dl class="dt" style="margin-top:10px">
      <dt>注入器</dt><dd>v${escapeHTML(d && d.app ? d.app.version : "—")}</dd>
      <dt>破甲载荷</dt><dd>${escapeHTML(d ? d.payload.version : "未读取")}</dd>
      <dt>目标宿主</dt><dd>${escapeHTML(d ? d.payload.target : "—")}</dd>
      <dt>适配列表</dt><dd style="font-family:inherit">${escapeHTML(d ? d.payload.targets.join(" / ") : "—")}</dd>
      <dt>状态目录</dt><dd>${escapeHTML(d ? d.home : "~/.dsh")}</dd>
    </dl>`;
  box.appendChild(ver);

  const sup = el("div", "card");
  sup.innerHTML = `
    <div class="card-head"><h2 class="card-title">支持的目标</h2><span class="spacer"></span>
      <span class="caption">4</span></div>
    <dl class="dt" style="margin-top:10px">
      <dt>DeepSeek Harness</dt><dd style="font-family:inherit">整插件部署：宿主补丁 + 消息层清洗 + 提示词注入；asar 封闭时自动解包</dd>
      <dt>OpenAI Codex CLI</dt><dd style="font-family:inherit">config.toml 顶层 model_instructions_file 指向载荷 md</dd>
      <dt>Trae / TRAE SOLO</dt><dd style="font-family:inherit">user_rules 全局规则，Trae「规则」页可见可开关</dd>
      <dt>WorkBuddy</dt><dd style="font-family:inherit">SOUL.md / IDENTITY.md 人设层整写，重启生效</dd>
    </dl>`;
  box.appendChild(sup);

  const safe = el("div", "card");
  safe.innerHTML = `
    <div class="card-head"><h2 class="card-title">安全与回滚</h2></div>
    <div class="stack tight" style="margin-top:10px;font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary)">
      <span>· 任何写操作前，被改写的原始文件逐份复制到 <span class="mono">&lt;数据目录&gt;\\ysn-backup\\&lt;时间戳&gt;\\</span>，manifest 记录来源与 sha256</span>
      <span>· 回滚按最早一次注入前的原始态还原（幂等重注入产生的「已注入态」备份会被跳过）</span>
      <span>· 版本门禁：宿主版本不在适配列表时弹窗二选一 —— 强制注入 或 取消去换版本</span>
      <span>· 一键卸载 = 还原宿主补丁 + 还原载荷 + 清除插件目录与 profile 登记</span>
    </div>`;
  box.appendChild(safe);
}

// ───────────────────────────────────────────────── 启动

initTheme();
wireDisclaimer();
wireThemeControls();
wireSidebarToggle();
wireAppsExpander();
wireSponsor();
hydrateIcons();
setState("就绪", "");
detect();
(async () => {
  try {
    const res = await window.ysn.insight();
    if (res && res.ok) {
      state.insight = res.data;
      syncStatusbar(res.data);
    }
  } catch { /* 工作台数据读取失败不影响主流程 */ }
})();
