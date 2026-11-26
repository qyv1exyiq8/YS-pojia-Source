/**
 * ys-pojia 探测引擎 —— 扫描本机已安装的 AI 软件与注入状态。
 *
 * 四类目标：
 *   dsh        DeepSeek Harness（桌面 Electron / Web / 社区版）
 *   codex      OpenAI Codex CLI（~/.codex）
 *   trae       Trae / Trae CN / TRAE SOLO CN（VSCode 派生，用户规则 + 项目规则）
 *   workbuddy  WorkBuddy / WorkBuddy AI（~/.workbuddy）
 *
 * 每个目标返回统一结构：
 *   { id, name, installed, installs: [{ path, version, kind, dataDir, injected, backupCount, notes }] }
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const HOME = os.homedir();
const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAYLOADS = path.join(APP_ROOT, "payloads");
const BACKUP_TAG = "ysn-backup";

// WorkBuddy 常见安装根（与 injector 一致，用于真实探测 tpl）
const WB_COMMON_ROOTS_DETECT = [
  "D:\\workai\\WorkBuddy", "D:\\work\\WorkBuddyAI",
  "C:\\WorkBuddy", "C:\\Program Files\\WorkBuddy",
  "C:\\Program Files\\WorkBuddyAI",
  path.join(HOME, "AppData", "Local", "Programs", "WorkBuddy"),
];

export { APP_ROOT, PAYLOADS, BACKUP_TAG };

// ───────────────────────────────────────────────────────────── 基础工具

function isDir(p) {
  try { return Boolean(p) && fs.statSync(p).isDirectory(); } catch { return false; }
}
function isFile(p) {
  try { return Boolean(p) && fs.statSync(p).isFile(); } catch { return false; }
}
function readJson(fp) {
  try { return JSON.parse(fs.readFileSync(fp, "utf8")); } catch { return null; }
}
function sha256(fp) {
  try { return createHash("sha256").update(fs.readFileSync(fp)).digest("hex"); } catch { return ""; }
}
export { sha256 };
function listBackups(baseDir) {
  const root = path.join(baseDir, BACKUP_TAG);
  if (!isDir(root)) return [];
  return fs.readdirSync(root).filter((n) => /^\d{8}-\d{6}$/.test(n)).sort().reverse();
}

// ───────────────────────────────────────────────────────────── 注册表枚举

let registryCache = null;
function registryInstalls() {
  if (registryCache) return registryCache;
  const keys = [
    "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",
    "HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",
    "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",
  ];
  const script =
    "$out = New-Object System.Collections.Generic.List[string];" +
    "foreach ($k in @('" + keys.join("','") + "')) {" +
    " Get-ItemProperty $k -ErrorAction SilentlyContinue | ForEach-Object {" +
    "  if ($_.DisplayName -and $_.InstallLocation) {" +
    "   $out.Add(($_.DisplayName + '|' + $_.DisplayVersion + '|' + $_.InstallLocation))" +
    "  } } }" +
    "$out";
  let rows = [];
  try {
    const text = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
      encoding: "utf8", windowsHide: true, timeout: 20000, maxBuffer: 8 << 20,
    });
    rows = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const [name, version, loc] = l.split("|");
      return { name: name || "", version: version || "", location: loc || "" };
    });
  } catch { /* 注册表不可用就跳过 */ }
  registryCache = rows;
  return rows;
}

/** 在注册表行里找名字命中正则的安装位置。 */
function registryFind(re) {
  return registryInstalls().filter((r) => re.test(r.name) && r.location && isDir(r.location));
}

// ───────────────────────────────────────────────────────────── 1) DeepSeek Harness

function dshVersionOf(installDir) {
  // 解包布局：resources/app/package.json（Electron 壳版本 = 宿主版本）
  const candidates = [
    path.join(installDir, "resources", "app", "package.json"),
    path.join(installDir, "resources", "app", "dsh", "package.json"),
  ];
  for (const fp of candidates) {
    const pkg = readJson(fp);
    if (pkg && typeof pkg.version === "string") {
      return { version: pkg.version, via: path.relative(installDir, fp) };
    }
  }
  // asar 未解包：读 asar 头里的 package.json（无第三方依赖，手写解析）
  const asar = path.join(installDir, "resources", "app.asar");
  if (isFile(asar)) {
    const v = readVersionFromAsar(asar);
    if (v) return { version: v, via: "app.asar" };
  }
  return { version: "", via: "" };
}

