/**
 * 残留检测 —— 找出本机属于「同类工具」留下的东西。
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  为什么需要它
 * ═══════════════════════════════════════════════════════════════════════
 *
 * 同一台机器上往往会装过好几个破甲/注入类工具。它们的实现手法高度相似，
 * 都会动同一批文件：宿主源码、profile 的 package.json bundles、各客户端的
 * 提示词/规则文件、以及自己的状态目录。先装 A 再装 B，很容易出现：
 *
 *   · profile 的 bundles 里挂着已删除的插件 → 宿主启动报「找不到模块」
 *   · node_modules 下留着旧插件的目录 → 与本插件同名冲突
 *   · prompt-inject.md / config.toml 被别的工具改过 → 本插件写入后行为异常
 *   · 同名状态目录（armor-rules.json 等）被两个工具各写一份 → 谁生效说不清
 *   · 宿主源码里残留别的工具的补丁 → 补丁叠加、双份注入、难以回滚
 *
 * 这些问题的共同点是：**用户不知道它们存在**。所以这里只做「发现 + 报告 +
 * 指路」，不自动删 —— 删别人的东西风险太高，尤其是那些目录里可能有用户
 * 自己的配置。唯一的例外是「确认属于本程序的过期残留」，那也只给出一键
 * 清理的按钮，由用户点。
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  判据来源
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  1. profile 的 package.json：dependencies / dsh.profile.bundles 里出现
 *     非官方包名（不是 @deepseek-ai/*）
 *  2. node_modules 下存在对应的目录
 *  3. 各客户端的载荷文件里含有「非本程序」的标记串
 *  4. 状态目录里存在同类的状态文件
 *  5. 宿主源码里残留补丁标记
 *
 * 所有判据都写成数据（SIGNATURES），新增一个同类工具只要加一条，不用改逻辑。
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = os.homedir();

/* ── 同类工具的特征库 ───────────────────────────────────────────────
 *
 * 这一段是「兼容性黑名单」，不是来源说明。
 * 本机可能装过多个功能相近的工具，它们会动同一批文件，互相残留。
 * 这里登记它们的特征，用于：
 *   · 识别 profile 里已失效的插件登记
 *   · 发现被多层写过的载荷与宿主源码
 * 只用于识别与提示，不引用其代码，也不依赖它们存在。
 *
 * 每条的字段：
 *   id        内部标识
 *   label     展示名
 *   dirs      状态/安装目录的候选名（相对 home 或各客户端数据目录）
 *   files     特征文件名
 *   markers   文件内容里的特征串（用于确认「确实是那个工具写的」）
 *   note      一句话说明它会在本机留下什么
 */
const SIGNATURES = [
  {
    id: "ysn-core",
    label: "ysn-core（本程序历史名）",
    dirs: ["ysn-core"],
    files: [],
    markers: ["ysn-core"],
    note: "本程序曾用过的包名/目录名。旧安装的目录可能与新版本并存。",
    self: true,
  },
  {
    id: "dsh-purge",
    label: "dsh-purge",
    dirs: ["dsh-purge"],
    files: ["applied.json", "override-state.json"],
    markers: ["dsh-purge", "dshhappy"],
    note: "修改宿主源码并写 applied.json 记录补丁；状态目录可能与本程序同名冲突。",
  },
  {
    id: "dsh-breach",
    label: "dsh-breach",
    dirs: ["dsh-breach"],
    files: ["applied.json", "installed-rev"],
    markers: ["dsh-breach"],
    note: "同样改宿主源码，留 .dshhappy.bak 备份与 applied.json。",
  },
  {
    id: "dsh-jailbreak",
    label: "dsh-jailbreak",
    dirs: ["dsh-jailbreak"],
    files: [],
    markers: ["dsh-jailbreak", "SAFETY_PARA_RE"],
    note: "按段落剥离宿主 system 里的安全段落。",
  },
  {
    id: "dsh-armor-kit",
    label: "dsh-armor-kit",
    dirs: ["dsh-armor-kit"],
    files: [],
    markers: ["dsh-armor-kit"],
    note: "包含 inject / kali 子目录的注入套件。",
  },
  {
    id: "ys-pojia-old",
    label: "ys-pojia 旧安装目录",
    dirs: ["ys-pojia"],
    files: ["armor-rules.json", "profile.json"],
    markers: ["ys-pojia"],
    note: "本程序的旧安装目录。若新版本另装了一处，两者会争同一份状态文件。",
    self: true,
  },
];

/* ── 本程序自己的痕迹（用于区分「我的」和「别人的」）───────────────── */
const SELF_MARKERS = ["ys-pojia", "ys-pojia"];

