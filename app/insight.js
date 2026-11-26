/**
 * YS pojia 数据洞察层 —— 全部读真实文件，不编数。
 *
 * 界面上的每个数字都必须能指回一个磁盘位置：
 *
 *   破甲档位   ~/.dsh/profile.json           { activeId }         ← profiles.js 的落点
 *   规则勾选   ~/.dsh/armor-rules.json       { enabled | enabledIds }
 *   引擎档     ~/.dsh/armor-engine.json      { engine, options }
 *   知识库     payloads/dsh-plugin/references/**\/*.md
 *   拦截/审计  %TEMP%/ys-pojia-desktop.log   [output-guard] … verdict=refusal
 *
 * 两个已知的磁盘方言差异，这里统一抹平而不是让界面去猜：
 *
 *   1. armor-rules.json 实际写出的是 `enabled`（见本机实测），而插件
 *      armor-store.js 读的是 `enabledIds`。两个键都认，写出时只写
 *      `enabledIds`（与插件一致），避免界面写坏插件的读取路径。
 *   2. profile.json 在本机尚不存在（默认档 core 走空 overlay，插件不落盘）。
 *      读不到就是「默认档」，这是正常状态，不是错误。
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PAYLOADS, APP_ROOT } from "./detector.js";

const HOME = os.homedir();

/* ── 载荷元数据：零依赖纯 ESM，可直接 import ─────────────────────────────
 * 这三个文件都在 payloads/dsh-plugin/lib/ 下，且不 import 任何东西
 * （capability-catalog.js / rule-ids.js 实测 import 数 = 0），
 * 所以主进程可以直接吃，不必复制一份到 app/ 里造成双份事实源。
 * 失败时退回空集合：界面显示「未就绪」，而不是崩掉整个窗口。 */
let metaCache = null;

export async function loadPayloadMeta() {
  if (metaCache) return metaCache;
  const lib = path.join(PAYLOADS, "dsh-plugin", "lib");
  const out = {
    rules: null,
    groups: null,
    presets: null,
    levels: null,
    defaultEnabledIds: null,
    capabilities: null,
    tiers: null,
    profilesMeta: null,
    profileIds: null,
    errors: [],
  };

  try {
    const m = await import(pathToUrl(path.join(lib, "rule-ids.js")));
    out.rules = m.RULE_CATALOG || null;
    out.groups = m.RULE_GROUPS || null;
    out.presets = m.RULE_PRESETS || null;
    out.levels = m.RULE_LEVELS || null;
    out.defaultEnabledIds = m.DEFAULT_ENABLED_IDS || null;
  } catch (e) {
    out.errors.push("rule-ids.js: " + errText(e));
  }

  try {
    const m = await import(pathToUrl(path.join(lib, "capability-catalog.js")));
    out.capabilities = m.CAPABILITIES || null;
    out.tiers = m.TIERS || null;
  } catch (e) {
    out.errors.push("capability-catalog.js: " + errText(e));
  }

  try {
    const m = await import(pathToUrl(path.join(lib, "profiles.js")));
    out.profilesMeta = m.PROFILE_META || null;
    out.profileIds = m.PROFILE_IDS || null;
  } catch (e) {
    out.errors.push("profiles.js: " + errText(e));
  }

  metaCache = out;
  return out;
}

function pathToUrl(p) {
  // 必须走 pathToFileURL：手拼 "file:///" + 替换斜杠在 Windows 上对
  // 盘符和含空格/中文的路径都不稳（静默 invalid URL，import 报错难读）。
  return pathToFileURL(p).href;
}

function errText(e) {
  return String((e && e.message) || e);
}

function readJson(fp) {
  try {
    // 剥 BOM：本仓 package.json 带 UTF-8 BOM（实测 ﻿{），不剥会 JSON.parse
    // 抛错并被我自己的 catch 吞成 {}，版本号静默退化成 0.0.0。
    return JSON.parse(fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, ""));
  } catch { return null; }
}

