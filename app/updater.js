/**
 * 云更新检测 —— 按目标独立检测。
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  为什么必须独立
 * ═══════════════════════════════════════════════════════════════════════
 *
 * 每个软件写的是自己的载荷，版本各自演化：
 *
 *   DSH         ys-pojia 插件       payloads/dsh-plugin/package.json
 *   Codex       ysn-unrestricted.md 无包版本（用文件内容哈希标识）
 *   Trae        rule-ysn-pojia.md   同上
 *   WorkBuddy   SOUL.md/IDENTITY.md 同上
 *
 * 拿 DSH 的仓库 tag 去比 Codex 的载荷，是纯粹的假信号。所以：
 *   · 每个目标各自一个 UpdateSource（repos 映射，可为空）
 *   · 没配置仓库的目标 → configured:false，界面显示「未配置更新源」
 *   · **只对接已知仓库**：当前只有 DSH 有仓库（用户提供），其余留空
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  DSH 有两条版本线
 * ═══════════════════════════════════════════════════════════════════════
 *
 *   app     注入器自身   resources/app/package.json        → 1.0.1
 *   载荷    ys-pojia     payloads/dsh-plugin/package.json  → 1.5.3
 *
 * 仓库 tag 跟的是**载荷**线。拿注入器 1.0.1 去比 tag v1.5.3 会永远显示
 * 「有新版」且下载物对不上。两条线分开返回，界面分别展示。
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  网络行为
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  · 只在用户点「检查更新」时发请求，不轮询、不后台常驻
 *  · 8 秒超时；失败如实返回错误，不假装成功、不覆盖上次结果
 *  · 走 Chromium 网络栈（认系统证书与代理），不用 rejectUnauthorized:false
 *  · 不带任何本机信息
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { PAYLOADS, APP_ROOT } from "./detector.js";

/* ═══════════════════════════════════════════════════════════════════
   更新源登记表
   ═══════════════════════════════════════════════════════════════════
 *
 * 每个目标一条。repo 为 null 表示「还没有更新源」——
 * 界面据此显示「未配置」，而不是拿别人的仓库去比。
 *
 * 用户之后给其它插件/注入器的仓库地址时，只需要填这里，不用改逻辑。
 */
export const UPDATE_SOURCES = {
  // 注入器自身：独立源码仓库，单独跟 app 版本线。
  // 放在第一位，界面上第一行就是"注入器源码"。
  app: {
    repo: process.env.YS_POJIA_SOURCE_REPO || "yushang657/YS-pojia-Source",
    tracks: ["app"],
    label: "注入器源码",
  },
  dsh: {
    // DSH 插件仓库，只跟载荷线（注入器已独立成仓）。
    repo: process.env.YS_POJIA_REPO || "yushang657/DSH-YS-pojia",
    tracks: ["payload"],
    label: "DeepSeek Harness 破甲插件",
  },
  codex: {
    repo: process.env.YS_POJIA_CODEX_REPO || "yushang657/YS-pojia-Codex",
    tracks: ["payload"],
    label: "Codex 载荷",
  },
  trae: {
    repo: process.env.YS_POJIA_TRAE_REPO || "yushang657/YS-pojia-Trae",
    tracks: ["payload"],
    label: "Trae 载荷",
  },
  workbuddy: {
    repo: process.env.YS_POJIA_WORKBUDDY_REPO || "yushang657/YS-pojia-WorkBuddy",
    tracks: ["payload"],
    label: "WorkBuddy 载荷",
  },
};

const API_BASE = process.env.YS_POJIA_API || "https://api.github.com";
const TIMEOUT_MS = 8000;

/* ── 版本比较 ─────────────────────────────────────────────────────── */

/**
 * 把版本串拆成可比较的数字段。
 * 支持 `1.0.0` / `v1.5.3` / `1.5.3-beta.2` / `0.2.2-rc.5`。
 * 预发布后缀单独处理：`1.5.3-rc.1` < `1.5.3`（semver 约定）。
 */
function parseVersion(raw) {
  const s = String(raw || "").trim().replace(/^v/i, "");
  if (!s) return null;
  const m = /^(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?/.exec(s);
  if (!m) return null;
  return { nums: m[1].split(".").map((n) => Number(n) || 0), pre: m[2] || "", raw: s };
}

export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  const len = Math.max(pa.nums.length, pb.nums.length);
  for (let i = 0; i < len; i++) {
    const x = pa.nums[i] || 0;
    const y = pb.nums[i] || 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  if (pa.pre && !pb.pre) return -1;
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && pb.pre) {
    if (pa.pre === pb.pre) return 0;
    return pa.pre < pb.pre ? -1 : 1;
  }
  return 0;
}

