/**
 * 主题偏好 —— 两个正交维度，不是六个写死的主题。
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  为什么是「调色板 × 明暗」而不是「六选一」
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  调色板（palette）  决定色相：DSW 原生蓝 / 极光青绿
 *  明暗（scheme）     决定明度：浅色 / 深色 / 跟随系统
 *
 *  两维相乘是 6 种组合，但真正的 token 只有 2 套色相 × 2 套明度 = 4 组，
 *  由 CSS 的 `[data-palette][data-scheme]` 选择器组合出来。若写成六个独立
 *  主题块，任何一处改色都要改六遍，必然漏。
 *
 *  与 极光青 的差异：极光青 只有单一调色板的明暗两档（daisyUI theme）。
 *  这里保留双调色板，因为本项目原本就对齐 DSH 宿主的 --dsw-* 语义色，
 *  直接替掉会让用户在主程序与工作台之间看出色差。
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  持久化
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  纯渲染层偏好，存 localStorage，不走主进程 —— 切主题多一次 IPC 往返
 *  只会变慢，还引入一个本来不存在的失败面。
 *  默认 scheme = system：首屏跟随 Windows 主题，用户显式选过才覆盖。
 *
 *  启动时在 <head> 里同步执行一次 apply()，避免深色系统上闪一下白。
 */

const KEY_PALETTE = "ysn.palette";
const KEY_SCHEME = "ysn.scheme";

export const PALETTES = [
  { id: "dsw", label: "DSW 原生", hint: "对齐 DeepSeek Harness 宿主的 --dsw-* 语义色" },
  { id: "aurora", label: "极光青", hint: "青绿强调，深浅两档均实测达标" },
];

export const SCHEMES = [
  { id: "system", label: "跟随系统", hint: "随 Windows 明暗自动切换" },
  { id: "light", label: "浅色", hint: "固定浅色" },
  { id: "dark", label: "深色", hint: "固定深色" },
];

function readStored(key, allowed, fallback) {
  try {
    const v = localStorage.getItem(key);
    if (v && allowed.includes(v)) return v;
  } catch { /* localStorage 不可用（隐私模式）：用默认 */ }
  return fallback;
}

export const themeState = {
  palette: readStored(KEY_PALETTE, PALETTES.map((p) => p.id), "dsw"),
  scheme: readStored(KEY_SCHEME, SCHEMES.map((s) => s.id), "system"),
};

let mediaQuery = null;
const listeners = new Set();

function systemPrefersDark() {
  try { return window.matchMedia("(prefers-color-scheme: dark)").matches; } catch { return false; }
}

/** 当前实际生效的明暗（system 解析成 light/dark）。 */
export function effectiveScheme() {
  return themeState.scheme === "system" ? (systemPrefersDark() ? "dark" : "light") : themeState.scheme;
}

/** 把状态写到 <html> 上。CSS 全部依赖这两个属性选择器。 */
export function applyTheme() {
  const root = document.documentElement;
  root.dataset.palette = themeState.palette;
  root.dataset.scheme = effectiveScheme();
  // 让原生控件（滚动条、表单、输入法候选）也跟着走
  root.style.colorScheme = effectiveScheme();
  for (const fn of listeners) {
    try { fn(); } catch { /* 单个订阅者报错不影响其它 */ }
  }
}

export function setPalette(id) {
  if (!PALETTES.some((p) => p.id === id)) return;
  themeState.palette = id;
  try { localStorage.setItem(KEY_PALETTE, id); } catch { /* 忽略 */ }
  applyTheme();
}

export function setScheme(id) {
  if (!SCHEMES.some((s) => s.id === id)) return;
  themeState.scheme = id;
  try { localStorage.setItem(KEY_SCHEME, id); } catch { /* 忽略 */ }
  applyTheme();
}

/** 在调色板之间轮转（点同一个按钮循环，减少界面上的按钮数量）。 */
export function cyclePalette() {
  const i = PALETTES.findIndex((p) => p.id === themeState.palette);
  setPalette(PALETTES[(i + 1) % PALETTES.length].id);
}

/** 在明暗之间轮转：system → light → dark → system。 */
export function cycleScheme() {
  const i = SCHEMES.findIndex((s) => s.id === themeState.scheme);
  setScheme(SCHEMES[(i + 1) % SCHEMES.length].id);
}

/** 订阅主题变化（用于重绘依赖具体色值的少量内联样式）。 */
export function onThemeChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 启动时调用一次：应用当前偏好 + 监听系统主题变化。 */
export function initTheme() {
  applyTheme();
  try {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => { if (themeState.scheme === "system") applyTheme(); };
    if (mediaQuery.addEventListener) mediaQuery.addEventListener("change", handler);
    else if (mediaQuery.addListener) mediaQuery.addListener(handler); // 老 WebView 回退
  } catch { /* 没有 matchMedia：跟随系统这一档退化为启动时快照 */ }
}

export function paletteLabel(id = themeState.palette) {
  return (PALETTES.find((p) => p.id === id) || {}).label || id;
}

export function schemeLabel(id = themeState.scheme) {
  if (id === "system") return `跟随系统 · ${effectiveScheme() === "dark" ? "深" : "浅"}`;
  return id === "dark" ? "深色" : "浅色";
}
