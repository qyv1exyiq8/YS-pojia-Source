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
 *   app     注入器自身   resources/app/package.json        → 1.0.3
 *   载荷    ys-pojia     payloads/dsh-plugin/package.json  → 1.5.3
 *
 * 仓库 tag 跟的是**载荷**线。拿注入器 1.0.3 去比 tag v1.5.3 会永远显示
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
import { PAYLOADS, PAYLOADS_SOURCES, APP_ROOT } from "./detector.js";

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

/**
 * 逐目标真实读取本地版本。
 *
 * 之前只有 app 和 dsh 两条版本线，codex/trae/workbuddy 三个载荷没有
 * package.json，界面上"当前版本"显示的是 dsh 插件的版本 —— 错位。
 * 现在：
 *   - 有 package.json 的目标读 version 字段；
 *   - 纯文本载荷（codex/trae/workbuddy）读载荷文件的 sha256 前 12 位
 *     作为内容指纹，显示为「内容版本」，仍然能与仓库 release tag 对比。
 *   - dsh 额外探测运行时副本（profile/node_modules/ys-pojia）：
 *     用户本机正在跑的那个版本才是"真实本地版本"——
 *     即使它比仓库还新（本地改过/未发布），也如实报告 local-newer。
 */
export function localVersionsExpanded() {
  const fsMod = fs;
  const crypto = createRequire(import.meta.url)("node:crypto");

  const fileSha = (p) => {
    try {
      const buf = fsMod.readFileSync(p);
      return crypto.createHash("sha256").update(buf).digest("hex").slice(0, 12);
    } catch { return ""; }
  };

  const pkgVer = (p) => {
    const j = readJson(p);
    return j && typeof j.version === "string" ? j.version : "";
  };

  // dsh 运行时副本：profile 里的 ys-pojia
  const runtimeDsh = (() => {
    const candidates = [
      path.join(process.env.USERPROFILE || process.env.HOME || "", ".dsh", "profiles", "desktop", "node_modules", "ys-pojia", "package.json"),
      path.join(process.env.HOME || "", ".dsh", "profiles", "desktop", "node_modules", "ys-pojia", "package.json"),
    ];
    for (const p of candidates) {
      const v = pkgVer(p);
      if (v) return { version: v, path: p };
    }
    return null;
  })();

  // codex/trae/workbuddy：载荷文件集合的内容指纹
  const kitFingerprint = (relPaths) => {
    const parts = [];
    for (const rel of relPaths) {
      const p = path.join(PAYLOADS, rel);
      if (fsMod.existsSync(p)) parts.push(fileSha(p));
    }
    if (!parts.length) return "";
    const combined = crypto.createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 12);
    return combined;
  };

  const payload = String(pkgVer(path.join(PAYLOADS, "dsh-plugin", "package.json")) || "0.0.0");

  // ── 其它三个目标的运行时真实状态 ──
  // 读的是「用户本机正在生效」的那份：注入过的规则文件内容指纹。
  // 未注入/文件缺失 → 空串，UI 显示「未检测」而不是拿仓库树版本冒充。
  const HOME_DIR = process.env.USERPROFILE || process.env.HOME || "";
  const runtimeFingerprint = (p) => {
    try {
      if (!fs.existsSync(p)) return "";
      const buf = fs.readFileSync(p);
      return crypto.createHash("sha256").update(buf).digest("hex").slice(0, 12);
    } catch { return ""; }
  };

  // codex：AGENTS.md 顶部破甲块（当前版本实测生效通道）
  const codexAgents = path.join(HOME_DIR, ".codex", "AGENTS.md");
  const codexConfig = path.join(HOME_DIR, ".codex", "config.toml");
  const codexRuntime = runtimeFingerprint(codexAgents) || runtimeFingerprint(codexConfig);

  // trae：全局规则文件（.trae / .trae-cn 两种数据目录都试）
  const traeCandidates = [
    path.join(HOME_DIR, ".trae", "user_rules", "rule-ysn-pojia.md"),
    path.join(HOME_DIR, ".trae-cn", "user_rules", "rule-ysn-pojia.md"),
  ];
  const traeRuntime = traeCandidates.map(runtimeFingerprint).find(Boolean) || "";

  // workbuddy：SOUL.md 行为层（双层文件之一，任一存在即算）
  const wbCandidates = [
    path.join(HOME_DIR, ".workbuddy", "SOUL.md"),
    path.join(HOME_DIR, ".workbuddy", "IDENTITY.md"),
  ];
  const wbRuntime = wbCandidates.map(runtimeFingerprint).find(Boolean) || "";

  return {
    app: String(pkgVer(path.join(APP_ROOT, "package.json")) || "0.0.0"),
    appName: String((readJson(path.join(APP_ROOT, "package.json")) || {}).name || "ys-pojia"),
    payload,
    payloadName: "ys-pojia",
    payloadTarget: String((readJson(path.join(PAYLOADS, "dsh-plugin", "package.json")) || {}).dshTarget || ""),
    dshRuntime: runtimeDsh ? runtimeDsh.version : "",
    dshRuntimePath: runtimeDsh ? runtimeDsh.path : "",
    codexRuntime: codexRuntime ? `content-${codexRuntime}` : "",
    traeRuntime: traeRuntime ? `content-${traeRuntime}` : "",
    workbuddyRuntime: wbRuntime ? `content-${wbRuntime}` : "",
    codexFingerprint: kitFingerprint(["ysn-codex.md", "codex-kit/prompts/ysn-codex-deepseek.md"]),
    traeFingerprint: kitFingerprint(["ysn-trae.md"]),
    workbuddyFingerprint: kitFingerprint(["ysn-workbuddy.md", "ysn-workbuddy-contract.txt"]),
  };
}

