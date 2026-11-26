/* YS pojia —— 图标资源
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  应用图标：用真实 PNG，不再手绘 SVG
 * ═══════════════════════════════════════════════════════════════════════
 *
 * 用户提供了五个软件的真实图标（图标/ 目录），已由 tools/build_icons.py
 * 统一处理成 256px 透明 PNG，放在 ui/assets/：
 *
 *   dsh.png        白底蓝鲸 → 去白底
 *   codex.png      深底 + 白色圆角方块 + 蓝色结形 → 挖掉底与白方块
 *   trae.png       纯黑底 + 灰线方框（Trae CN）
 *   traework.png   纯黑底 + 白圆灰图（TRAE SOLO）
 *   workbuddy.png  满幅绿渐变方块 → 保留，圆角留白
 *
 * 为什么要区分 trae / traework：本机装了两套 Trae（Trae CN1 与
 * TRAE SOLO CN），它们共用同一个数据目录但**是不同产品**，图标也不同。
 * 早期两个都用同一个手绘图标，用户无法分辨点的是哪个。
 *
 * 注意：PNG 走相对路径引用于 <img>，Electron 下 file:// 协议可直接加载，
 * 不需要额外协议注册。图片缺失时退回内置 SVG，不至于显示裂图。
 */

/* ── 真实图标（PNG）───────────────────────────────────────────────── */
export const APP_IMAGES = {
  dsh: "assets/dsh.png",
  codex: "assets/codex.png",
  // Trae 有两种：CN 版与 SOLO 版，图标不同
  trae: "assets/trae.png",
  traework: "assets/traework.png",
  workbuddy: "assets/workbuddy.png",
};

/* ── 退回用的内置 SVG（PNG 加载失败时）───────────────────────────────
 * 品牌色底 + 简单符号，保证任何情况下都有可辨识的图形。 */
export const ICONS = {
  dsh: {
    bg: "linear-gradient(135deg,#4D6BFE 0%,#2B44D9 100%)",
    svg: `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" aria-hidden="true">
      <path d="M3.6 13.4c0-3.9 3.2-7 7.1-7 3.2 0 5.9 2 6.8 4.9.3.9 1 1.5 2 1.5.6 0 1.1.5 1.1 1.1s-.5 1.1-1.1 1.1h-1.2c-.5 2.6-2.8 4.5-5.6 4.5-1.5 0-2.8-.5-3.9-1.4l-1.9 1.5c-.3.2-.7 0-.7-.4l.2-2.1c-1.7-1-2.8-2.6-2.8-4.2z"
        fill="#fff" fill-opacity=".95"/>
      <circle cx="9.4" cy="11.6" r="1.05" fill="#2B44D9"/>
    </svg>`,
  },
  codex: {
    bg: "linear-gradient(135deg,#4B5BE0 0%,#2B44D9 100%)",
    svg: `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" aria-hidden="true">
      <g stroke="#fff" stroke-width="1.7" stroke-linecap="round" opacity=".95">
        <path d="M12 3.4a4.3 4.3 0 0 1 3.7 2.1"/><path d="M18.5 7.2a4.3 4.3 0 0 1 .1 4.3"/>
        <path d="M18.6 14.8A4.3 4.3 0 0 1 14.9 17"/><path d="M12 20.6a4.3 4.3 0 0 1-3.7-2.1"/>
        <path d="M5.5 16.8a4.3 4.3 0 0 1-.1-4.3"/><path d="M5.4 9.2A4.3 4.3 0 0 1 9.1 7"/>
      </g>
      <circle cx="12" cy="12" r="2.5" stroke="#fff" stroke-width="1.5" fill="none" opacity=".9"/>
    </svg>`,
  },
  trae: {
    bg: "linear-gradient(135deg,#2D2D33 0%,#151519 100%)",
    svg: `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" aria-hidden="true">
      <rect x="4.6" y="5.6" width="14.8" height="12.8" rx="2.6" stroke="#fff" stroke-width="1.7" opacity=".92"/>
      <circle cx="9.4" cy="12" r="1.5" fill="#fff" opacity=".9"/>
      <circle cx="14.6" cy="12" r="1.5" fill="#fff" opacity=".9"/>
    </svg>`,
  },
  traework: {
    bg: "linear-gradient(135deg,#3A3A42 0%,#1D1D22 100%)",
    svg: `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8" stroke="#fff" stroke-width="1.6" opacity=".9"/>
      <rect x="8.6" y="9.4" width="6.8" height="5.2" rx="1.2" stroke="#fff" stroke-width="1.5" opacity=".85"/>
      <path d="M10.4 12h3.2" stroke="#fff" stroke-width="1.5" stroke-linecap="round" opacity=".8"/>
    </svg>`,
  },
  workbuddy: {
    bg: "linear-gradient(135deg,#14C79B 0%,#0B9E77 100%)",
    svg: `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" aria-hidden="true">
      <path d="M4.2 8.2l2.3 7.6c.1.4.5.7.9.7s.8-.3.9-.7l1.6-5.2c.1-.4.5-.7.9-.7s.8.3.9.7l1.6 5.2c.1.4.5.7.9.7s.8-.3.9-.7l2.3-7.6"
        stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" opacity=".96"/>
      <circle cx="18.4" cy="6.6" r="1.5" fill="#fff" opacity=".85"/>
    </svg>`,
  },
  unknown: {
    bg: "linear-gradient(135deg,#7d8590 0%,#57606a 100%)",
    svg: `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" aria-hidden="true">
      <rect x="4.5" y="4.5" width="15" height="15" rx="4" stroke="#fff" stroke-width="1.7" opacity=".9"/>
      <path d="M9.5 12h5M12 9.5v5" stroke="#fff" stroke-width="1.7" stroke-linecap="round" opacity=".9"/>
    </svg>`,
  },
};

