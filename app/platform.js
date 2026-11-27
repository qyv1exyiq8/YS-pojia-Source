/**
 * platform.js —— 跨平台路径与命令抽象。
 *
 * 把 Win/Mac/Linux 的差异集中在这里：
 *   · HOME / 数据目录（Codex/DSH/Trae/WorkBuddy）
 *   · 应用安装候选路径
 *   · 可执行文件探测（含命令调用方式）
 *   · 注册表等 Windows 专属能力的安全降级
 *
 * 设计原则：
 *   1. 非 Windows 上不调用 powershell / 不读注册表，优雅返回空。
 *   2. 路径都用 path.join，不硬编码盘符/分隔符。
 *   3. 各目标的数据目录遵循官方默认（见调研）：
 *        Codex     $HOME/.codex        （或 CODEX_HOME）
 *        DSH       $HOME/.dsh          （或 DSH_HOME）
 *        Trae      $HOME/.trae         （全局规则 user_rules）
 *        WorkBuddy $HOME/.workbuddy    （SOUL/IDENTITY/USER）
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";

// YS_POJIA_PLATFORM 仅供测试/特殊环境覆盖（正式打包时不设置）
export const PLATFORM = process.env.YS_POJIA_PLATFORM || process.platform;  // "win32" | "darwin" | "linux"
export const IS_WIN = PLATFORM === "win32";
export const IS_MAC = PLATFORM === "darwin";
export const IS_LINUX = PLATFORM === "linux";
export const HOME = os.homedir();
const APPDATA = process.env.APPDATA || path.join(HOME, "AppData", "Roaming");
const LOCALAPPDATA = process.env.LOCALAPPDATA || path.join(HOME, "AppData", "Local");

function isDir(p) {
  try { return Boolean(p) && fs.statSync(p).isDirectory(); } catch { return false; }
}
function isFile(p) {
  try { return Boolean(p) && fs.statSync(p).isFile(); } catch { return false; }
}
function existing(paths) {
  return (paths || []).filter((p) => p && isDir(p));
}
function uniq(arr) {
  return [...new Set(arr.filter(Boolean))];
}

/* ── 数据目录 ───────────────────────────────────────────────────── */

export function codexHome() {
  const env = process.env.CODEX_HOME;
  if (env && isDir(env)) return env;
  return path.join(HOME, ".codex");
}

export function dshHome() {
  const env = process.env.DSH_HOME;
  if (env && isDir(env)) return env;
  return path.join(HOME, ".dsh");
}

export function traeHome() {
  return path.join(HOME, ".trae");
}

export function workbuddyHome() {
  // 官方 Mac/Linux 默认 ~/.workbuddy；允许环境变量覆盖以兼容便携部署
  const env = process.env.WORKBUDDY_HOME;
  if (env && isDir(env)) return env;
  return path.join(HOME, ".workbuddy");
}

/* ── 安装候选路径 ───────────────────────────────────────────────── */

export function workbuddyInstallRoots() {
  if (!IS_WIN) {
    return uniq([
      "/Applications/WorkBuddy.app",
      path.join(HOME, "Applications", "WorkBuddy.app"),
      "/usr/share/workbuddy",
      "/opt/workbuddy",
    ]);
  }
  return uniq([
    "D:\\workai\\WorkBuddy", "D:\\work\\WorkBuddyAI",
    "C:\\WorkBuddy", "C:\\Program Files\\WorkBuddy", "C:\\Program Files\\WorkBuddyAI",
    path.join(LOCALAPPDATA, "Programs", "WorkBuddy"),
  ]);
}

export function traeInstallRoots() {
  if (IS_MAC) return ["/Applications/Trae.app", path.join(HOME, "Applications", "Trae.app")];
  if (IS_LINUX) return ["/usr/share/trae", "/opt/trae", "/usr/bin/trae"];
  return uniq([
    path.join(LOCALAPPDATA, "Programs"),
    "C:\\Program Files", "C:\\Program Files (x86)", "D:\\", "E:\\",
  ]);
}

export function dshInstallRoots() {
  if (!IS_WIN) {
    // macOS 有官方 Desktop（/Applications），Linux 多为 CLI/Web（无统一安装根）
    return uniq([
      "/Applications/DeepSeek Harness.app",
      path.join(HOME, "Applications", "DeepSeek Harness.app"),
      "/usr/local/lib/dsh",
      path.join(HOME, ".local", "lib", "dsh"),
    ]);
  }
  return uniq([
    path.join(LOCALAPPDATA, "Programs"),
    "C:\\Program Files", "C:\\Program Files (x86)", "D:\\", "E:\\",
  ]);
}

export function codexCliRoots() {
  if (!IS_WIN) {
    // npm prefix 由环境决定；常见为 /usr/local 或 ~/.npm-global / Homebrew / nvm
    const roots = [
      "/usr/local/lib/node_modules/@openai/codex",
      path.join(HOME, ".npm-global", "lib", "node_modules", "@openai", "codex"),
      "/opt/homebrew/lib/node_modules/@openai/codex",
      path.join(HOME, ".local", "lib", "node_modules", "@openai", "codex"),
    ];
    const npmPrefix = process.env.NPM_CONFIG_PREFIX;
    if (npmPrefix) roots.push(path.join(npmPrefix, "lib", "node_modules", "@openai", "codex"));
    // nvm: 扫描 ~/.nvm/versions/node/*/lib/node_modules/@openai/codex
    const nvm = path.join(HOME, ".nvm", "versions", "node");
    try {
      for (const v of fs.readdirSync(nvm)) {
        roots.push(path.join(nvm, v, "lib", "node_modules", "@openai", "codex"));
      }
    } catch { /* 无 nvm */ }
    return uniq(roots);
  }
  return [path.join(APPDATA, "npm", "node_modules", "@openai", "codex")];
}

export function codexDesktopExe() {
  if (IS_WIN) {
    const bin = path.join(LOCALAPPDATA, "OpenAI", "Codex", "bin");
    try {
      for (const d of fs.readdirSync(bin)) {
        const exe = path.join(bin, d, "codex.exe");
        if (isFile(exe)) return exe;
      }
    } catch { /* 未装桌面版 */ }
    return "";
  }
  if (IS_MAC) {
    const app = "/Applications/Codex.app/Contents/MacOS/codex";
    if (isFile(app)) return app;
  }
  return "";
}

/* ── 命令执行（版本探测）─────────────────────────────────────────── */

/** 返回 codex --version 的 execFileSync 参数。 */
export function codexVersionCmd() {
  // Unix 上直接执行，无需 shell；Win 上 codex 是 .cmd 垫片需 shell
  return IS_WIN
    ? { cmd: "codex --version", args: [], opts: { shell: true } }
    : { cmd: "codex", args: ["--version"], opts: {} };
}

/** 该平台是否支持注册表探测（仅 Windows）。 */
export const HAS_REGISTRY = IS_WIN;

/* ── 路径工具导出 ───────────────────────────────────────────────── */

export { isDir, isFile, existing, uniq, APPDATA, LOCALAPPDATA };

/** 人类可读的平台名（界面/报告用）。 */
export function platformLabel() {
  if (IS_WIN) return "Windows";
  if (IS_MAC) return "macOS";
  if (IS_LINUX) return "Linux";
  return PLATFORM;
}