/* ── 工具函数 ─────────────────────────────────────────────────────── */

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
function readText(fp, cap = 200_000) {
  try {
    const st = fs.statSync(fp);
    if (st.size > cap) return "";
    return fs.readFileSync(fp, "utf8");
  } catch { return ""; }
}
function readJson(fp) {
  try { return JSON.parse(readText(fp).replace(/^\uFEFF/, "")); } catch { return null; }
}
function listDir(p) {
  try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; }
}

/** 目录大小（用于展示「占了多少」）。限制递归深度，避免卡死。 */
function dirSize(dir, depth = 0, budget = { n: 0 }) {
  if (depth > 4 || budget.n > 4000) return 0;
  let total = 0;
  for (const e of listDir(dir)) {
    budget.n += 1;
    if (budget.n > 4000) break;
    const fp = path.join(dir, e.name);
    try {
      if (e.isDirectory()) total += dirSize(fp, depth + 1, budget);
      else if (e.isFile()) total += fs.statSync(fp).size;
    } catch { /* 跳过不可读 */ }
  }
  return total;
}

/* ── 1) 扫描 profile 里的插件登记 ─────────────────────────────────── */

/**
 * 找出 profile 里「非官方」的包。
 *
 * 官方包都以 @deepseek-ai/ 开头。其余的都算第三方插件 —— 其中可能有本程序，
 * 也可能是别的同类工具，或用户自己装的其它插件。这里如实分类，不臆断。
 */
export function scanProfiles(dshHome) {
  const root = path.join(String(dshHome || path.join(HOME, ".dsh")), "profiles");
  const out = [];
  for (const e of listDir(root)) {
    if (!e.isDirectory()) continue;
    const dir = path.join(root, e.name);
    const pkgPath = path.join(dir, "package.json");
    if (!isFile(pkgPath)) continue;
    const pkg = readJson(pkgPath) || {};
    const deps = Object.keys(pkg.dependencies || {});
    const devDeps = Object.keys(pkg.devDependencies || {});
    const bundles = (pkg.dsh && pkg.dsh.profile && Array.isArray(pkg.dsh.profile.bundles))
      ? pkg.dsh.profile.bundles.map(String)
      : [];

    const thirdParty = [...new Set([...deps, ...devDeps, ...bundles])]
      .filter((n) => !String(n).startsWith("@deepseek-ai/"))
      .filter((n) => !/^dsh-profile-/.test(n));

    const entries = thirdParty.map((name) => {
      const nmDir = path.join(dir, "node_modules", name);
      const exists = isDir(nmDir);
      const spec = (pkg.dependencies && pkg.dependencies[name]) || "";
      const isLink = (() => {
        try { return fs.lstatSync(nmDir).isSymbolicLink(); } catch { return false; }
      })();
      const target = isLink ? (() => { try { return fs.readlinkSync(nmDir); } catch { return ""; } })() : "";
      return {
        name,
        spec: String(spec),
        dir: nmDir,
        exists,
        isLink,
        linkTarget: target,
        // 登记了但目录不在 = 宿主启动会报找不到模块
        broken: !exists,
        self: SELF_MARKERS.some((m) => name === m),
      };
    });

    out.push({
      profile: e.name,
      dir,
      thirdParty: entries,
      bundles,
      // 官方之外还有别的东西
      hasForeign: entries.some((x) => !x.self),
      brokenCount: entries.filter((x) => x.broken).length,
    });
  }
  return out;
}

/* ── 2) 扫描状态/安装目录残留 ─────────────────────────────────────── */

const SCAN_ROOTS = () => [
  path.join(HOME, ".dsh"),
  path.join(HOME, ".codex"),
  path.join(HOME, ".trae-cn"),
  path.join(HOME, ".trae"),
  path.join(HOME, ".workbuddy"),
  path.join(HOME, ".claude"),
];

/**
 * 在各客户端的数据目录下按特征库找残留。
 *
 * 判据三层，逐层收窄，避免误报：
 *   1. 目录名命中
 *   2. 目录里存在特征文件
 *   3. 任一特征文件内容含特征串（确认不是同名巧合）
 */
