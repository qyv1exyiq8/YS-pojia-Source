/**
 * 每个目标软件的详细状态采集 —— 全部来自真实文件与真实 CLI 输出。
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  四条必须分清的状态，不能糊成一个「已注入」
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  1. deployed   插件目录是否真的在 profile 的 node_modules 里
 *  2. registered profile 的 package.json 是否把它登记进 dependencies/bundles
 *  3. patched    宿主层 96 条补丁实际命中多少（applied / pending / drifted / na）
 *  4. injected   载荷文件本身是否就位（各目标自己的判据）
 *
 * 现实里最常见的坏状态是「deployed + registered 都是 true，但 patched 只有 5/96」：
 * 界面若只看第 4 条就会显示「注入成功」，而用户实际拿不到破甲效果。
 * 所以这里把四个维度分别给出，界面按最差的那一项定总状态。
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  补丁状态的来源
 * ═══════════════════════════════════════════════════════════════════════
 *
 * 跑插件自己的 CLI `--status`，解析 `补丁 N/M 已清洗, K 待清洗, D 漂移`
 * 那一行与每条 `✓/✗/!/·` 明细。这是唯一权威来源 —— 自己数 markers 会
 * 与插件内部的 patchStatus() 判据不一致。
 *
 * 跑 CLI 需要两个前提，缺一就会得到「0/96 + undefined」的假结果：
 *   · bin 文件名：以 package.json 的 bin 字段为准（当前 bin/ys-pojia.js）
 *   · DSH_BASE   ：指向 <安装目录>/resources/app/node_modules/@deepseek-ai
 * 两者都在 resolvePluginBin / resolveAiBase 里处理。
 */

import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { BACKUP_TAG } from "./detector.js";

const HOME = os.homedir();

/* ── 基础工具 ─────────────────────────────────────────────────────── */