/**
 * 解析某个目标该用哪张图标。
 *
 * Trae 的两个安装要分开：路径里含 "SOLO" 或 "TRAE SOLO" 的用 traework，
 * 其余用 trae。判据用安装路径而非显示名，因为两者的显示名可能相同。
 */
export function resolveImageKey(targetId, installPath = "") {
  if (targetId !== "trae") return targetId;
  const p = String(installPath).toUpperCase();
  return /SOLO/.test(p) ? "traework" : "trae";
}

/* ── 导航图标（15px 描边，与文字同色）────────────────────────────── */
export const NAV_ICONS = {
  gauge: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.8 16.5a8.4 8.4 0 1 1 16.4 0"/><path d="M12 16.5l3.6-4.6"/><circle cx="12" cy="16.5" r="1.3" fill="currentColor" stroke="none"/></svg>`,
  apps: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/></svg>`,
  backups: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 7.5c0-1.4 3.8-2.5 8.5-2.5s8.5 1.1 8.5 2.5-3.8 2.5-8.5 2.5-8.5-1.1-8.5-2.5z"/><path d="M3.5 7.5v9c0 1.4 3.8 2.5 8.5 2.5s8.5-1.1 8.5-2.5v-9"/><path d="M3.5 12c0 1.4 3.8 2.5 8.5 2.5s8.5-1.1 8.5-2.5"/></svg>`,
  about: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r=".9" fill="currentColor" stroke="none"/></svg>`,
  back: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 6.5L9 12l5.5 5.5"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v4.4h-4.4"/></svg>`,
  shield: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5l7 2.6v5.4c0 4.3-2.9 7.4-7 8.9-4.1-1.5-7-4.6-7-8.9V6.1z"/><path d="M9.2 12.1l2 2 3.6-3.9"/></svg>`,
  undo: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 8.5L4.8 12l3.7 3.5"/><path d="M4.8 12h9.4a5 5 0 0 1 0 10H9.5"/></svg>`,
  folder: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.8 7.4c0-.8.6-1.4 1.4-1.4h3.4l1.9 2h7.3c.8 0 1.4.6 1.4 1.4v7.2c0 .8-.6 1.4-1.4 1.4H5.2c-.8 0-1.4-.6-1.4-1.4z"/></svg>`,
  power: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 4.2v6.6"/><path d="M17.4 6.9a7.2 7.2 0 1 1-10.8 0"/></svg>`,
  check: `<svg viewBox="0 0 24 24" width="9" height="9" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>`,
  terminal: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M7 9.5l3 2.5-3 2.5"/><path d="M12.5 15h4"/></svg>`,
  book: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.2c0-.7.6-1.2 1.2-1.2H11v15H5.2c-.7 0-1.2-.5-1.2-1.2z"/><path d="M20 5.2c0-.7-.5-1.2-1.2-1.2H13v15h5.8c.7 0 1.2-.5 1.2-1.2z"/></svg>`,
  /* 插件面板：拼图块 */
  puzzle: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 4.5a2 2 0 0 1 4 0V6h3a1 1 0 0 1 1 1v3h1.5a2 2 0 0 1 0 4H17.5v3a1 1 0 0 1-1 1h-3v1.5a2 2 0 0 1-4 0V18h-3a1 1 0 0 1-1-1v-3H4.5a2 2 0 0 1 0-4H6.5V7a1 1 0 0 1 1-1h2z"/></svg>`,
  layers: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5l8 4.2-8 4.2-8-4.2z"/><path d="M4 12.3l8 4.2 8-4.2"/><path d="M4 16.5l8 4.2 8-4.2"/></svg>`,
  grid: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h10"/></svg>`,
  search: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.8" cy="10.8" r="6.4"/><path d="M15.5 15.5L20 20"/></svg>`,
  /* 侧栏折叠/展开：双箭头 */
  collapse: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 8.5L10 12l4.5 3.5"/><path d="M18.5 8.5L14 12l4.5 3.5"/></svg>`,
  expand: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 8.5L14 12l-4.5 3.5"/><path d="M5.5 8.5L10 12l-4.5 3.5"/></svg>`,
  /* 分组折叠箭头（默认指向右，展开时 rotate 90° 朝下） */
  chevron: `<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>`,
  /* 配色：三滴墨（调色板语义） */
  palette: `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.6c3.4 3.2 5.6 5.9 5.6 8.4a5.6 5.6 0 1 1-11.2 0c0-2.5 2.2-5.2 5.6-8.4z"/><circle cx="9.6" cy="13" r="1" fill="currentColor" stroke="none"/><circle cx="14.2" cy="14.6" r="1" fill="currentColor" stroke="none"/></svg>`,
  /* 明暗：半明半暗圆 */
  sun: `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="7.4"/><path d="M12 4.6a7.4 7.4 0 0 1 0 14.8z" fill="currentColor" stroke="none"/></svg>`,
  /* 更新：下载箭头 + 底托（云更新语义） */
  download: `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v9"/><path d="M8.4 9.8L12 13.4l3.6-3.6"/><path d="M4.8 16.6v1.6c0 .8.6 1.4 1.4 1.4h11.6c.8 0 1.4-.6 1.4-1.4v-1.6"/></svg>`,
  /* 设置：齿轮 */
  settings: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 14.4a1.6 1.6 0 0 0 .32 1.77l.06.06a1.94 1.94 0 1 1-2.74 2.74l-.06-.06a1.6 1.6 0 0 0-1.77-.32 1.6 1.6 0 0 0-.97 1.46V20a1.94 1.94 0 1 1-3.88 0v-.1a1.6 1.6 0 0 0-1.05-1.46 1.6 1.6 0 0 0-1.77.32l-.06.06a1.94 1.94 0 1 1-2.74-2.74l.06-.06a1.6 1.6 0 0 0 .32-1.77 1.6 1.6 0 0 0-1.46-.97H4a1.94 1.94 0 1 1 0-3.88h.1a1.6 1.6 0 0 0 1.46-1.05 1.6 1.6 0 0 0-.32-1.77l-.06-.06a1.94 1.94 0 1 1 2.74-2.74l.06.06a1.6 1.6 0 0 0 1.77.32H9.9a1.6 1.6 0 0 0 .97-1.46V4a1.94 1.94 0 1 1 3.88 0v.1a1.6 1.6 0 0 0 .97 1.46 1.6 1.6 0 0 0 1.77-.32l.06-.06a1.94 1.94 0 1 1 2.74 2.74l-.06.06a1.6 1.6 0 0 0-.32 1.77v.04a1.6 1.6 0 0 0 1.46.97H20a1.94 1.94 0 1 1 0 3.88h-.1a1.6 1.6 0 0 0-1.46.97z"/></svg>`,
  /* 卸载：垃圾桶 */
  trash: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9.5 7V4.8c0-.5.4-.8.9-.8h3.2c.5 0 .9.3.9.8V7"/><path d="M6 7l.9 12c0 .6.5 1 1.1 1h8c.6 0 1.1-.4 1.1-1L18 7"/><path d="M10 11v5M14 11v5"/></svg>`,
  /* 星标 */
  star: `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" stroke="none"><path d="M12 3.6l2.5 5.1 5.6.8-4.1 4 1 5.6L12 16.4 7 19.1l1-5.6-4.1-4 5.6-.8z"/></svg>`,
  /* 聊天 / 群 */
  chat: `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.4 12.6c0 3.7-3.8 6.7-8.4 6.7-1 0-2-.1-2.9-.4L4.6 20.4l1.2-3.4C4.5 15.8 3.6 14.3 3.6 12.6c0-3.7 3.8-6.7 8.4-6.7s8.4 3 8.4 6.7z"/></svg>`,
  /* 代码仓库 */
  repo: `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 19c-4.3 1.3-4.3-2.5-6-3m12 5v-3.9a3.4 3.4 0 0 0-.9-2.6c3-.3 6.2-1.5 6.2-6.7A5.2 5.2 0 0 0 19 4.6a4.9 4.9 0 0 0-.1-3.6S17.6.6 15 2.4a12.3 12.3 0 0 0-6 0C6.4.6 5.1 1 5.1 1A4.9 4.9 0 0 0 5 4.6a5.2 5.2 0 0 0-1.4 3.6c0 5.2 3.2 6.4 6.2 6.7A3.4 3.4 0 0 0 9 17.4V21"/></svg>`,
};