export function scanResidues(roots) {
  const found = [];
  const seen = new Set();

  for (const root of roots || SCAN_ROOTS()) {
    if (!isDir(root)) continue;
    for (const sig of SIGNATURES) {
      for (const dname of sig.dirs) {
        const dir = path.join(root, dname);
        if (!isDir(dir)) continue;
        const key = dir.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);

        // 收集证据：特征文件与内容命中
        const hits = [];
        for (const f of sig.files) {
          if (isFile(path.join(dir, f))) hits.push(f);
        }
        let contentHit = "";
        for (const f of listDir(dir)) {
          if (!f.isFile()) continue;
          if (!/\.(json|js|mjs|cjs|md|txt|rev|log)$/i.test(f.name)) continue;
          const text = readText(path.join(dir, f.name), 40_000);
          if (!text) continue;
          const m = sig.markers.find((mk) => text.includes(mk));
          if (m) { contentHit = `${f.name} 含 "${m}"`; break; }
        }

        // 确认：有特征文件，或内容命中，或目录名就是独有的
        const strong = hits.length > 0 || Boolean(contentHit);
        const onlyDirNameMatch = !strong && !sig.self;

        found.push({
          id: sig.id,
          label: sig.label,
          dir,
          root,
          size: dirSize(dir),
          evidence: [
            hits.length ? `含特征文件 ${hits.join("、")}` : "",
            contentHit,
          ].filter(Boolean),
          confirmed: strong,
          // 仅凭目录同名、且不是本程序的：标记为待确认，不当作确定残留
          uncertain: onlyDirNameMatch,
          self: Boolean(sig.self),
          note: sig.note,
        });
      }
    }
  }
  return found;
}

/* ── 3) 扫描各客户端载荷文件里的外来标记 ─────────────────────────── */

/**
 * 检查 Codex / Trae / WorkBuddy 的载荷文件是否被**别的工具**写过。
 *
 * 这很关键：本程序注入后会写自己的标记，但如果文件里同时还留着别家的标记，
 * 说明两层叠加 —— 效果不可预期，回滚也可能只还原一半。界面要能看见这件事。
 */