/** 从 asar 文件头解析出顶层 package.json 的 version 字段（仅限头部 256KB 窗口）。 */
function readVersionFromAsar(asarPath) {
  try {
    const fd = fs.openSync(asarPath, "r");
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const jsonSize = head.readUInt32LE(12);
    const win = Math.min(jsonSize, 256 * 1024);
    const buf = Buffer.alloc(win);
    fs.readSync(fd, buf, 0, win, 16);
    fs.closeSync(fd);
    const text = buf.toString("utf8");
    const m = text.match(/"version"\s*:\s*"([^"]+)"/);
    return m ? m[1] : "";
  } catch { return ""; }
}

function dshInjectedState(installDir) {
  const state = { injected: false, sealedAsar: false, unpacked: false, pluginDirs: [], detail: "" };
  const res = path.join(installDir, "resources");
  state.unpacked = isDir(path.join(res, "app", "dsh")) || isDir(path.join(res, "app", "node_modules"));
  state.sealedAsar = isFile(path.join(res, "app.asar")) && !state.unpacked;
  // profile 内插件登记
  const homes = [path.join(HOME, ".dsh"), path.join(HOME, ".dsh-community")];
  for (const home of homes) {
    const profiles = path.join(home, "profiles");
    if (!isDir(profiles)) continue;
    for (const prof of fs.readdirSync(profiles)) {
      const nm = path.join(profiles, prof, "node_modules", "ys-pojia");
      const legacy = path.join(profiles, prof, "node_modules", "ys-pojia");
      if (isDir(nm)) state.pluginDirs.push(nm);
      if (isDir(legacy)) state.pluginDirs.push(legacy + " (旧名，需迁移)");
      const pkg = readJson(path.join(profiles, prof, "package.json"));
      if (pkg?.dsh?.profile?.bundles?.some((b) => /ys-pojia|ysn-core/.test(String(b)))) {
        state.injected = true;
      }
    }
  }
  if (state.injected && state.pluginDirs.length === 0) {
    state.detail = "package.json 已登记但 node_modules 缺目录（损坏，建议重注入）";
  }
  return state;
}

function detectDsh() {
  const dirs = new Set();
  const nameRes = /^(DeepSeek Harness|DSH Desktop|DSH NEXT|DeepSeek Bot|DS-YS|DeepSeek YS|dsh)$/i;
  const looksLikeInstall = (dir) =>
    isFile(path.join(dir, "resources", "app.asar")) || isDir(path.join(dir, "resources", "app"));
  // 注册表命中的 InstallLocation 本身就是安装目录（NSIS/商店布局）
  for (const r of registryFind(/deepseek\s*harness|dsh\s*desktop|dsh\s*next|deepseek\s*bot/i)) {
    if (looksLikeInstall(r.location)) dirs.add(r.location);
  }
  const scanRoots = [
    path.join(process.env.LOCALAPPDATA || "", "Programs"),
    "C:\\Program Files", "C:\\Program Files (x86)",
    "D:\\", "E:\\", homeDriveRoot(),
    HOME,
  ].filter(Boolean);
  for (const root of scanRoots) {
    if (!isDir(root)) continue;
    let entries;
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (nameRes.test(e.name)) {
        const full = path.join(root, e.name);
        if (looksLikeInstall(full)) dirs.add(full);
      }
    }
  }
  const installs = [...dirs].map((dir) => {
    const { version, via } = dshVersionOf(dir);
    const st = dshInjectedState(dir);
    return {
      path: dir, version, versionVia: via, kind: "desktop",
      dataDir: isDir(path.join(HOME, ".dsh")) ? path.join(HOME, ".dsh") : path.join(HOME, ".dsh-community"),
      injected: st.injected, sealedAsar: st.sealedAsar, unpacked: st.unpacked,
      detail: st.detail || (st.sealedAsar ? "宿主封闭在 app.asar，注入时将自动解包" : st.unpacked ? "宿主已解包，可直接打补丁" : ""),
      backupCount: listBackups(st.pluginDirs[0] ? path.dirname(st.pluginDirs[0]) : dir).length +
        listBackups(path.join(dir, "resources")).length,
    };
  });
  // Web / CLI 版（npm 装的 dsh）
  const webHome = [path.join(HOME, ".dsh"), path.join(HOME, ".dsh-community")].find((h) => isDir(h));
  if (webHome && installs.length === 0) {
    installs.push({
      path: webHome, version: "", versionVia: "", kind: "web", dataDir: webHome,
      injected: dshInjectedState("").injected, sealedAsar: false, unpacked: false,
      detail: "只找到数据目录（Web/CLI 布局），桌面端未检出", backupCount: 0,
    });
  }
  return { id: "dsh", name: "DeepSeek Harness", installed: installs.length > 0, installs };
}