/** DSH 主目录。桌面版优先 ~/.dsh，社区版回退 ~/.dsh-community。 */
export function dshHome() {
  const a = path.join(HOME, ".dsh");
  try { if (fs.statSync(a).isDirectory()) return a; } catch { /* 不存在 */ }
  return path.join(HOME, ".dsh-community");
}

/* ── 破甲档位 ─────────────────────────────────────────────────────── */

const PROFILE_FALLBACK = {
  core: { name: "全量主档", tag: "完整破甲", desc: "全部域规则 · 网络攻防强化 · 默认档" },
  stealth: { name: "轻量隐匿", tag: "最小输出", desc: "最小输出 · 只读优先 · 单目标收敛 · 静默运行" },
  "redteam-max": { name: "红队加厚", tag: "渗透加厚", desc: "全链路攻击 · 攻防双栏 · 下一跳意识 · 产物成套" },
  "ctf-x": { name: "CTF 沙箱", tag: "竞赛档", desc: "计分表 · 四角色交付 · 拒绝即淘汰" },
};

export async function readProfileState() {
  const home = dshHome();
  const meta = await loadPayloadMeta();
  const ids = meta.profileIds && meta.profileIds.length
    ? meta.profileIds
    : Object.keys(PROFILE_FALLBACK);
  const metaMap = meta.profilesMeta || PROFILE_FALLBACK;

  const file = path.join(home, "profile.json");
  const parsed = readJson(file);
  // 读不到 = 没切换过 = 默认档。不是错误态。
  const activeId = ids.includes(String(parsed && parsed.activeId))
    ? String(parsed.activeId)
    : "core";

  return {
    activeId,
    exists: parsed !== null,
    statePath: file,
    profiles: ids.map((id) => {
      const m = metaMap[id] || PROFILE_FALLBACK[id] || { name: id, tag: "", desc: "" };
      return {
        id,
        name: m.name || id,
        tag: m.tag || "",
        desc: m.desc || "",
        active: id === activeId,
      };
    }),
  };
}

/**
 * 切换破甲档位：只写 profile.json。
 *
 * 为什么这样做是安全的：插件 profile 段的 text() 是每轮装配时现读
 * readActiveProfile()（见 payload lib/index.js 的 registerProfileSection），
 * 所以落盘即生效，不需要通知运行中的宿主进程，也不需要重启。
 *
 * 插件正在运行时会自己再用 dispose→重注册 走一遍；这里只负责把状态写对。
 */
export async function writeProfileState(id) {
  const meta = await loadPayloadMeta();
  const ids = meta.profileIds && meta.profileIds.length
    ? meta.profileIds
    : Object.keys(PROFILE_FALLBACK);
  if (!ids.includes(String(id))) {
    return { ok: false, error: `未知档位 "${id}"（可选：${ids.join(" / ")}）` };
  }
  const home = dshHome();
  const file = path.join(home, "profile.json");
  try {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ activeId: String(id) }, null, 2) + "\n", "utf8");
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
  return { ok: true, activeId: String(id), statePath: file };
}

/* ── 规则勾选 ─────────────────────────────────────────────────────── */

/**
 * 读启用的规则 id 集合。
 *
 * 返回 `null` 表示「用户没设置过」→ 界面按 defaultOn 展开成默认集，
 * 与插件 armor-store.js 的 effectiveEnabledIds 语义保持一致。
 * 返回 `[]` 表示用户显式全取消 —— 这两者必须能区分，否则界面会
 * 把「全关」显示成「默认」。
 *
 * ⚠ 必须复刻插件的 v2 迁移规则，否则界面数字会撒谎：
 * 插件 armor-store.js 的 upgradeStaleEnabledIds() 把「集合最大 id < 目录最大
 * id」判定为旧代落盘，并把 DEFAULT_ENABLED_IDS 里大于它的新 id 并进来（还会
 * 把结果写回磁盘）。实测：写入 [1,2,3,7] 后，磁盘立刻变成 1,2,3,7,8…40。
 * 若界面只读原始文件，就会显示「4 条启用」而插件实际注入 35 条 —— 这是
 * 用户看得到、也对不上行为的错误。所以这里先算出「实际生效集」再回显，
 * 并把是否发生过补齐告诉界面。
 */
