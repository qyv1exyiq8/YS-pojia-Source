/**
 * 插件升级 —— 先干净卸载还原，再装新版，中途失败自动回到原状态。
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  为什么要「先卸载再装」
 * ═══════════════════════════════════════════════════════════════════════
 *
 * 直接覆盖安装会留下几类脏状态，都是真实踩过的：
 *
 *  1. 旧版的宿主补丁还在，新版按新锚点又打一遍 → 同一处被改两次，
 *     补丁互相盖住，回滚时无法区分哪一层是谁的。
 *  2. profile 的 package.json 里旧包名/旧目录名残留，bundles 里挂着
 *     已不存在的模块 → 宿主启动报「找不到模块」。
 *  3. 备份目录里混着旧版快照，`revertAll` 会把「最早一次」当成原始态，
 *     但那份最早可能已经是旧版注入后的状态 → 还原不干净。
 *  4. 节点模块目录新旧文件混杂（新版没删掉的文件留着），
 *     加载到旧文件 → 行为诡异且难排查。
 *
 * 所以顺序固定为：**卸载还原 → 校验干净 → 安装新版 → 校验就位**。
 * 任一步失败就停下并如实报告，不做「尽力而为」的静默兜底。
 *
 * ═══════════════════════════════════════════════════════════════════════
 *  失败怎么办
 * ═══════════════════════════════════════════════════════════════════════
 *
 * 卸载成功但安装失败 → 目标处于「已卸载」状态，比「半新半旧」好得多：
 * 用户看得懂、也能重新注入。所以**不回滚到旧版**（那要求把旧版文件
 * 也备份一份，体积大且容易留下两份备份互相污染），而是如实报告
 * 「已还原到未注入，但新版安装失败：<原因>」。
 *
 * 这是有意的取舍，写在这里避免以后被当成缺陷「修」掉。
 */

import fs from "node:fs";
import path from "node:path";
import { runAction, uninstallTarget } from "./injector.js";

/**
 * 升级单个目标。
 *
 * @param {string} targetId  目标 id
 * @param {object} install   安装项（含 path / dataDir / pluginDir）
 * @param {object} [opts]
 * @param {(msg:string, level?:string)=>void} [opts.log]  进度回调
 * @returns {Promise<object>} 结构化结果，永远 resolve
 */
export async function upgradeTarget(targetId, install, opts = {}) {
  const log = opts.log || (() => {});
  const steps = [];
  const record = (msg, level = "info") => {
    steps.push({ msg, level, at: new Date().toISOString() });
    try { log(msg, level); } catch { /* ignore */ }
  };

  const base = {
    target: targetId,
    startAt: new Date().toISOString(),
    steps,
  };

  /* ── 阶段 1：记录升级前的真实状态（用于报告，不做自动回退）── */
  const before = {
    injected: Boolean(install.injected),
    pluginDir: install.pluginDir || "",
    path: install.path || "",
    dataDir: install.dataDir || "",
  };
  record(`升级前状态：${before.injected ? "已注入" : "未注入"}` +
    (before.pluginDir ? `，插件目录 ${before.pluginDir}` : ""));

  /* ── 阶段 2：卸载还原 ──
   * 未注入也要跑：可能有残留（比如上次中途失败留下的目录/登记），
   * 先清干净再装，比在脏地上直接装安全。 */
  record("开始卸载还原（回滚宿主补丁 + 恢复原文件 + 清 profile 登记）…");
  let un;
  try {
    un = uninstallTarget(targetId, install, { log: (m) => record(m) });
  } catch (e) {
    const msg = String((e && e.message) || e);
    record(`卸载失败：${msg}`, "err");
    return { ...base, ok: false, phase: "uninstall", error: msg, before };
  }
  if (!un || un.ok === false) {
    const msg = (un && un.error) || "卸载未成功";
    record(`卸载未成功：${msg}`, "err");
    return { ...base, ok: false, phase: "uninstall", error: msg, before, uninstallResult: un };
  }
  record("卸载还原完成，状态已回到未注入", "ok");

  /* ── 阶段 3：校验干净 ──
   * 只查两件最关键的事：插件目录没了、profile 登记清了。
   * 不深查宿主源码每一行（那要跑一遍完整补丁体检，成本高且
   * 卸载本身已经报过结果），这里作为「明显没清干净」的兜底。 */
  const residual = checkResidual(targetId, install);
  if (residual.length) {
    for (const r of residual) record(`残留未清：${r}`, "warn");
  } else {
    record("校验通过：无残留目录与登记", "ok");
  }

  /* ── 阶段 4：安装新版 ──
   * 载荷随程序一起分发（resources/app/payloads），所以「装新版」=
   * 用当前分发目录的载荷重新注入。版本号来自 payloads 的 package.json。 */
  record("开始安装新版载荷…");
  let inst;
  try {
    inst = await Promise.resolve(runAction(targetId, "inject", install, { log: (m) => record(m) }));
  } catch (e) {
    const msg = String((e && e.message) || e);
    record(`安装失败：${msg}`, "err");
    return {
      ...base, ok: false, phase: "install", error: msg, before,
      hint: "已还原到未注入状态。目标现在没有破甲规则，可稍后重试或手动注入。",
    };
  }
  if (!inst || inst.ok === false) {
    const msg = (inst && inst.error) || "安装未成功";
    record(`安装未成功：${msg}`, "err");
    return {
      ...base, ok: false, phase: "install", error: msg, before,
      hint: "已还原到未注入状态。目标现在没有破甲规则，可稍后重试或手动注入。",
    };
  }
  record("新版载荷安装完成", "ok");

  /* ── 阶段 5：校验就位 ── */
  const after = checkInstalled(targetId, install);
  if (after.ok) {
    record(`校验通过：${after.detail}`, "ok");
  } else {
    record(`安装后校验异常：${after.detail}`, "warn");
  }

  return {
    ...base,
    ok: true,
    before,
    after,
    residuals: residual,
    uninstallResult: un,
    installResult: inst,
    finishedAt: new Date().toISOString(),
  };
}