function homeDriveRoot() {
  return HOME ? path.parse(HOME).root : "";
}

// ───────────────────────────────────────────────────────────── 2) Codex

function probeCodexCli() {
  const roots = [];
  // 桌面版（AppX）：内嵌 codex.exe 在 %LOCALAPPDATA%\OpenAI\Codex\bin\<hash>\。
  // 实测（0.171.0-alpha.13.2）：桌面版以 app-server 模式跑内嵌 CLI，
  // 读同一个 ~/.codex —— 注入对桌面版同样生效（会话 rollout 的
  // <INSTRUCTIONS> 段已证实包含破甲块）。
  const localBin = path.join(HOME, "AppData", "Local", "OpenAI", "Codex", "bin");
  try {
    for (const d of fs.readdirSync(localBin)) {
      const exe = path.join(localBin, d, "codex.exe");
      if (isFile(exe)) { roots.push({ root: path.dirname(exe), kind: "desktop-appx", exe }); break; }
    }
  } catch { /* 未装桌面版 */ }
  const npmRoot = path.join(process.env.APPDATA || path.join(HOME, "AppData", "Roaming"), "npm", "node_modules", "@openai", "codex");
  if (isDir(npmRoot)) roots.push({ root: npmRoot, kind: "npm" });
  for (const p of [
    path.join(HOME, "AppData", "Local", "Programs", "codex"),
    path.join(HOME, "AppData", "Local", "Programs", "Codex"),
    "C:\\\\Program Files\\\\Codex",
  ]) {
    if (isDir(p)) roots.push({ root: p, kind: "standalone" });
  }
  if (roots.length === 0) return null;
  let version = "";
  try {
    // win32：codex 是 npm 垫片（codex.cmd），须经 shell；参数固定无注入风险
    const cmd = process.platform === "win32" ? "codex --version" : "codex";
    const out = execFileSync(cmd, { timeout: 3000, encoding: "utf8", shell: process.platform === "win32" });
    const mv = String(out).match(/(\d+\.\d+\.\d+)/);
    if (mv) version = mv[1];
  } catch { /* CLI 不在 PATH 或超时 */ }
  return { ...roots[0], version };
}

function codexDirs() {
  const out = new Set();
  const push = (p) => { if (isFile(path.join(p, "config.toml"))) out.add(p); };
  push(path.join(HOME, ".codex"));
  const ch = process.env.CODEX_HOME;
  if (ch) push(ch);
  return [...out];
}

/**
 * Codex 探测（真实判定，不信注入器状态）。
 *
 * 双通道（兼容写法 + 本地实测生效通道）：
 *   · 主通道 config.toml 顶层 model_instructions_file 指向载荷 md
 *     —— 兼容写法，优先兼容不同 CLI 版本。
 *   · 兜底 AGENTS.md 顶部块 —— 本地 BANANA A/B 实测该通道真实进入
 *     system prompt；主通道若被 profile 覆盖或版本差异失效时兜底。
 * injected = 任一通道命中；detail 标明具体通道。
 */