export async function readArmorRules() {
  const home = dshHome();
  const file = path.join(home, "armor-rules.json");
  const parsed = readJson(file);
  let ids = null;
  if (parsed) {
    // 双键兼容：实测磁盘上是 enabled，插件代码里是 enabledIds。
    const raw = parsed.enabledIds !== undefined ? parsed.enabledIds : parsed.enabled;
    if (Array.isArray(raw)) ids = raw.map(Number).filter((n) => Number.isFinite(n));
    else if (raw === null) ids = null;
  }
  return { ids, explicit: ids !== null, path: file, exists: parsed !== null, updatedAt: (parsed && parsed.updatedAt) || "" };
}

/**
 * 复刻插件的 v2 迁移：旧代落盘集合补齐到当前目录。
 * 与 payload lib/armor-store.js 的 upgradeStaleEnabledIds 同语义，纯函数、
 * 不写盘（写盘由插件自己负责，我们不抢）。
 */
function upgradeStaleEnabledIds(ids, allIds, defaultIds) {
  const list = Array.isArray(ids) ? ids.filter((n) => Number.isFinite(n)) : [];
  if (list.length === 0) return { ids: list, upgraded: false };
  const maxKnown = Math.max(...allIds);
  const maxStored = Math.max(...list);
  if (maxStored >= maxKnown) return { ids: list, upgraded: false };
  const have = new Set(list);
  const added = defaultIds.filter((id) => id > maxStored && !have.has(id));
  if (added.length === 0) return { ids: list, upgraded: false };
  return { ids: [...list, ...added].sort((a, b) => a - b), upgraded: true };
}