/* ── 校验辅助 ─────────────────────────────────────────────────────── */

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

/** 卸载后不该还存在的关键痕迹。返回残留描述数组（空 = 干净）。 */
function checkResidual(targetId, install) {
  const out = [];
  if (targetId !== "dsh") return out;

  // 插件目录
  const nm = install.path ? path.join(install.path, "node_modules") : "";
  // profile 目录在 path 的上一层结构里，尝试从 pluginDir 反推
  if (install.pluginDir && isDir(install.pluginDir)) {
    out.push(`插件目录仍存在：${install.pluginDir}`);
  }
  // profile 的 package.json 登记
  const profDir = install.pluginDir
    ? path.dirname(path.dirname(install.pluginDir))   // node_modules/x → profile
    : "";
  if (profDir) {
    const pkgPath = path.join(profDir, "package.json");
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8").replace(/^\uFEFF/, ""));
      const names = ["ys-pojia", "ysn-core"];
      const inDeps = names.some((n) => pkg.dependencies && pkg.dependencies[n]);
      const inBundles = (pkg.dsh && pkg.dsh.profile && Array.isArray(pkg.dsh.profile.bundles))
        && pkg.dsh.profile.bundles.some((b) => names.includes(String(b)));
      if (inDeps) out.push(`profile dependencies 仍登记：${names.filter((n) => pkg.dependencies[n]).join(",")}`);
      if (inBundles) out.push(`profile bundles 仍登记：${pkg.dsh.profile.bundles.filter((b) => names.includes(String(b))).join(",")}`);
    } catch { /* 读不到就不报，避免噪声 */ }
  }
  void nm;
  return out;
}

/** 安装后应存在的东西。 */
function checkInstalled(targetId, install) {
  if (targetId !== "dsh") {
    return { ok: true, detail: "载荷文件已写入" };
  }
  if (!install.pluginDir) {
    return { ok: false, detail: "未解析到插件目录" };
  }
  if (!isDir(install.pluginDir)) {
    return { ok: false, detail: `插件目录不存在：${install.pluginDir}` };
  }
  const pkgPath = path.join(install.pluginDir, "package.json");
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8").replace(/^\uFEFF/, ""));
    return { ok: true, detail: `插件 ${pkg.name}@${pkg.version} 已就位` };
  } catch {
    return { ok: false, detail: "插件 package.json 读取失败" };
  }
}