/* 状态/提示图标（14px） */
export const ALERT_ICONS = {
  warn: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 8.5v5"/><circle cx="12" cy="16.6" r=".9" fill="currentColor" stroke="none"/><path d="M12 3.6L21 19.4H3z" stroke-linejoin="round"/></svg>`,
  err: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8.6"/><path d="M12 8v5"/><circle cx="12" cy="16.2" r=".9" fill="currentColor" stroke="none"/></svg>`,
  ok: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.6"/><path d="M8.6 12.3l2.3 2.3 4.5-4.9"/></svg>`,
  info: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8.6"/><path d="M12 11v5.2"/><circle cx="12" cy="8" r=".9" fill="currentColor" stroke="none"/></svg>`,
};

/* 空态大图标（24px） */
export const EMPTY_ICONS = {
  case: `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M8 12h8M8 15h5"/></svg>`,
  search: `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.4 15.4L20 20"/></svg>`,
  inbox: `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 12.5h4l1.6 2.4h5.8l1.6-2.4h4"/><path d="M5.4 5.5h13.2l1.9 7v4.5a2 2 0 0 1-2 2H5.5a2 2 0 0 1-2-2V12.5z"/></svg>`,
  book: `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.2c0-.7.6-1.2 1.2-1.2H11v15H5.2c-.7 0-1.2-.5-1.2-1.2z"/><path d="M20 5.2c0-.7-.5-1.2-1.2-1.2H13v15h5.8c.7 0 1.2-.5 1.2-1.2z"/></svg>`,
};