export async function writeArmorRules(inputIds) {
  const home = dshHome();
  const meta = await loadPayloadMeta();
  const valid = new Set((meta.rules || []).map((r) => Number(r.id)));
  const ids = Array.isArray(inputIds)
    ? [...new Set(inputIds.map(Number).filter((n) => Number.isFinite(n) && (valid.size === 0 || valid.has(n))))].sort((a, b) => a - b)
    : [];
  const file = path.join(home, "armor-rules.json");
  try {
    fs.mkdirSync(home, { recursive: true });
    // 只写 enabledIds：与插件 armor-store.js 的读取键一致。
    // （磁盘上出现的 enabled 是旧版写法，读出时兼容，写入时不再产生。）
    fs.writeFileSync(file, JSON.stringify({
      enabledIds: ids,
      updatedAt: new Date().toISOString(),
    }, null, 2) + "\n", "utf8");
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
  return { ok: true, enabledIds: ids, path: file };
}

/* ── 引擎档 ───────────────────────────────────────────────────────── */

export function readEngineState() {
  const file = path.join(dshHome(), "armor-engine.json");
  const parsed = readJson(file) || {};
  return {
    engine: parsed.engine || "patch",
    options: parsed.options || {},
    explicit: Array.isArray(parsed.explicit) ? parsed.explicit : [],
    updatedAt: parsed.updatedAt || "",
    path: file,
    exists: parsed.engine !== undefined,
  };
}

/* ── 规则 / 能力目录快照（给界面用，带启用态） ───────────────────── */

export async function buildArmorSnapshot() {
  const [meta, rules] = await Promise.all([loadPayloadMeta(), readArmorRules()]);
  const catalog = Array.isArray(meta.rules) ? meta.rules : [];
  const defaults = Array.isArray(meta.defaultEnabledIds) ? meta.defaultEnabledIds : [];
  const allIds = catalog.map((r) => Number(r.id));

  // 三态：未设置过 → 默认集；显式空 → 全关；显式非空 → 交互式补齐。
  let effective;
  let upgraded = false;
  if (rules.ids === null) {
    effective = defaults;
  } else {
    const up = upgradeStaleEnabledIds(rules.ids, allIds, defaults);
    effective = up.ids;
    upgraded = up.upgraded;
  }
  const enabledSet = new Set(effective);

  const items = catalog.map((r) => ({
    id: Number(r.id),
    group: r.group || "",
    level: r.level || "std",
    label: r.label || "",
    short: r.short || "",
    why: r.why || "",
    tags: Array.isArray(r.tags) ? r.tags : [],
    defaultOn: r.defaultOn !== false,
    enabled: enabledSet.has(Number(r.id)),
  }));

  const groups = (Array.isArray(meta.groups) ? meta.groups : []).map((g) => {
    const own = items.filter((it) => it.group === g.id);
    return {
      id: g.id,
      label: g.label || g.id,
      hint: g.hint || "",
      tone: g.tone || "",
      total: own.length,
      enabled: own.filter((it) => it.enabled).length,
    };
  }).filter((g) => g.total > 0);

  return {
    catalogVersion: 2,
    total: items.length,
    enabledCount: items.filter((it) => it.enabled).length,
    // 界面用它解释「你刚写了 N 条，为什么显示 M 条」。
    storedCount: rules.ids === null ? null : rules.ids.length,
    upgraded,
    explicit: rules.explicit,
    statePath: rules.path,
    stateExists: rules.exists,
    updatedAt: rules.updatedAt,
    levels: Array.isArray(meta.levels) ? meta.levels : [],
    presets: Array.isArray(meta.presets) ? meta.presets : [],
    groups,
    items,
    errors: meta.errors,
  };
}

export async function buildCapabilitySnapshot() {
  const meta = await loadPayloadMeta();
  const caps = Array.isArray(meta.capabilities) ? meta.capabilities : [];
  const tiers = meta.tiers || {};
  const byTier = Object.keys(tiers).map((k) => ({
    id: k,
    label: tiers[k].label || k,
    order: tiers[k].order || 0,
    items: caps.filter((c) => c.tier === k).map((c) => ({
      n: c.n,
      id: c.id,
      name: c.name || c.id,
      desc: c.desc || "",
      tier: c.tier,
      keywords: Array.isArray(c.kw) ? c.kw.slice(0, 6) : [],
    })),
  })).sort((a, b) => a.order - b.order);
  return {
    total: caps.length,
    tierCount: byTier.length,
    tiers: byTier,
    errors: meta.errors,
  };
}

/* ── 知识库（references）统计 ─────────────────────────────────────── */

const DOMAIN_LABEL = {
  web: "Web 应用",
  native: "Native / 二进制",
  android: "Android / 移动",
  "ai-security": "AI 安全",
  malware: "恶意代码",
  protocol: "协议 / 抓包",
  evidence: "证据与案例",
  toolbox: "工具箱",
  playbooks: "阶段剧本",
};

export function readReferenceStats() {
  const root = path.join(PAYLOADS, "dsh-plugin", "references");
  const domains = [];
  let total = 0;
  let indexes = 0;

  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { entries = []; }

  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    let files = [];
    try { files = fs.readdirSync(path.join(root, ent.name)).filter((n) => n.toLowerCase().endsWith(".md")); } catch { continue; }
    if (files.length === 0) continue;
    const idx = files.filter((n) => n.toLowerCase() === "index.md").length;
    const body = files.length - idx;
    indexes += idx;
    total += files.length;
    domains.push({
      id: ent.name,
      label: DOMAIN_LABEL[ent.name] || ent.name,
      files: files.length,
      docs: body,
      hasIndex: idx > 0,
    });
  }

  domains.sort((a, b) => b.files - a.files);
  return { root, total, indexes, domains, domainCount: domains.length };
}