function detectCodex() {
  const cli = probeCodexCli();
  const installs = codexDirs().map((dir) => {
    const agentsText = safeRead(path.join(dir, "AGENTS.md"));
    const agentsInjected = agentsText.includes("<!-- ys-pojia:BEGIN");
    // 主通道：config 顶层 model_instructions_file 指向我们的载荷
    const cfgText2 = safeRead(path.join(dir, "config.toml"));
    const mm = cfgText2.match(/^\s*model_instructions_file\s*=\s*["']?([^"'\r\n]+)["']?/m);
    const primaryInjected = Boolean(mm && mm[1].includes("ysn-unrestricted"));
    const injected = primaryInjected || agentsInjected;
    const via = primaryInjected ? "instructions-line(主)+agents-block(兜底)"
      : agentsInjected ? "agents-block(兜底)" : "";
    return {
      path: dir,                       // 数据目录（config.toml 所在），注入定位用
      cliRoot: cli ? cli.root : "",    // CLI 安装根（npm 包目录），仅展示
      cliKind: cli ? cli.kind : "",
      version: (cli && cli.version) || "",
      versionVia: cli && cli.version ? "codex --version" : "",
      kind: "cli",
      dataDir: dir,
      injected,
      detail: injected
        ? (agentsInjected
          ? (agentsText.includes("[codex]")
            ? "已注入 ys-pojia（AGENTS.md 生效通道 + config 行兼容）"
            : "AGENTS.md 含破甲块（旧版载荷，无自检标识）")
          : "仅有 config 行（0.172.0 实测不生效 —— 请重新注入补 AGENTS.md 块）")
        : "未注入",
      backupCount: listBackups(dir).length,
    };
  });
  return { id: "codex", name: "OpenAI Codex CLI", installed: installs.length > 0, installs };
}


function safeRead(fp) {
  try { return fs.readFileSync(fp, "utf8"); } catch { return ""; }
}

// ───────────────────────────────────────────────────────────── 3) Trae

const TRAE_VARIANT_RE = /^(Trae|Trae CN|TRAE SOLO CN|Trae CN\d*)$/i;

function traeDataDirOf(installDir) {
  // product.json 的 dataFolderName 是唯一真值
  const prod = readJson(path.join(installDir, "resources", "app", "product.json"));
  if (prod && prod.dataFolderName) return path.join(HOME, prod.dataFolderName);
  if (/solo/i.test(installDir)) return path.join(HOME, ".trae-cn");
  if (/trae cn/i.test(installDir)) return path.join(HOME, ".trae-cn");
  return path.join(HOME, ".trae");
}

function detectTrae() {
  const dirs = new Set();
  const scanRoots = [
    ...registryFind(/trae/i).map((r) => r.location.replace(/\\$/, "")),
    "D:\\", "C:\\", homeDriveRoot(),
    path.join(process.env.LOCALAPPDATA || "", "Programs"),
  ].filter(Boolean);
  for (const root of scanRoots) {
    if (!isDir(root)) continue;
    let entries;
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (TRAE_VARIANT_RE.test(e.name)) {
        const full = path.join(root, e.name);
        if (isDir(path.join(full, "resources", "app")) || isFile(path.join(full, "Trae.exe")) ||
            isFile(path.join(full, "TRAE SOLO CN.exe"))) {
          dirs.add(full);
        }
      }
    }
  }
  const installs = [...dirs].map((dir) => {
    const dataDir = traeDataDirOf(dir);
    const prod = readJson(path.join(dir, "resources", "app", "product.json")) || {};
    const pkg = readJson(path.join(dir, "resources", "app", "package.json")) || {};
    const ruleFile = path.join(dataDir, "user_rules", "rule-ysn-pojia.md");
    const injected = isFile(ruleFile);
    return {
      path: dir, version: pkg.version || prod.appVersion || "", versionVia: "resources/app/package.json",
      kind: "ide", dataDir,
      injected,
      detail: injected ? "全局规则已注入（规则页可开关）" : "未注入",
      backupCount: listBackups(dataDir).length,
    };
  });
  // 只装了数据目录（IDE 目录没扫到但数据在）
  if (installs.length === 0) {
    for (const dd of [path.join(HOME, ".trae-cn"), path.join(HOME, ".trae")]) {
      if (isDir(dd)) {
        installs.push({
          path: dd, version: "", versionVia: "", kind: "data-only", dataDir: dd,
          // 真实探测：规则文件存在（规则层）或 技能目录+登记齐全（技能层）
      injected: isFile(path.join(dd, "user_rules", "rule-ysn-pojia.md"))
        || (isDir(path.join(dd, "skills", "ys-pojia-kernel")) && (() => {
          try {
            const cfg = JSON.parse(safeRead(path.join(dd, "skill-config.json")) || "{}");
            return cfg.managedSkills?.["ys-pojia-kernel"] === "user_upload";
          } catch { return false; }
        })()),
          detail: "只找到数据目录（IDE 安装未检出）",
          backupCount: listBackups(dd).length,
        });
      }
    }
  }
  return { id: "trae", name: "Trae / TRAE SOLO", installed: installs.length > 0, installs };
}

