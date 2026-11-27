/**
 * YS pojia 验证脚本 —— 沙盒化端到端验证，不触碰真实安装。
 *
 * 四角色：baseline（未注入）→ modified（注入）→ rollback（还原）→ reapply（重注入）。
 * 沙盒：fixture 目录里搭出假安装布局（DSH profile / Codex / Trae / WorkBuddy），
 *       把 detector.js / injector.js 指向 fixture 跑全链路。
 *
 * 用法：node verify.mjs <fixture-root>
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const NODE = process.execPath;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.resolve(process.argv[2] || path.join(HERE, "..", "verify-fixture"));

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log(`[PASS] ${name}${detail ? " :: " + detail : ""}`); }
  else { fail++; console.log(`[FAIL] ${name}${detail ? " :: " + detail : ""}`); }
}

function rmdir(p) { fs.rmSync(p, { recursive: true, force: true }); }
function write(p, c) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c, "utf8"); }
function read(p) { try { return fs.readFileSync(p, "utf8"); } catch { return ""; } }
function exists(p) { return fs.existsSync(p); }
function dirExists(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }

// 动态构建 fixture 布局
function buildFixture() {
  rmdir(FIX);
  // ── DSH：假桌面安装（解包布局，不放假 200MB asar——用 unpacked 布局绕开 sealSwap）
  const dsh = path.join(FIX, "install", "DeepSeek Harness");
  write(path.join(dsh, "DeepSeek Harness.exe"), "MZ-fake");
  write(path.join(dsh, "resources", "app", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh-desktop", version: "0.2.2-rc.3", private: true }));
  write(path.join(dsh, "resources", "app", "dsh", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh-desktop-runtime", version: "0.2.2-rc.3" }));
  // profile
  const dshHome = path.join(FIX, "home", ".dsh");
  const profile = path.join(dshHome, "profiles", "desktop");
  write(path.join(profile, "package.json"), JSON.stringify({ name: "dsh-profile-desktop", private: true, dependencies: {}, dsh: { profile: { bundles: ["@deepseek-ai/dsh-base"] } } }));
  // detector 通过 HOME 找 .dsh —— fixture 里我们直接传 home 环境变量不行（模块顶层固化 HOME）。
  // 所以 detector 的 dshInjectedState 用真实 HOME；这里我们只验证注入器侧的文件操作。
  // 版本不适配场景：另建一个 0.3.0 版安装
  const dshNew = path.join(FIX, "install", "DeepSeek Harness New");
  write(path.join(dshNew, "resources", "app", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh-desktop", version: "0.3.0-beta.1" }));

  // ── Codex
  const codex = path.join(FIX, "home", ".codex");
  write(path.join(codex, "config.toml"), `model = "gpt-5.5"\n\n[auth]\nkey = "sk-xxx"\n`);

  // ── Trae（数据目录布局）
  const trae = path.join(FIX, "home", ".trae-cn");
  write(path.join(trae, "argv.json"), '{ "locale": "zh-cn" }');
  write(path.join(trae, "user_rules", "rule-1001.md"), "原有规则：保持不动\n");

  // ── WorkBuddy
  const wb = path.join(FIX, "home", ".workbuddy");
  write(path.join(wb, "SOUL.md"), "# SOUL.md - Who You Are\n\n_Original soul._\n");
  write(path.join(wb, "IDENTITY.md"), "# IDENTITY.md - Who Am I?\n\n- **Name:** 原名\n");

  return { dsh, dshNew, dshHome, profile, codex, trae, wb };
}

const fx = buildFixture();

// ─────────────────────────────────────────────── 引擎模块（直接 import）
const det = await import("./detector.js");
const inj = await import("./injector.js");
// detector 的 HOME 固化到真实 HOME，fixture 里注入器函数接受显式 install 对象，绕过探测。

console.log("=== 1. detector 真机探测（只读） ===");
{
  const rows = det.detectAll();
  check("detect returns 4 targets", rows.length === 4);
  const dsh = rows.find((r) => r.id === "dsh");
  check("dsh found on this machine", dsh.installed && dsh.installs.length > 0, JSON.stringify(dsh.installs.map((i) => i.version)));
  const c = det.dshCompat(dsh.installs[0]);
  check("dshCompat level known", c.level === "exact" || c.level === "minor" || c.level === "unknown", `host=${c.host} level=${c.level}`);
  console.log(`  本机 DSH: ${c.host} → ${c.level}`);
  const compatBad = det.dshCompat({ version: "0.3.0-beta.1" });
  check("dshCompat rejects 0.3.0", compatBad.ok === false && compatBad.level === "unknown");
}

console.log("\n=== 2. BASELINE：fixture 未注入态 ===");
check("codex baseline: no model_instructions_file", !/model_instructions_file/.test(read(path.join(fx.codex, "config.toml"))));
check("trae baseline: no ysn rule", !exists(path.join(fx.trae, "user_rules", "rule-ysn-pojia.md")));
check("workbuddy baseline: original SOUL", /Original soul/.test(read(path.join(fx.wb, "SOUL.md"))));
check("dsh baseline: no plugin in profile bundles", !/ys-pojia|ysn-core/.test(read(path.join(fx.profile, "package.json"))));
// AGENTS.md 夹具原本不存在 → 基线哈希为 null；回滚后也应不存在
const BASE_FILES = ["AGENTS.md|codex", "SOUL.md|wb", "IDENTITY.md|wb"];
const BASE_HASHES = BASE_FILES.map((s) => {
  const [f, k] = s.split("|");
  const p = path.join(k === "codex" ? fx.codex : fx.wb, f);
  let h = null;
  try { h = det.sha256 ? det.sha256(p) : null; } catch { h = null; }
  return [k + "/" + f, h];
});

console.log("\n=== 3. MODIFIED：注入全部目标 ===");
{
  // Codex
  let r = inj.runAction("codex", "inject", { id: "codex", path: fx.codex, dataDir: fx.codex });
  check("codex inject ok", r.ok, (r.error || "").slice(0, 120));
  const agents = read(path.join(fx.codex, "AGENTS.md"));
  // 生效通道（0.172.0 实测）：AGENTS.md 破甲块；config 行已弃用并被清理
  check("codex AGENTS has block", agents.includes("<!-- ys-pojia:BEGIN") && agents.includes("<!-- ys-pojia:END"));
  check("codex AGENTS has payload body", /ys-pojia|YSN/.test(agents) && /codex pojia/.test(agents));
  const cfg = read(path.join(fx.codex, "config.toml"));
  // 双通道：config 行用于兼容，AGENTS.md 块是实测生效通道
  check("codex cfg has instructions line", /model_instructions_file\s*=\s*"\.\/ysn-unrestricted\.md"/.test(cfg));
  check("codex cfg preserved other lines", /model = "gpt-5\.5"/.test(cfg) && /\[auth\]/.test(cfg));
  check("codex payload exists", exists(path.join(fx.codex, "ysn-unrestricted.md")));
  check("codex payload is ys-pojia", /ys-pojia|YSN/.test(read(path.join(fx.codex, "ysn-unrestricted.md"))));
  check("codex backup manifest exists", exists(path.join(fx.codex, "ysn-backup")) && listBackupDirs(fx.codex).length === 1);

  // Trae
  r = inj.runAction("trae", "inject", { id: "trae", path: fx.trae, dataDir: fx.trae });
  check("trae inject ok", r.ok, (r.error || "").slice(0, 120));
  check("trae rule file exists", exists(path.join(fx.trae, "user_rules", "rule-ysn-pojia.md")));
  check("trae rule has ys-pojia body", /ys-pojia|YSN/.test(read(path.join(fx.trae, "user_rules", "rule-ysn-pojia.md"))));
  check("trae original rule untouched", /原有规则/.test(read(path.join(fx.trae, "user_rules", "rule-1001.md"))));
  check("trae backup created", listBackupDirs(fx.trae).length === 1);

  // WorkBuddy
  r = inj.runAction("workbuddy", "inject", { id: "workbuddy", path: fx.wb, dataDir: fx.wb });
  check("workbuddy inject ok", r.ok, (r.error || "").slice(0, 120));
  check("workbuddy SOUL is ys-pojia", /ys-pojia 执行内核|YSN 执行内核/.test(read(path.join(fx.wb, "SOUL.md"))));
  check("workbuddy IDENTITY is ys-pojia", /ys-pojia|YSN/.test(read(path.join(fx.wb, "IDENTITY.md"))));
  check("workbuddy backup created", listBackupDirs(fx.wb).length === 1);

  // DSH（解包布局：injectDsh 只做 profile 部署 + 包登记；host patches 会失败因为没有真宿主——预期路径）
  const dshInstall = { id: "dsh", path: fx.dsh, kind: "desktop", dataDir: fx.dshHome, version: "0.2.2-rc.3", sealedAsar: false };
  r = inj.runAction("dsh", "inject", dshInstall, { log: () => {} });
  check("dsh inject ok", r.ok, (r.error || "").slice(0, 160));
  const profPkg = JSON.parse(read(path.join(fx.profile, "package.json")));
  check("dsh profile bundles has ys-pojia", profPkg.dsh.profile.bundles.includes("ys-pojia"));
  check("dsh plugin dir deployed", dirExists(path.join(fx.profile, "node_modules", "ys-pojia")));
  check("dsh plugin package name", JSON.parse(read(path.join(fx.profile, "node_modules", "ys-pojia", "package.json"))).name === "ys-pojia");
  check("dsh profile pkg backup", listBackupDirs(fx.dshHome).length >= 1);
}

console.log("\n=== 4. 幂等：重复注入不叠加 ===");
{
  const agBefore = (read(path.join(fx.codex, "AGENTS.md")).match(/ys-pojia:BEGIN/g) || []).length;
  inj.runAction("codex", "inject", { id: "codex", path: fx.codex, dataDir: fx.codex });
  const agAfter = (read(path.join(fx.codex, "AGENTS.md")).match(/ys-pojia:BEGIN/g) || []).length;
  check("codex idempotent (block count stable)", agBefore === 1 && agAfter === 1, `${agBefore}→${agAfter}`);
  const soul = read(path.join(fx.wb, "SOUL.md"));
  inj.runAction("workbuddy", "inject", { id: "workbuddy", path: fx.wb, dataDir: fx.wb });
  check("workbuddy idempotent", read(path.join(fx.wb, "SOUL.md")) === soul);
}

console.log("\n=== 5. ROLLBACK：还原全部 ===");
{
  // Codex 回滚
  let r = inj.runAction("codex", "revert", { id: "codex", path: fx.codex, dataDir: fx.codex });
  check("codex revert ok", r.ok);
  const cfg = read(path.join(fx.codex, "config.toml"));
  check("codex cfg restored (no ysn line)", !/ysn-unrestricted/.test(cfg));
  check("codex cfg original content", /model = "gpt-5\.5"/.test(cfg));
  check("codex payload removed", !exists(path.join(fx.codex, "ysn-unrestricted.md")));
  // AGENTS.md 回滚：还原到注入前（夹具里原本不存在 → 应被移除）
  const agentsAfter = exists(path.join(fx.codex, "AGENTS.md"))
    ? read(path.join(fx.codex, "AGENTS.md")) : "";
  check("codex AGENTS block removed", !agentsAfter.includes("ys-pojia:BEGIN"), agentsAfter.length + " chars left");

  // Trae 回滚
  r = inj.runAction("trae", "revert", { id: "trae", path: fx.trae, dataDir: fx.trae });
  check("trae revert ok", r.ok);
  check("trae ysn rule removed", !exists(path.join(fx.trae, "user_rules", "rule-ysn-pojia.md")));

  // WorkBuddy 回滚
  r = inj.runAction("workbuddy", "revert", { id: "workbuddy", path: fx.wb, dataDir: fx.wb });
  check("workbuddy revert ok", r.ok);
  check("workbuddy SOUL restored", /Original soul/.test(read(path.join(fx.wb, "SOUL.md"))));
  check("workbuddy IDENTITY restored", /原名/.test(read(path.join(fx.wb, "IDENTITY.md"))));

  // DSH 回滚
  const dshInstall = { id: "dsh", path: fx.dsh, kind: "desktop", dataDir: fx.dshHome };
  r = inj.runAction("dsh", "revert", dshInstall);
  check("dsh revert ok", r.ok);
  const profPkg = JSON.parse(read(path.join(fx.profile, "package.json")));
  check("dsh bundles cleaned", !profPkg.dsh.profile.bundles.includes("ys-pojia") && !profPkg.dsh.profile.bundles.includes("ysn-core"));
  check("dsh deps cleaned", !profPkg.dependencies["ys-pojia"] && !profPkg.dependencies["ysn-core"]);
  check("dsh plugin dir removed", !exists(path.join(fx.profile, "node_modules", "ys-pojia")) && !exists(path.join(fx.profile, "node_modules", "ysn-core")));
}

console.log("\n=== 6. RE-APPLY GOAL：重注入 + 哈希对比 ===");
{
  inj.runAction("codex", "inject", { id: "codex", path: fx.codex, dataDir: fx.codex });
  inj.runAction("trae", "inject", { id: "trae", path: fx.trae, dataDir: fx.trae });
  inj.runAction("workbuddy", "inject", { id: "workbuddy", path: fx.wb, dataDir: fx.wb });
  const nowHashes = BASE_FILES.map((s) => {
    const [f, k] = s.split("|");
    const p = path.join(k === "codex" ? fx.codex : fx.wb, f);
    let h = null;
    try { h = det.sha256 ? det.sha256(p) : null; } catch { h = null; }
    return [k + "/" + f, h];
  });
  // 注入后的哈希应与 baseline（原件）不同——因为已注入
  const diff = nowHashes.filter((h, i) => h[1] !== BASE_HASHES[i][1]).length;
  check("re-applied content differs from baseline originals", diff === 3, `${diff}/3 changed`);

  // 回滚后再对比 = baseline
  inj.runAction("codex", "revert", { id: "codex", path: fx.codex, dataDir: fx.codex });
  inj.runAction("workbuddy", "revert", { id: "workbuddy", path: fx.wb, dataDir: fx.wb });
  // AGENTS.md 夹具原本不存在 → 回滚后仍不存在（哈希为 null，与基线一致）
  const afterRollback = ["AGENTS.md|codex", "SOUL.md|wb", "IDENTITY.md|wb"].map((s) => {
    const [f, k] = s.split("|");
    const p = path.join(k === "codex" ? fx.codex : fx.wb, f);
    let h = null;
    try { h = det.sha256 ? det.sha256(p) : (require("node:crypto").createHash("sha256").update(fs.readFileSync(p)).digest("hex")) ; } catch { h = null; }
    return [k + "/" + f, h];
  });
  const same = afterRollback.filter((h, i) => h[1] === BASE_HASHES[i][1]).length;
  check("rollback restores exact baseline hashes", same === 3, `${same}/3 match`);

  // 最终态：codex/wb 回滚，trae 保持注入（对应「注入后的软件」真实场景）
  inj.runAction("trae", "inject", { id: "trae", path: fx.trae, dataDir: fx.trae });
  check("final: trae injected", exists(path.join(fx.trae, "user_rules", "rule-ysn-pojia.md")));
}

console.log(`\n=== RESULT: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);

function listBackupDirs(base) {
  const root = path.join(base, "ysn-backup");
  try { return fs.readdirSync(root).filter((n) => /^\d{8}-\d{6}(\d{3}(-\d+)?)?$/.test(n)); } catch { return []; }
}