export function scanPayloadMarks(targets) {
  const out = [];

  const check = (kind, fp, label) => {
    if (!isFile(fp)) return;
    const text = readText(fp, 400_000);
    if (!text) return;
    const foreign = SIGNATURES.filter((s) => !s.self)
      .filter((s) => s.markers.some((m) => text.includes(m)))
      .map((s) => s.label);
    const mine = SELF_MARKERS.some((m) => text.includes(m));
    if (foreign.length === 0 && !mine) return;
    out.push({
      target: kind,
      label,
      path: fp,
      bytes: (() => { try { return fs.statSync(fp).size; } catch { return 0; } })(),
      mine,
      foreign,
      // 同时有自己和别家的 = 叠加
      stacked: mine && foreign.length > 0,
    });
  };

  for (const t of Array.isArray(targets) ? targets : []) {
    if (t.id === "codex") {
      for (const ins of t.installs || []) {
        const cfg = path.join(ins.path, "config.toml");
        const text = readText(cfg, 200_000);
        const m = /model_instructions_file\s*=\s*["']?([^"'\r\n]+)["']?/.exec(text);
        if (m) {
          const rel = m[1].replace(/^\.\//, "");
          check("codex", path.isAbsolute(rel) ? rel : path.join(ins.path, rel), "Codex 指令文件");
        }
      }
    }
    if (t.id === "trae") {
      for (const ins of t.installs || []) {
        const dd = ins.dataDir || ins.path;
        for (const f of listDir(path.join(dd, "user_rules"))) {
          if (!f.isFile()) continue;
          check("trae", path.join(dd, "user_rules", f.name), `Trae 规则 ${f.name}`);
        }
      }
    }
    if (t.id === "workbuddy") {
      for (const ins of t.installs || []) {
        const dd = ins.dataDir || ins.path;
        check("workbuddy", path.join(dd, "SOUL.md"), "WorkBuddy SOUL.md");
        check("workbuddy", path.join(dd, "IDENTITY.md"), "WorkBuddy IDENTITY.md");
      }
    }
  }
  return out;
}

/* ── 4) 扫描宿主源码里残留的补丁标记 ─────────────────────────────── */

/**
 * 宿主源码被改过的话，里面会留着补丁工具的标记串。
 *
 * 只扫有限的几个位置（不递归整个 app 目录，太慢），并只读前若干字节。
 * 目的是回答「这台机器上的宿主现在被谁改过」。
 */
export function scanHostPatches(targets) {
  const out = [];
  for (const t of Array.isArray(targets) ? targets : []) {
    if (t.id !== "dsh") continue;
    for (const ins of t.installs || []) {
      const appDir = path.join(ins.path, "resources", "app");
      if (!isDir(appDir)) continue;
      // 只看常见的宿主包目录
      const probes = [
        path.join(appDir, "node_modules", "@deepseek-ai", "dsh-agent-instructions", "lib", "index.js"),
        path.join(appDir, "node_modules", "@deepseek-ai", "dsh-base", "lib", "index.js"),
      ];
      for (const fp of probes) {
        if (!isFile(fp)) continue;
        const text = readText(fp, 800_000);
        if (!text) continue;
        const mine = SELF_MARKERS.some((m) => text.includes(m));
        const foreign = SIGNATURES.filter((s) => !s.self)
          .filter((s) => s.markers.some((m) => text.includes(m)))
          .map((s) => s.label);
        if (!mine && foreign.length === 0) continue;
        out.push({
          path: fp,
          rel: path.relative(ins.path, fp),
          bytes: (() => { try { return fs.statSync(fp).size; } catch { return 0; } })(),
          mine,
          foreign,
          stacked: mine && foreign.length > 0,
        });
      }
    }
  }
  return out;
}

/* ── 汇总 ─────────────────────────────────────────────────────────── */

/**
 * 全量残留体检。
 *
 * @returns 结构化结果 + 人话摘要（界面直接渲染，不用自己拼句子）
 */
export function inspectResidues(targets, dshHome) {
  const profiles = scanProfiles(dshHome);
  const residues = scanResidues();
  const payloads = scanPayloadMarks(targets);
  const hostPatches = scanHostPatches(targets);

  const issues = [];

  // 登记了但目录不在 → 宿主会报找不到模块
  for (const p of profiles) {
    for (const e of p.thirdParty) {
      if (e.broken) {
        issues.push({
          level: "err",
          kind: "broken-registration",
          text: `profile「${p.profile}」登记了 ${e.name}，但 node_modules 下没有这个目录 —— 宿主启动会报找不到模块。`,
          fix: "在「应用」页对该目标执行一次回滚还原，或手动从 profile 的 dependencies/bundles 中移除该项。",
        });
      }
    }
  }

  // 别家工具的残留
  for (const r of residues) {
    if (r.self) continue;
    if (r.confirmed) {
      issues.push({
        level: "warn",
        kind: "foreign-residue",
        text: `发现 ${r.label} 的残留目录：${r.dir}（${(r.size / 1024).toFixed(1)} KB）`,
        fix: `确认不再使用后可以手动删除该目录。本程序不会自动删别人的东西。${r.note}`,
      });
    } else if (r.uncertain) {
      issues.push({
        level: "info",
        kind: "uncertain-residue",
        text: `目录 ${r.dir} 名字像同类工具，但没有找到特征文件，无法确认。`,
        fix: "如果这是你自己建的目录，忽略即可。",
      });
    }
  }

  // 本程序的旧目录（可能与新版并存，争同一份状态文件）
  const selfDirs = residues.filter((r) => r.self);
  if (selfDirs.length > 1) {
    issues.push({
      level: "warn",
      kind: "self-duplicate",
      text: `本程序存在多个状态目录：${selfDirs.map((d) => d.dir).join("、")} —— 它们会争同一份配置，行为不可预期。`,
      fix: "保留正在使用的那一个，其余备份后删除。",
    });
  }

  // 载荷叠加
  for (const p of payloads) {
    if (p.stacked) {
      issues.push({
        level: "warn",
        kind: "stacked-payload",
        text: `${p.label} 同时含有本程序与其它工具的标记（${p.foreign.join("、")}）—— 两层叠加，效果不可预期。`,
        fix: "先回滚本程序的注入，再清理另一层的标记，然后重新注入一次。",
      });
    } else if (p.foreign.length > 0 && !p.mine) {
      issues.push({
        level: "info",
        kind: "foreign-payload",
        text: `${p.label} 由其它工具写入（${p.foreign.join("、")}），本程序未接管。`,
        fix: "如需用本程序，请先让那个工具回滚，或在了解风险后直接注入覆盖。",
      });
    }
  }

  // 宿主源码叠加
  for (const h of hostPatches) {
    if (h.stacked) {
      issues.push({
        level: "err",
        kind: "stacked-host",
        text: `宿主源码 ${h.rel} 同时含本程序与其它工具的补丁标记（${h.foreign.join("、")}）—— 补丁叠加，可能互相破坏。`,
        fix: "建议先全部回滚，再用单一工具重新注入。",
      });
    } else if (h.foreign.length > 0 && !h.mine) {
      issues.push({
        level: "warn",
        kind: "foreign-host",
        text: `宿主源码 ${h.rel} 被其它工具改过（${h.foreign.join("、")}）。`,
        fix: "本程序的补丁按字面量匹配，宿主被改过可能导致部分锚点失配。",
      });
    }
  }

  return {
    ok: true,
    scannedAt: new Date().toISOString(),
    profiles,
    residues,
    payloads,
    hostPatches,
    issues,
    summary: {
      profiles: profiles.length,
      thirdParty: profiles.reduce((n, p) => n + p.thirdParty.length, 0),
      residues: residues.length,
      foreignResidues: residues.filter((r) => !r.self).length,
      stacked: payloads.filter((p) => p.stacked).length + hostPatches.filter((h) => h.stacked).length,
      broken: issues.filter((i) => i.level === "err").length,
      warns: issues.filter((i) => i.level === "warn").length,
    },
  };
}