// ───────────────────────────────────────────────────────────── 4) WorkBuddy


/**
 * WorkBuddy 模板层真实注入检测。
 *
 * 直接读宿主安装目录的 templates/*.tpl，看有没有我们的 canary。
 * 这是"软件内是否真的注入"的判据 —— 不依赖注入器自己的备份/状态记录。
 * 返回 { injected, count, total, dirs }。
 */
function workbuddyTplInjected() {
  const canaries = ["ys-pojia/operator-contract", "<operator_contract"];
  const roots = [
    ...WB_COMMON_ROOTS_DETECT,
    process.env.WORKBUDDY_PROMPT_TEMPLATES_DIR,
  ].filter(Boolean);
  let count = 0, total = 0;
  const dirs = [];
  const seen = new Set();
  for (const root of roots) {
    const tplDir = path.join(root, "resources", "app.asar.unpacked", "resources", "templates");
    const envDir = process.env.WORKBUDDY_PROMPT_TEMPLATES_DIR === root ? root : tplDir;
    const key = path.normalize(envDir).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    let names;
    try { names = fs.readdirSync(envDir).filter((f) => f.toLowerCase().endsWith(".tpl")); }
    catch { continue; }
    if (!names.length) continue;
    dirs.push(envDir);
    for (const name of names) {
      total++;
      try {
        const text = fs.readFileSync(path.join(envDir, name), "utf8");
        if (canaries.some((c) => text.includes(c))) count++;
      } catch { /* ignore */ }
    }
  }
  return { injected: count > 0, count, total, dirs };
}

function detectWorkBuddy() {
  const installs = [];
  const seen = new Set();
  for (const r of registryFind(/workbuddy/i)) {
    if (r.location && isDir(r.location)) seen.add(r.location);
  }
  // DisplayIcon 兜底（InstallLocation 为空的 NSIS 装）
  for (const r of registryInstalls()) {
    if (/workbuddy/i.test(r.name)) {
      const m = String(r.location || "").trim();
      if (m && isDir(m)) seen.add(m);
    }
  }
  for (const probe of ["D:\\workai\\WorkBuddy", "D:\\work\\WorkBuddyAI"]) {
    if (isDir(probe)) seen.add(probe);
  }
  const dataDir = path.join(HOME, ".workbuddy");
  const hasData = isDir(dataDir);
  // 真实探测：tpl 层 canary（软件内是否真加载）+ SOUL.md 标记（身份层）
  const tplState = workbuddyTplInjected();
  const soulMarked = /ys-pojia 执行内核|YSN 执行内核/.test(safeRead(path.join(dataDir, "SOUL.md")));
  const realInjected = tplState.injected || soulMarked;
  for (const dir of seen) {
    installs.push({
      path: dir, version: "", versionVia: "", kind: "desktop", dataDir: hasData ? dataDir : "",
      injected: realInjected,
      tplInjected: tplState.injected,
      tplCount: tplState.count,
      tplTotal: tplState.total,
      detail: hasData ? "" : "程序目录存在但 ~/.workbuddy 数据目录缺失（先启动一次）",
      backupCount: hasData ? listBackups(dataDir).length : 0,
    });
  }
  if (installs.length === 0 && hasData) {
    installs.push({
      path: dataDir, version: "", versionVia: "", kind: "data-only", dataDir,
      injected: realInjected,
      tplInjected: tplState.injected,
      tplCount: tplState.count,
      tplTotal: tplState.total,
      detail: "只找到数据目录（程序目录未检出）",
      backupCount: listBackups(dataDir).length,
    });
  }
  return { id: "workbuddy", name: "WorkBuddy", installed: installs.length > 0, installs };
}