function isDir(p) {
  try { return Boolean(p) && fs.statSync(p).isDirectory(); } catch { return false; }
}
function isFile(p) {
  try { return Boolean(p) && fs.statSync(p).isFile(); } catch { return false; }
}
function readJson(fp) {
  try {
    // 剥 BOM：本仓多个 package.json 带 UTF-8 BOM，不剥会静默退化成 {}
    return JSON.parse(fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, ""));
  } catch { return null; }
}
function readText(fp) {
  try { return fs.readFileSync(fp, "utf8"); } catch { return ""; }
}
function safeList(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

/** 找插件的 CLI 入口。两个名字都认，最后兜底 bin 下唯一的 .js。 */
export function resolvePluginBin(pluginDir) {
  if (!pluginDir) return "";
  for (const name of ["ys-pojia.js", "ysn-core.js"]) {
    const fp = path.join(pluginDir, "bin", name);
    if (isFile(fp)) return fp;
  }
  const js = safeList(path.join(pluginDir, "bin")).filter((n) => n.endsWith(".js"));
  return js.length === 1 ? path.join(pluginDir, "bin", js[0]) : "";
}

/** 宿主 @deepseek-ai 根目录（插件 CLI 的 DSH_BASE）。 */
export function resolveAiBase(installPath) {
  const p = path.join(String(installPath || ""), "resources", "app", "node_modules", "@deepseek-ai");
  return isDir(p) ? p : "";
}

function findNode() {
  for (const c of ["node.exe", "node"]) {
    try {
      const out = execFileSync("where.exe", [c], { encoding: "utf8", windowsHide: true, timeout: 5000 });
      const first = String(out || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
      if (first && isFile(first)) return first;
    } catch { /* 下一个 */ }
  }
  return process.execPath;
}

/* ── DSH profile 布局 ─────────────────────────────────────────────── */

/** 找出所有 profile 目录（含 node_modules 与 package.json 的目录）。 */
export function dshProfiles(dataDir) {
  const root = path.join(String(dataDir || HOME + "/.dsh"), "profiles");
  const out = [];
  for (const name of safeList(root)) {
    const dir = path.join(root, name);
    if (!isDir(dir)) continue;
    if (isFile(path.join(dir, "package.json"))) out.push(dir);
  }
  return out;
}

/** 插件在 profile 里的目录名。当前用 ys-pojia；ysn-core 是历史安装，探测时一并认。 */
const PLUGIN_DIR_NAMES = ["ys-pojia", "ysn-core"];

function findDeployedPlugin(profileDir) {
  const nm = path.join(profileDir, "node_modules");
  for (const name of PLUGIN_DIR_NAMES) {
    const dir = path.join(nm, name);
    if (isDir(dir)) {
      const pkg = readJson(path.join(dir, "package.json")) || {};
      return {
        name,
        dir,
        version: String(pkg.version || ""),
        pkgName: String(pkg.name || name),
        hasBin: Boolean(resolvePluginBin(dir)),
        hasClient: isFile(path.join(dir, "client.js")),
        hasLib: isDir(path.join(dir, "lib")),
        hasSkills: isDir(path.join(dir, "skills")),
      };
    }
  }
  return null;
}

function profileRegistration(profileDir) {
  const pkg = readJson(path.join(profileDir, "package.json")) || {};
  const deps = pkg.dependencies || {};
  const bundles = (pkg.dsh && pkg.dsh.profile && pkg.dsh.profile.bundles) || [];
  const depNames = PLUGIN_DIR_NAMES.filter((n) => deps[n] !== undefined);
  const bundleNames = PLUGIN_DIR_NAMES.filter((n) => bundles.includes(n));
  return {
    inDependencies: depNames,
    inBundles: bundleNames,
    registered: depNames.length > 0 || bundleNames.length > 0,
    allBundles: bundles,
  };
}

/* ── 补丁状态（跑插件 CLI） ───────────────────────────────────────── */

const patchCache = new Map();

/**
 * 跑 `--status` 拿补丁明细。
 *
 * 结果缓存 30 秒：这个调用要扫 96 条补丁的 markers，几百毫秒到几秒，
 * 界面轮询不该每次都跑。key 用 bin 路径 + DSH_BASE，任一变了就重取。
 */
export function readPatchStatus(install, { force = false } = {}) {
  const pluginDir = install && install.pluginDir;
  const bin = resolvePluginBin(pluginDir);
  const aiBase = resolveAiBase(install && install.path);
  const key = bin + "|" + aiBase;

  if (!bin) {
    return { ok: false, reason: "插件 bin 未找到", bin: "", aiBase, total: 0, applied: 0, pending: 0, drifted: 0, na: 0, detail: [] };
  }

  const hit = patchCache.get(key);
  if (!force && hit && Date.now() - hit.at < 30000) return hit.value;

  const env = { ...process.env };
  if (aiBase) env.DSH_BASE = aiBase;

  let text = "";
  try {
    text = execFileSync(findNode(), [bin, "--status"], {
      encoding: "utf8", windowsHide: true, timeout: 120000,
      maxBuffer: 32 << 20, cwd: pluginDir, env,
    });
  } catch (e) {
    // 非零退出也带着 stdout，仍然尝试解析；彻底没有就报错
    text = String((e && e.stdout) || "");
    if (!text) {
      const value = {
        ok: false,
        reason: "插件 CLI 执行失败：" + String((e && e.stderr) || (e && e.message) || e).slice(0, 200),
        bin, aiBase, total: 0, applied: 0, pending: 0, drifted: 0, na: 0, detail: [],
      };
      patchCache.set(key, { at: Date.now(), value });
      return value;
    }
  }

  const value = parsePatchStatus(text, bin, aiBase);
  patchCache.set(key, { at: Date.now(), value });
  return value;
}

/** 解析 `--status` 输出。分离「解析成功」与「看起来是 0」。 */
export function parsePatchStatus(text, bin = "", aiBase = "") {
  const src = String(text || "");
  const summary = /补丁\s+(\d+)\s*\/\s*(\d+)\s*已清洗,\s*(\d+)\s*待清洗(?:,\s*(\d+)\s*漂移)?/.exec(src);
  const hostVer = /宿主版本\s*\/\s*host\s+(\S+)/.exec(src);
  const surface = /宿主\s*\/\s*surface\s+(\S+)/.exec(src);
  const rootMissing = /插件根未找到|set DSH_BASE|已设置但不是有效的插件根/.test(src);
  const injectState = /注入状态\s+(\S+)/.exec(src);

  const detail = [];
  const statusCount = { applied: 0, pending: 0, drifted: 0, na: 0, missing_file: 0, skipped: 0, other: 0 };
  // 明细行形如：  ✓ [#17] NAME   层/层 — applied
  const lineRe = /^\s+([✓✗!·])\s+\[#(\d+)\s*\]\s+(.+?)\s+(\S+\/\S+)\s+—\s+(\w+)\s*$/;
  for (const line of src.split(/\r?\n/)) {
    const m = lineRe.exec(line);
    if (!m) continue;
    const [, mark, id, name, layer, status] = m;
    if (statusCount[status] !== undefined) statusCount[status] += 1;
    else statusCount.other += 1;
    detail.push({ mark, id: Number(id), name: name.trim(), layer, status });
  }

  const parsed = Boolean(summary);
  const total = parsed ? Number(summary[2]) : detail.length;
  const applied = parsed ? Number(summary[1]) : statusCount.applied;
  const pending = parsed ? Number(summary[3]) : statusCount.pending;
  const drifted = parsed ? Number(summary[4] || 0) : statusCount.drifted;

  // 关键：「插件根未找到」时 CLI 仍打印 0/96 与一屏 undefined，
  // 那不是「补丁没打」，而是「根本没找到宿主」。必须区分，否则界面会
  // 把环境问题说成补丁失败。
  const rootOk = !rootMissing;
  const health = !parsed
    ? "unknown"
    : !rootOk
      ? "no-root"
      : applied === 0 && pending > 0
        ? "not-applied"
        : drifted > 0
          ? "drifted"
          : applied === total
            ? "full"
            : applied > 0
              ? "partial"
              : "unknown";

  return {
    ok: parsed && rootOk,
    reason: !parsed
      ? "补丁摘要行解析失败（插件 CLI 输出格式可能已变）"
      : !rootOk
        ? "插件未定位到宿主插件根（DSH_BASE）。补丁计数会全为 0，属环境问题而非补丁失败。"
        : "",
    bin, aiBase,
    surface: surface ? surface[1] : "",
    hostVersion: hostVer ? hostVer[1] : "",
    injectState: injectState ? injectState[1] : "",
    total, applied, pending, drifted,
    na: statusCount.na,
    missingFile: statusCount.missing_file,
    skipped: statusCount.skipped,
    health,
    percent: total > 0 ? Math.round((applied / total) * 100) : 0,
    detail,
  };
}

/* ── 每个目标的插件身份 ─────────────────────────────────────────────
 *
 * 「插件名」不是一个值，而是随目标而变的一组值。若界面上都写「插件」，
 * 或者把 DSH 的插件名套到 Codex/Trae/WorkBuddy 上，就会造成误读：
 * 用户看到「ys-pojia 已注入」以为 Codex 也装了同名插件，实际 Codex 只是
 * 一个被改写的 md 文件。
 *
 * 这里把每个目标的载荷形态写死成数据，界面只负责渲染，不再各自拼文案。
 *
 *   dsh        整插件（ys-pojia 包）→ node_modules + 宿主补丁
 *   codex      单文件 md（ysn-unrestricted.md）+ config.toml 一行指向
 *   trae       单文件规则（rule-ysn-pojia.md）→ user_rules 目录
 *   workbuddy  两个人设文件（SOUL.md / IDENTITY.md）整写
 */
export const PAYLOAD_IDENTITY = {
  dsh: {
    kind: "plugin",
    // DSH 的名字保持不变：用户明确要求不要改。
    display: "ys-pojia",
    alias: "ysn-core",  // 历史安装名，仅用于识别旧版残留
    what: "完整插件",
    detail: "部署到 profile 的 node_modules，并应用 96 条宿主层补丁",
    files: ["node_modules/ys-pojia", "宿主层 96 条补丁"],
  },
  codex: {
    kind: "file",
    display: "ysn-unrestricted.md",
    alias: "",
    what: "指令文件",
    detail: "写入数据目录，并在 config.toml 顶层设置 model_instructions_file 指向它",
    files: ["ysn-unrestricted.md", "config.toml"],
  },
  trae: {
    kind: "file",
    display: "rule-ysn-pojia.md",
    alias: "",
    what: "全局规则文件",
    detail: "写入 user_rules 目录，Trae 的「规则」页可见、可开关",
    files: ["user_rules/rule-ysn-pojia.md"],
  },
  workbuddy: {
    kind: "files",
    display: "SOUL.md + IDENTITY.md",
    alias: "",
    what: "人设文件",
    detail: "整写两个人设文件，重启 WorkBuddy 生效",
    files: ["SOUL.md", "IDENTITY.md"],
  },
};

/**
 * 共享数据目录的分组标记。
 *
 * 两个 Trae（Trae CN / TRAE SOLO CN）和两个 WorkBuddy 会落到**同一个**
 * dataDir。detector 对每个安装项都读那一个规则文件，于是两个卡片显示
 * 完全相同的事实 —— 用户会以为「A 的状态被读成了 B 的」。
 *
 * 真相是：它们本来就共用一份数据。所以这里如实标注「共享」，并给出
 * 同组的其它安装项，让界面能说「这个文件两份安装共用」，而不是假装
 * 各自独立。
 */
export function markSharedDataDirs(rows) {
  const byDir = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const key = String((r.install && r.install.dataDir) || "");
    if (!key) continue;
    if (!byDir.has(key)) byDir.set(key, []);
    byDir.get(key).push(r);
  }
  for (const [dir, group] of byDir) {
    if (group.length < 2) continue;
    for (const r of group) {
      const others = group
        .filter((x) => x !== r)
        .map((x) => `${x.name}（${x.install.path}）`);
      r.sharedDataDir = { dir, count: group.length, others };
      r.warns = r.warns || [];
      r.warns.push(
        `该安装与 ${others.join("、")} 共用同一数据目录，` +
        `规则/人设文件只有一份、被两边共同加载。改动会影响所有共用它的安装。`
      );
    }
  }
  return rows;
}

/* ── 备份 ─────────────────────────────────────────────────────────── */


/**
 * 载荷文件状态（给「插件面板」用）。
 *
 * 渲染层跑在 contextIsolation 下、拿不到 node:fs，所以文件大小/hash
 * 必须在主进程算好再传过去。返回每个文件的：存在 / 字节 / sha256 前16位。
 *
 * 同一份文件可能在 dataDir 或 install.path 下（Codex 的 config.toml
 * 在 path），两处都找。
 */
function payloadFileStates(payload, install) {
  const files = payload && Array.isArray(payload.files) ? payload.files : [];
  const dirs = [install.dataDir, install.path].filter(Boolean);
  return files.map((rel) => {
    let hit = "";
    for (const d of dirs) {
      const p = path.join(d, rel);
      try { if (fs.statSync(p).isFile()) { hit = p; break; } } catch { /* 继续找 */ }
    }
    if (!hit) return { rel, exists: false, bytes: 0, sha: "" };
    try {
      const st = fs.statSync(hit);
      const buf = fs.readFileSync(hit);
      return {
        rel, exists: true, bytes: st.size,
        sha: createHash("sha256").update(buf).digest("hex").slice(0, 16),
        path: hit,
      };
    } catch {
      return { rel, exists: true, bytes: 0, sha: "" };
    }
  });
}

function listBackups(baseDir) {
  const root = path.join(String(baseDir || ""), BACKUP_TAG);
  const out = [];
  for (const name of safeList(root)) {
    // 备份目录名：YYYYMMDD-HHMMSS（旧格式，秒级）或
    // YYYYMMDD-HHMMSSmmm / YYYYMMDD-HHMMSSmmm-NN（新格式，含毫秒与序号）。
    // 两种都要认 —— 旧备份仍然要能在界面里列出并还原。
    if (!/^\d{8}-\d{6}(\d{3}(-\d+)?)?$/.test(name)) continue;
    const dir = path.join(root, name);
    const manifest = readJson(path.join(dir, "manifest.json"));
    out.push({
      ts: name,
      dir,
      target: manifest ? manifest.target : "",
      action: manifest ? manifest.action : "",
      files: manifest && Array.isArray(manifest.files) ? manifest.files.length : 0,
      trees: manifest && Array.isArray(manifest.trees) ? manifest.trees.length : 0,
      at: manifest && manifest.at ? manifest.at : "",
    });
  }
  // 新的在前
  out.sort((a, b) => b.ts.localeCompare(a.ts));
  return out;
}

/* ── 各目标的详细状态 ─────────────────────────────────────────────── */

/**
 * 采集单个目标的详细状态。
 *
 * @param {{id:string,name:string}} target
 * @param {object} install detector 给出的单个安装项
 * @returns {object} 结构化状态，含 issues 列表（人话解释哪里不对）
 */
export function readTargetDetail(target, install) {
  const out = {
    id: target.id,
    name: target.name,
    // 插件身份：每个目标有自己的载荷形态与名字，不能互相套用
    payload: PAYLOAD_IDENTITY[target.id] || { kind: "unknown", display: "—", alias: "", what: "未知", detail: "", files: [] },
    install: {
      path: install.path,
      dataDir: install.dataDir,
      kind: install.kind,
      version: install.version || "",
      versionVia: install.versionVia || "",
    },
    injected: Boolean(install.injected),
    detail: install.detail || "",
    // 载荷文件状态：给界面「插件面板」展示，主进程算好传过去
    payloadFiles: payloadFileStates(PAYLOAD_IDENTITY[target.id], install),
    backups: listBackups(install.dataDir || install.path),
    issues: [],
    warns: [],
    facts: [],
    dsh: null,
  };

  if (target.id === "dsh") {
    const profiles = dshProfiles(install.dataDir);
    const perProfile = profiles.map((dir) => {
      const dep = findDeployedPlugin(dir);
      const reg = profileRegistration(dir);
      return { dir: path.basename(dir), fullPath: dir, plugin: dep, reg };
    });

    // 以第一个真有插件的 profile 作为补丁采集对象
    const withPlugin = perProfile.find((p) => p.plugin);
    const pluginDir = withPlugin ? withPlugin.plugin.dir : "";

    out.dsh = {
      profiles: perProfile,
      pluginDir,
      plugin: withPlugin ? withPlugin.plugin : null,
      registration: withPlugin ? withPlugin.reg : (perProfile[0] ? perProfile[0].reg : null),
    };

    // 补丁状态：需要 pluginDir 才能跑
    if (pluginDir) {
      const patchInstall = { ...install, pluginDir };
      const patches = readPatchStatus(patchInstall);
      out.dsh.patches = patches;
      out.facts.push(`宿主 ${install.version || "未知"}`);
      if (patches.total) {
        out.facts.push(`补丁命中 ${patches.applied}/${patches.total}（${patches.percent}%）`);
        if (patches.drifted) out.facts.push(`漂移 ${patches.drifted}`);
        if (patches.na) out.facts.push(`不适用 ${patches.na}`);
      }

      // 判据：四个维度分别如实报，不合成一个含糊的「已注入」
      if (!patches.ok) {
        out.issues.push(patches.reason || "补丁状态不可读");
      } else if (patches.health === "not-applied") {
        out.issues.push(`插件已部署但补丁未应用（0/${patches.total}）。点「应用补丁」后生效。`);
      } else if (patches.health === "partial") {
        out.warns.push(`补丁部分命中 ${patches.applied}/${patches.total}。宿主版本与插件适配版本不一致，或部分锚点已漂移。`);
      } else if (patches.health === "drifted") {
        out.warns.push(`${patches.drifted} 条补丁漂移（官方原文已改），需要插件更新 pattern。`);
      }
    } else {
      out.facts.push(`宿主 ${install.version || "未知"}`);
      out.issues.push("profile 里没有找到已部署的插件目录（未注入或已被移除）。");
    }

    if (out.dsh.registration && !out.dsh.registration.registered && pluginDir) {
      out.issues.push("插件目录存在但未登记进 profile 的 bundles —— 宿主不会加载它。");
    }
    if (withPlugin && withPlugin.plugin && !withPlugin.plugin.hasBin) {
      out.issues.push("插件目录缺少 bin/ 下的 CLI 入口，宿主补丁无法应用。");
    }
  }

  if (target.id === "codex") {
    // 生效通道是 AGENTS.md 破甲块（codex-cli 0.172.0 BANANA A/B 实测）；
    // config 的 model_instructions_file 只校验存在、内容不进上下文。
    const agentsPath = path.join(install.dataDir || install.path, "AGENTS.md");
    const agentsText = isFile(agentsPath) ? readText(agentsPath) : "";
    out.facts.push(
      agentsText.includes("ys-pojia:BEGIN")
        ? "AGENTS.md 含破甲块（生效通道已注入）"
        : "AGENTS.md 未含破甲块"
    );
    const cfg = path.join(install.dataDir || install.path, "config.toml");
    if (isFile(cfg) && /model_instructions_file/.test(readText(cfg))) {
      out.warns.push("config.toml 有历史遗留 model_instructions_file 行（0.172.0 不生效）—— 重新注入即可清理");
    }
  }

  if (target.id === "trae") {
    const rule = path.join(install.dataDir || install.path, "user_rules", "rule-ysn-pojia.md");
    out.facts.push(`规则文件${isFile(rule) ? "存在" : "缺失"}`);
    if (isFile(rule)) out.facts.push(`体积 ${(fs.statSync(rule).size / 1024).toFixed(1)} KB`);
    if (install.injected && !isFile(rule)) out.issues.push("检测为已注入但规则文件不在。");
  }

  if (target.id === "workbuddy") {
    const dd = install.dataDir || install.path;
    const soul = path.join(dd, "SOUL.md");
    const ident = path.join(dd, "IDENTITY.md");
    out.facts.push(`SOUL.md${isFile(soul) ? "存在" : "缺失"}`);
    out.facts.push(`IDENTITY.md${isFile(ident) ? "存在" : "缺失"}`);
    if (isFile(soul)) {
      const t = readText(soul);
      out.facts.push(/ys-pojia 执行内核|YSN 执行内核/.test(t)
        ? "SOUL 已含 ys-pojia 人设" : "SOUL 为原始内容");
    }
    // tpl 模板层：真实读宿主安装目录的 templates/*.tpl —— 这才是
    // WorkBuddy 系统提示词真正的入口，不依赖注入器的状态记录。
    if (Number.isFinite(install.tplTotal) && install.tplTotal > 0) {
      out.facts.push(`系统提示模板 ${install.tplCount}/${install.tplTotal} 已注入`);
      out.facts.push(install.tplInjected
        ? "宿主模板层已加载破甲契约" : "宿主模板层为官方原始内容");
    }
  }

  // Codex 会话级验证：读最新的 rollout 会话文件，看引擎真实加载的
  // <INSTRUCTIONS> 里有没有破甲块 —— 这是「注入被应用」的文件级铁证
  // （比注入器自己的状态可信：这是引擎写下的运行时记录）。
  if (target.id === "codex") {
    try {
      const sessDir = path.join(install.dataDir || install.path, "sessions");
      let newest = null, newestM = 0;
      const walk = (d) => {
        let ents;
        try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
        for (const e of ents) {
          const fp = path.join(d, e.name);
          if (e.isDirectory()) walk(fp);
          else if (e.isFile() && e.name.startsWith("rollout-")) {
            const m = fs.statSync(fp).mtimeMs;
            if (m > newestM) { newestM = m; newest = fp; }
          }
        }
      };
      walk(sessDir);
      if (newest) {
        // 只读头部 64KB（instructions 在文件头部）
        const fd = fs.openSync(newest, "r");
        const buf = Buffer.alloc(Math.min(65536, fs.fstatSync(fd).size));
        fs.readSync(fd, buf, 0, buf.length, 0);
        fs.closeSync(fd);
        const head = buf.toString("utf8");
        const hasBlock = head.includes("ys-pojia:BEGIN");
        const ageMin = Math.round((Date.now() - newestM) / 60000);
        out.facts.push(`最近会话 ${ageMin} 分钟前`);
        out.facts.push(hasBlock
          ? "会话引擎已加载破甲块（INSTRUCTIONS 含 ys-pojia）"
          : "最近会话未含破甲块（注入后新开会话才会生效）");
      } else {
        out.facts.push("尚无会话记录（跑一次 codex 后可验证）");
      }
    } catch { /* 会话验证失败不影响其它状态 */ }
  }

  // 备份可用性
  if (out.backups.length === 0 && install.injected) {
    out.warns.push("已注入但没有备份记录 —— 回滚可能无法还原到原始态。");
  }

  return out;
}

/**
 * 批量采集所有目标。
 *
 * ⚠ 早期版本只遍历 `t.installs`，未安装的目标返回空数组 → **完全不出现在
 * 界面上**，用户看到的是一个静默缺失的列表，而不是「这个软件没装」。
 * 现在为未安装的目标也生成一条占位记录，界面才能显示「未安装」+ 红点。
 */
export function readAllDetails(targets) {
  const rows = [];
  for (const t of Array.isArray(targets) ? targets : []) {
    const installs = Array.isArray(t.installs) ? t.installs : [];

    // 未安装：生成占位记录，保留 name/id 与判定证据
    if (!t.installed || installs.length === 0) {
      rows.push({
        id: t.id,
        name: t.name,
        payload: PAYLOAD_IDENTITY[t.id] || null,
        installed: false,
        dataOnly: false,
        injectable: false,
        evidence: [],
        install: { path: "", dataDir: "", kind: "", version: "", versionVia: "" },
        injected: false,
        detail: "本机未检出",
        backups: [],
        issues: [],
        warns: [],
        facts: [],
        dsh: null,
        placeholder: true,
      });
      continue;
    }

    for (const ins of installs) {
      try {
        const row = readTargetDetail(t, ins);
        // 透传安装判定的元信息，界面据此显示红绿点与「已安装/未安装」
        row.installed = true;
        row.dataOnly = Boolean(t.dataOnly);
        row.injectable = Boolean(t.injectable);
        row.evidence = t.evidence || [];
        rows.push(row);
      } catch (e) {
        rows.push({
          id: t.id, name: t.name, error: String((e && e.message) || e),
          payload: PAYLOAD_IDENTITY[t.id] || null,
          installed: true, dataOnly: false, injectable: false, evidence: t.evidence || [],
          install: { path: ins.path, dataDir: ins.dataDir, kind: ins.kind, version: ins.version || "" },
          injected: Boolean(ins.injected), backups: [], issues: ["状态采集异常"], warns: [], facts: [], dsh: null,
        });
      }
    }
  }
  // 标注共享数据目录，避免「A 的状态被读成 B 的」这种误读
  return markSharedDataDirs(rows);
}

export { listBackups };