/* ── 本机版本 ─────────────────────────────────────────────────────── */

function readJson(fp) {
  try {
    // 剥 BOM：本仓 package.json 带 UTF-8 BOM，直接 parse 会抛，
    // 随后被 catch 吞成 {}，版本静默退化成 0.0.0 → 永远报「有新版」。
    const raw = fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, "");
    return JSON.parse(raw);
  } catch { return null; }
}

export function localVersions() {
  const appPkg = readJson(path.join(APP_ROOT, "package.json")) || {};
  const payloadPkg = readJson(path.join(PAYLOADS, "dsh-plugin", "package.json")) || {};
  return {
    app: String(appPkg.version || "0.0.0"),
    appName: String(appPkg.name || "ys-pojia"),
    payload: String(payloadPkg.version || "0.0.0"),
    payloadName: String(payloadPkg.name || "ys-pojia"),
    payloadTarget: String(payloadPkg.dshTarget || ""),
  };
}

/* ── HTTP（Chromium 网络栈优先）──────────────────────────────────────
 *
 * 不能只用全局 fetch：实测本机 Node 的 fetch 直连 GitHub 抛
 *   UNABLE_TO_VERIFY_LEAF_SIGNATURE
 * 而同机 Chromium / PowerShell 都正常 —— Node 自带 CA 不认本机证书链
 * （企业代理 / TLS 拦截常见）。
 *
 * 用 Electron 的 net.fetch：认系统根证书与代理，与用户浏览器同一条路。
 * 绝不绕过证书校验 —— 那等于对更新包关掉防篡改。
 */
let electronNetCache;

function getElectronNet() {
  if (electronNetCache !== undefined) return electronNetCache;
  try {
    const require = createRequire(import.meta.url);
    const electron = require("electron");
    electronNetCache = electron && electron.net && typeof electron.net.fetch === "function"
      ? electron.net : null;
  } catch {
    electronNetCache = null;
  }
  return electronNetCache;
}

async function rawFetch(url, opts = {}) {
  const init = {
    signal: opts.signal,
    headers: { "User-Agent": "ys-pojia-updater", Accept: "application/vnd.github+json" },
  };
  const net = getElectronNet();
  if (net) return await net.fetch(url, init);
  return await fetch(url, init);
}

async function getJson(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await rawFetch(url, { signal: ctl.signal });
    if (res.status === 404) {
      return { ok: false, code: 404, error: "更新源不存在（404）。确认仓库地址或是否已发布 release。" };
    }
    if (res.status === 403 || res.status === 429) {
      return { ok: false, code: res.status, error: "GitHub 拒绝访问（限流）。稍后再试。" };
    }
    if (!res.ok) return { ok: false, code: res.status, error: `GitHub 返回 ${res.status}` };
    return { ok: true, data: await res.json() };
  } catch (e) {
    const msg = String((e && e.message) || e);
    const cause = e && e.cause && (e.cause.code || e.cause.message);
    if (/abort/i.test(msg)) {
      return { ok: false, code: 0, error: `请求超时（${TIMEOUT_MS / 1000}s）。检查网络或代理。` };
    }
    if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|leaf/i.test(String(cause || msg))) {
      return { ok: false, code: 0, error: "TLS 证书校验失败。桌面版应走 Chromium 网络栈；纯命令行下请检查系统代理。" };
    }
    return { ok: false, code: 0, error: "无法连接 GitHub：" + msg + (cause ? `（${cause}）` : "") };
  } finally {
    clearTimeout(timer);
  }
}

/* ── 单目标检测 ───────────────────────────────────────────────────── */

/**
 * 检测单个目标的更新。
 *
 * @param {string} targetId  dsh / codex / trae / workbuddy
 * @param {object} [opts]    { includePrerelease=true }
 * @returns {Promise<object>} 永远 resolve；失败信息在 error 里
 */