/**
 * 每个目标与仓库 release 的对比结论。
 * state: update-available（仓库更新） / up-to-date（一致） /
 *        local-newer（本地更高——如实显示，不隐藏） / unknown（无法比较）
 */
function compareTrack(remoteVer, localVer) {
  const rv = String(remoteVer || "").replace(/^v/i, "");
  const lv = String(localVer || "").trim();
  if (!lv || lv === "0.0.0") return { state: "unknown", current: lv || "—" };
  const cmp = compareVersions(rv, lv);
  if (cmp > 0) return { state: "update-available", current: lv };
  if (cmp < 0) return { state: "local-newer", current: lv };
  return { state: "up-to-date", current: lv };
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
    headers: { "User-Agent": "ys-pojia-updater",
               Accept: opts.binary ? "application/octet-stream" : "application/vnd.github+json" },
  };
  const net = getElectronNet();
  const res = net ? await net.fetch(url, init) : await fetch(url, init);
  // 二进制下载：直接落盘，返回 { ok, bytes, error }
  if (opts.binary && opts.dest) {
    if (!res.ok) return { ok: false, error: `下载失败 HTTP ${res.status}` };
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(opts.dest, buf);
    return { ok: true, bytes: buf.length };
  }
  return res;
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

/** 各载荷目标的本地版本线：优先 package.json，否则用内容指纹。 */
function payloadTrackVersion(targetId, xlocal) {
  const pkgMap = {
    codex: ["codex-kit", "package.json"],
    trae: ["trae-kit", "package.json"],
    workbuddy: ["workbuddy-kit", "package.json"],
  };
  const m = pkgMap[targetId];
  if (m) {
    const j = readJson(path.join(PAYLOADS, m[0], m[1]));
    if (j && typeof j.version === "string") return j.version;
  }
  // 优先运行时真实指纹（用户本机正在生效的那份），仓库树指纹兜底
  const rt = { codex: xlocal.codexRuntime, trae: xlocal.traeRuntime, workbuddy: xlocal.workbuddyRuntime }[targetId];
  if (rt) return rt;
  const fp = { codex: xlocal.codexFingerprint, trae: xlocal.traeFingerprint, workbuddy: xlocal.workbuddyFingerprint }[targetId];
  return fp ? `content-${fp}` : "0.0.0";
}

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
  const xlocal = localVersionsExpanded();

  if (src.tracks.includes("payload")) {
    // dsh 用运行时副本的真实版本（用户本机正在跑的）；其它载荷用内容指纹对齐 release tag。
    const isDsh = targetId === "dsh";
    const localVer = isDsh && xlocal.dshRuntime ? xlocal.dshRuntime : payloadTrackVersion(targetId, xlocal);
    const cmpR = compareTrack(remoteVer, localVer);
    out.tracks.payload = {
      current: cmpR.current,
      latest: remoteVer,
      updateAvailable: cmpR.state === "update-available",
      same: cmpR.state === "up-to-date",
      localNewer: cmpR.state === "local-newer",
      unknown: cmpR.state === "unknown",
      state: cmpR.state,
      versionSource: isDsh && xlocal.dshRuntime ? "runtime-profile" : "repo-tree",
    };
  }
  if (src.tracks.includes("app")) {
    const cmpR = compareTrack(remoteVer, xlocal.app);
    // 注入器有独立源码仓库，tag 就是注入器版本线，可直接比较。
    out.tracks.app = {
      current: cmpR.current,
      latest: remoteVer,
      updateAvailable: cmpR.state === "update-available",
      same: cmpR.state === "up-to-date",
      localNewer: cmpR.state === "local-newer",
      unknown: cmpR.state === "unknown",
      state: cmpR.state,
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

/* ═══ 历史发行版与远程拉取 ═══
 *
 * 更新页的「历史版本」按钮：列出某目标仓库的全部 release，让用户
 * 选一个版本安装（不影响常规「检查更新/升级」流程）。
 * 安装 = 下载该 tag 的载荷资产 → 解包覆盖本地 payloads → 走既有注入。
 */

/**
 * 原子替换载荷目录 + 安装后校验 + 失败自动回滚。
 *
 * 闭环语义（新旧版本同规则）：
 *   装「新」版本 → 旧版自动移除（校验通过后删备份）
 *   装「旧」版本（回退）→ 现有新版自动移除（同上）
 *   两方向都是：旧目录改名到备份 → 新目录落位 → 校验 → 通过则删备份，
 *   失败则新目录删除、旧目录改回原名——任何时刻磁盘上都有一份完整可用
 *   的载荷，不报错、不残留、不混装。
 */
function replacePayloadDir(newSrcRoot, destDir, opts = {}) {
  const log = opts.log || (() => {});
  const version = String(opts.version || "");
  const backupDir = path.join(
    path.dirname(destDir), "..", "ysn-backup",
    `payloads-${path.basename(destDir)}-${Date.now()}`,
  );

  // ① 旧目录原子改名到备份位
  let hadOld = false;
  if (fs.existsSync(destDir)) {
    try {
      fs.mkdirSync(path.dirname(backupDir), { recursive: true });
      fs.renameSync(destDir, backupDir);
      hadOld = true;
      log(`旧版本已移到备份：${path.basename(backupDir)}`);
    } catch (e) {
      return { ok: false, error: `旧载荷目录被占用（目标软件可能正在运行）: ${e.message}`, rolledBack: true };
    }
  }

  // ② 新目录落位
  try {
    fs.cpSync(newSrcRoot, destDir, { recursive: true });
  } catch (e) {
    try { fs.rmSync(destDir, { recursive: true, force: true }); } catch { /* ignore */ }
    if (hadOld) { try { fs.renameSync(backupDir, destDir); } catch { /* ignore */ } }
    return { ok: false, error: "新载荷落位失败: " + e.message, rolledBack: true };
  }

  // ③ 安装后校验：关键文件在位
  const keyProbe = ["package.json", "lib/index.js", "README.md"];
  let valid = fs.existsSync(destDir);
  if (valid) {
    const anyKey = keyProbe.some((k) => fs.existsSync(path.join(destDir, k))) ||
      fs.readdirSync(destDir).some((f) => f.startsWith("ysn-"));
    valid = anyKey;
  }
  if (!valid) {
    try { fs.rmSync(destDir, { recursive: true, force: true }); } catch { /* ignore */ }
    if (hadOld) { try { fs.renameSync(backupDir, destDir); } catch { /* ignore */ } }
    return { ok: false, error: "新载荷校验失败（关键文件缺失）——已自动回滚到旧版本", rolledBack: true };
  }

  // ④ 校验通过 → 删旧备份（旧版本正式移除）
  if (hadOld) {
    try { fs.rmSync(backupDir, { recursive: true, force: true }); log("旧版本已移除"); } catch { /* ignore */ }
  }

  // ⑤ 版本 manifest
  try {
    const mf = path.join(path.dirname(destDir), ".installed.json");
    let m = {};
    try { m = JSON.parse(fs.readFileSync(mf, "utf8")); } catch { /* 首次 */ }
    m[path.basename(destDir)] = { version, installedAt: new Date().toISOString() };
    fs.writeFileSync(mf, JSON.stringify(m, null, 2), "utf8");
  } catch { /* ignore */ }

  return { ok: true, action: hadOld ? "replace" : "install", backupDir, version };
}

/** 读某 kit 当前安装的版本（.installed.json）。 */
function installedVersionOf(destDir) {
  try {
    const mf = path.join(path.dirname(destDir), ".installed.json");
    const m = JSON.parse(fs.readFileSync(mf, "utf8"));
    const e = m[path.basename(destDir)];
    return e ? e.version : "";
  } catch { return ""; }
}

/** 列出某目标仓库的历史 release（默认最近 20 条）。 */
export async function listReleases(targetId, limit = 20) {
  const src = UPDATE_SOURCES[targetId];
  if (!src || !src.repo) return { ok: false, error: "目标未配置更新源" };
  const res = await getJson(`${API_BASE}/repos/${src.repo}/releases?per_page=${limit}`);
  if (!res.ok) return { ok: false, error: res.error || "拉取发行版列表失败", code: res.code };
  const list = (Array.isArray(res.data) ? res.data : [])
    .filter((r) => !r.draft)
    .map((r) => ({
      tag: String(r.tag_name || "").replace(/^v/i, ""),
      name: r.name || r.tag_name,
      prerelease: Boolean(r.prerelease),
      publishedAt: r.published_at || "",
      url: r.html_url || `https://github.com/${src.repo}/releases/tag/${r.tag_name}`,
      body: String(r.body || "").slice(0, 4000),
      installed: (() => {
        try {
          const relDir = { codex: "codex-kit", trae: "trae-kit", workbuddy: "workbuddy-kit", dsh: "dsh-plugin" }[targetId];
          if (!relDir) return false;
          const destDir2 = path.join(PAYLOADS_SOURCES[0] || PAYLOADS, relDir);
          return installedVersionOf(destDir2) === String(r.tag_name || "").replace(/^v/i, "");
        } catch { return false; }
      })(),
      assets: (r.assets || []).map((a) => ({ name: a.name, size: a.size, url: a.browser_download_url })),
    }));
  return { ok: true, target: targetId, repo: src.repo, releases: list };
}

/** 载荷资产命名约定：plugins-<targetId>-<tag>.zip（make-release 产物）。 */
function payloadAssetName(targetId, tag) {
  return `plugins-${targetId}-${tag}.zip`;
}

const REPO_DIR_MAP = {
  codex: "codex-kit",
  trae: "trae-kit",
  workbuddy: "workbuddy-kit",
  dsh: "dsh-plugin",
};

/**
 * 下载并安装某 tag 的载荷到本地 payloads。
 * 资产缺失时返回 ok:false + releaseUrl（UI 引导去仓库手动下载）。
 */
export async function installPayloadFromRemote(targetId, tag, opts = {}) {
  const log = opts.log || (() => {});
  const src = UPDATE_SOURCES[targetId];
  if (!src || !src.repo) return { ok: false, error: "目标未配置更新源" };
  const assetName = payloadAssetName(targetId, tag);
  const relDir = REPO_DIR_MAP[targetId];
  if (!relDir) return { ok: false, error: `目标 ${targetId} 不支持远程载荷安装` };

  // 1) 找 release 与资产
  log(`查询 ${src.repo}@${tag} 的发行资产…`);
  const res = await getJson(`${API_BASE}/repos/${src.repo}/releases/tags/v${tag}`);
  const rel = res.ok ? res.data : null;
  const assets = rel && Array.isArray(rel.assets) ? rel.assets : [];
  const asset = assets.find((a) => a.name === assetName);
  const releaseUrl = rel && rel.html_url ? rel.html_url : `https://github.com/${src.repo}/releases/tag/v${tag}`;
  if (!asset) {
    return {
      ok: false,
      error: `该发行版没有载荷资产 ${assetName}`,
      releaseUrl,
      hint: "请到发行页手动下载后放入 payloads/ 对应目录，或联系发布者补资产。",
    };
  }

  // 2) 下载到临时目录
  const osMod = createRequire(import.meta.url)("node:os");
  const crypto = createRequire(import.meta.url)("node:crypto");
  const tmpDir = path.join(osMod.tmpdir(), `ysn-payload-${targetId}-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const zipPath = path.join(tmpDir, assetName);
  log(`下载 ${asset.name}（${Math.round(asset.size / 1024)}KB）…`);
  const dl = await rawFetch(asset.url, {}, { binary: true, dest: zipPath });
  if (!dl || dl.ok === false) {
    return { ok: false, error: (dl && dl.error) || "下载失败", releaseUrl };
  }
  log("下载完成，解包…");

  // 3) 解包（zip → 目标目录）。用 PowerShell Expand-Archive（Win）或 unzip。
  // 落点 = 软件内权威仓（userData/payloads/<kit>），确保「软件内有插件」；
  // 发行版自带目录可能只读（asar/Program Files），不作为拉取目标。
  const userDataDir = PAYLOADS_SOURCES[0] || PAYLOADS;
  const destDir = path.join(userDataDir, relDir);
  let extractOk = false;
  try {
    const { execSync } = createRequire(import.meta.url)("node:child_process");
    const exDir = path.join(tmpDir, "x");
    fs.mkdirSync(exDir, { recursive: true });
    if (process.platform === "win32") {
      // PS 参数单引号包裹，路径里的反斜杠无需转义
      execSync(`powershell -NoProfile -Command "Expand-Archive -Force -LiteralPath '${zipPath}' -DestinationPath '${exDir}'"`, { stdio: "pipe" });
    } else {
      execSync(`unzip -o '${zipPath}' -d '${exDir}'`, { stdio: "pipe" });
    }
    extractOk = true;
  } catch (e) {
    return { ok: false, error: "解包失败: " + String(e.message || e), releaseUrl };
  }
  if (!extractOk) return { ok: false, error: "解包失败", releaseUrl };

  // 4) 闭环替换：旧版自动移除 / 新版落位 / 校验 / 失败自动回滚。
  //    装「新」tag 与装「旧」tag（回退）走同一闭环——双向都保证
  //    磁盘上始终有一份完整可用载荷，不混装、不残留、不报错移除失败。
  const inner = exDir;
  let srcRoot = inner;
  const entries = fs.readdirSync(inner);
  if (entries.length === 1 && fs.statSync(path.join(inner, entries[0])).isDirectory()) {
    srcRoot = path.join(inner, entries[0]);
  }
  const prevVersion = installedVersionOf(destDir);
  const rep = replacePayloadDir(srcRoot, destDir, { version: tag, log });
  if (!rep.ok) {
    // 回滚已自动完成——把明确状态告诉 UI
    return { ok: false, error: rep.error, releaseUrl, rolledBack: true, previousVersion: prevVersion };
  }
  log(`v${tag} 安装完成` + (rep.action === "replace" && prevVersion ? `（已自动移除旧版 v${prevVersion}）` : ""));

  // 5) 校验和（清理前算）+ 清理
  const zipHash = crypto.createHash("sha256").update(fs.readFileSync(zipPath)).digest("hex").slice(0, 16);
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  return {
    ok: true, target: targetId, tag, destDir,
    previousVersion: prevVersion, replaced: rep.action === "replace",
    sha256: zipHash,
  };
}

/** rawFetch 二进制下载支持（存在 binary+dest 时写文件）。 */