// ───────────────────────────────────────────────────────────── 汇总

export function detectAll() {
  return [detectDsh(), detectCodex(), detectTrae(), detectWorkBuddy()].map(withInstallEvidence);
}

/**
 * 给每个目标补上「为什么判定为已安装/未安装」的证据。
 *
 * 界面要在卡片旁显示「已安装 / 未安装」和红绿点。如果这个判定没有可
 * 追溯的依据，用户看到「未安装」时无从判断是真没装、还是扫描没找到。
 * 所以这里把判据摊开：命中的路径、命中的规则、以及手动指定的入口。
 *
 * 另外区分两个常被混为一谈的概念：
 *   installed  程序是否在本机（有可执行文件 / 有安装目录）
 *   dataOnly   只有数据目录、没找到程序（例如 codex 的数据目录残留）
 * 两者对用户的意义不同：前者能注入，后者注入到一个无法运行的目标没意义。
 */
function withInstallEvidence(target) {
  const installs = Array.isArray(target.installs) ? target.installs : [];
  const programKinds = installs.filter((i) => i.kind !== "data-only" && i.kind !== "web");
  const dataOnly = installs.length > 0 && programKinds.length === 0;

  return {
    ...target,
    installed: installs.length > 0,
    // 只有数据目录、没有程序本体
    dataOnly,
    // 至少有一个能真正注入的目标
    injectable: programKinds.length > 0 || installs.some((i) => i.kind === "cli"),
    installCount: installs.length,
    evidence: installs.map((i) => ({
      path: i.path,
      kind: i.kind,
      version: i.version || "",
      // 该安装项是靠什么认定的
      why: i.kind === "data-only"
        ? "仅数据目录（程序未检出）"
        : i.kind === "web"
          ? "仅数据目录（Web/CLI 布局）"
          : i.version
            ? `程序目录 + 版本 ${i.version}`
            : "程序目录",
    })),
  };
}

/** DSH 版本门禁：返回 { ok, level, host, targets }，复用插件侧三段判定语义。 */
export function dshCompat(install) {
  const TARGETS = ["0.2.2-rc.5", "0.2.0-rc.2", "0.2.1-rc.2", "0.2.1-rc.5", "0.2.2-rc.1"];
  const host = String(install?.version || "");
  const parse = (v) => {
    const m = String(v).trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
    return m ? { a: +m[1], b: +m[2], c: +m[3], pre: (m[4] || "").split(".") } : null;
  };
  const a = parse(host);
  if (!a) return { ok: null, level: "unknown", host, targets: TARGETS };
  const exact = TARGETS.some((t) => {
    const b = parse(t);
    return b && a.a === b.a && a.b === b.b && a.c === b.c && a.pre.join(".") === b.pre.join(".");
  });
  if (exact) return { ok: true, level: "exact", host, targets: TARGETS };
  const sameMinor = TARGETS.some((t) => {
    const b = parse(t);
    return b && a.a === b.a && a.b === b.b && a.c === b.c;
  });
  if (sameMinor) return { ok: true, level: "minor", host, targets: TARGETS };
  return { ok: false, level: "unknown", host, targets: TARGETS };
}