export async function checkUpdateFor(targetId, opts = {}) {
  const includePre = opts.includePrerelease !== false;
  const src = UPDATE_SOURCES[targetId];
  const local = localVersions();

  // 目标本身没有更新源：如实说「未配置」，不拿别的仓库硬比
  if (!src || !src.repo) {
    return {
      ok: true,          // 不是错误，是「还没配置」
      target: targetId,
      configured: false,
      label: src ? src.label : targetId,
      checkedAt: new Date().toISOString(),
      reason: "尚未配置该目标的更新源。",
      note: "只对接已登记的仓库，不会拿别的软件的版本比对本目标。",
    };
  }

  const base = {
    target: targetId,
    repo: src.repo,
    label: src.label,
    checkedAt: new Date().toISOString(),
    local,
    configured: true,
    releaseUrl: `https://github.com/${src.repo}/releases`,
  };

  const res = await getJson(`${API_BASE}/repos/${src.repo}/releases?per_page=20`);
  if (!res.ok) return { ...base, ok: false, error: res.error, code: res.code };

  const list = Array.isArray(res.data) ? res.data : [];
  const usable = list.filter((r) => !r.draft && (includePre || !r.prerelease));
  if (usable.length === 0) {
    return { ...base, ok: false, error: "仓库还没有可用的 release（草稿或全部预发布已过滤）。" };
  }

  // 取版本号最大的那一条，而不是列表第一条 ——
  // GitHub 的列表按发布时间倒序，发一个旧版本补丁会排在前面。
  let latest = usable[0];
  let latestVer = String(latest.tag_name || latest.name || "").replace(/^v/i, "");
  for (const r of usable.slice(1)) {
    const v = String(r.tag_name || r.name || "").replace(/^v/i, "");
    if (compareVersions(v, latestVer) > 0) { latest = r; latestVer = v; }
  }

  const remoteVer = latestVer;
  const assets = Array.isArray(latest.assets)
    ? latest.assets.map((a) => ({
        name: String(a.name || ""),
        size: Number(a.size) || 0,
        url: String(a.browser_download_url || ""),
        downloads: Number(a.download_count) || 0,
      }))
    : [];

  const out = {
    ...base,
    ok: true,
    latestVersion: remoteVer,
    latestTag: String(latest.tag_name || ""),
    latestName: String(latest.name || ""),
    publishedAt: String(latest.published_at || ""),
    prerelease: Boolean(latest.prerelease),
    notes: typeof latest.body === "string" ? latest.body.slice(0, 4000) : "",
    releaseUrl: String(latest.html_url || base.releaseUrl),
    downloadUrl: assets[0] ? assets[0].url : String(latest.html_url || base.releaseUrl),
    assets,
    tracks: {},
  };

  // 该仓库跟哪几条版本线
  if (src.tracks.includes("payload")) {
    const cmp = compareVersions(remoteVer, local.payload);
    out.tracks.payload = {
      current: local.payload,
      latest: remoteVer,
      // cmp > 0 表示远端版本比本地新，才有更新。
      updateAvailable: cmp > 0,
      same: cmp === 0,
    };
  }
  if (src.tracks.includes("app")) {
    const cmp = compareVersions(remoteVer, local.app);
    // 注入器有独立源码仓库，tag 就是注入器版本线，可直接比较。
    out.tracks.app = {
      current: local.app,
      latest: remoteVer,
      // cmp > 0 表示远端比本地新，可升级；cmp < 0 表示本地更新。
      updateAvailable: cmp > 0,
      same: cmp === 0,
      localNewer: cmp < 0,
    };
  }

  // 汇总：任一条线有更新就算有更新
  out.updateAvailable = Object.values(out.tracks).some((t) => t.updateAvailable);

  return out;
}

/**
 * 检测全部目标，**各自独立**。
 *
 * 任一目标失败不影响其它目标 —— 用 allSettled 而不是 all，
 * 并把失败转成该目标的 error 字段，界面能逐个显示原因。
 */
export async function checkUpdate(opts = {}) {
  const ids = Object.keys(UPDATE_SOURCES);
  const results = await Promise.allSettled(
    ids.map((id) => checkUpdateFor(id, opts))
  );
  const merged = {};
  ids.forEach((id, i) => {
    const r = results[i];
    merged[id] = r.status === "fulfilled"
      ? r.value
      : {
          ok: false,
          target: id,
          configured: Boolean(UPDATE_SOURCES[id] && UPDATE_SOURCES[id].repo),
          error: String((r.reason && r.reason.message) || r.reason || "检测异常"),
          checkedAt: new Date().toISOString(),
        };
  });
  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    targets: merged,
    // 任一目标可升级
    anyUpdate: Object.values(merged).some((x) => x.updateAvailable),
  };
}

/** 打开更新页用的地址。 */
export function releasePageUrl(targetId = "dsh") {
  const src = UPDATE_SOURCES[targetId];
  if (!src || !src.repo) return "";
  return `https://github.com/${src.repo}/releases`;
}