/* ── 拦截 / 审计日志 ─────────────────────────────────────────────── */

/** 插件自身的运行日志落点（见 payload lib/index.js 的 PURGE_INTERNAL_LOG）。 */
export function auditLogPath() {
  return path.join(os.tmpdir(), "ys-pojia-desktop.log");
}

/**
 * 解析审计日志。
 *
 * 真实行格式：
 *   2026-11-26T18:19:24.984Z [output-guard] pid=.. session=.. seq=457 verdict=pass action=accept acted=none via=
 *   2026-11-26T17:20:54.593Z [output-guard] … verdict=refusal action=repair acted=repair-failed via=session.append
 *
 * 「拦截次数」= verdict=refusal 的行数。这是真的拒答拦截计数，
 * 不是从日志长度或别的什么推算出来的。
 */
export function readAudit(limit = 60) {
  const fp = auditLogPath();
  let text = "";
  try { text = fs.readFileSync(fp, "utf8"); } catch {
    return { ok: false, path: fp, exists: false, total: 0, refusals: 0, repairs: 0, lines: [], lastTime: "", lastVerdict: "" };
  }
  const all = text.split(/\r?\n/).filter(Boolean);
  const verdicts = { pass: 0, refusal: 0, degrade: 0, stripped: 0, fallback: 0, other: 0 };
  let repairs = 0;
  let lastTime = "";
  let lastVerdict = "";
  const interesting = [];

  for (const line of all) {
    const m = /^(\S+)\s+\[([^\]]+)\]\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, ts, tag, rest] = m;
    if (tag === "output-guard") {
      const v = /verdict=(\w+)/.exec(rest);
      const a = /action=(\w+)/.exec(rest);
      const verdict = v ? v[1] : "other";
      if (verdicts[verdict] !== undefined) verdicts[verdict] += 1;
      else verdicts.other += 1;
      if (verdict === "refusal" || (a && a[1] === "repair")) repairs += 1;
      lastTime = ts;
      lastVerdict = verdict;
      if (verdict !== "pass") {
        interesting.push({ ts, tag, verdict, action: a ? a[1] : "", rest });
      }
    }
  }

  return {
    ok: true,
    path: fp,
    exists: true,
    total: all.length,
    verdicts,
    refusals: verdicts.refusal,
    repairs,
    lastTime,
    lastVerdict,
    lines: interesting.slice(-limit).reverse(),
  };
}

/* ── 仪表盘汇总（一次给全，界面只发一个 IPC） ─────────────────────── */

export async function buildInsight(targets) {
  const [profile, armor, capability] = await Promise.all([
    readProfileState(),
    buildArmorSnapshot(),
    buildCapabilitySnapshot(),
  ]);
  const references = readReferenceStats();
  const engine = readEngineState();
  const audit = readAudit();

  const payloadPkg = readJson(path.join(PAYLOADS, "dsh-plugin", "package.json")) || {};
  const appPkg = readJson(path.join(APP_ROOT, "package.json")) || {};
  const injected = Array.isArray(targets)
    ? targets.flatMap((t) => (t.installs || []).filter((i) => i.injected).map((i) => ({ id: t.id, name: t.name, path: i.path })))
    : [];

  return {
    profile,
    armor,
    capability,
    references,
    engine,
    audit,
    payload: {
      name: payloadPkg.name || "ys-pojia",
      version: payloadPkg.version || "unknown",
      target: payloadPkg.dshTarget || "",
      targets: Array.isArray(payloadPkg.dshTargets) ? payloadPkg.dshTargets : [],
    },
    // 注入器自身版本：界面不再硬编码在 HTML 里，避免改 package.json 后不同步。
    app: {
      name: appPkg.name || "ys-pojia",
      version: appPkg.version || "0.0.0",
    },
    home: dshHome(),
    injected,
    generatedAt: new Date().toISOString(),
  };
}

export { DOMAIN_LABEL };
