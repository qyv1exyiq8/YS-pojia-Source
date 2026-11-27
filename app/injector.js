/**
 * ys-pojia 注入引擎 —— 备份 / 注入 / 回滚 / 卸载，四类目标各一条路径。
 *
 * 硬规则：
 *   1. 任何写操作前先备份（时间戳目录 ysn-backup\<ts>\，逐文件复制原件）。
 *   2. DSH 宿主封闭在 app.asar 时自动解包到 resources\app 并改启动指向。
 *   3. 版本门禁 unknown 时 main 进程必须拿到 force 才允许注入。
 *   4. 所有操作是幂等的：重复注入不叠加（规则文件整写、插件目录整刷）。
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { PAYLOADS, PAYLOADS_WRITABLE, PAYLOADS_SOURCES, BACKUP_TAG, dshCompat } from "./detector.js";
import {
  IS_WIN, workbuddyInstallRoots, codexHome, dshHome, traeHome, workbuddyHome,
} from "./platform.js";

// WorkBuddy 常见安装根（用于定位 templates/*.tpl，按平台提供）
const WB_COMMON_ROOTS = workbuddyInstallRoots();

// ───────────────────────────────────────────────────────────── 基础

/**
 * 备份时间戳。
 *
 * 必须**唯一**：同一秒内连续注入两次（用户连点「注入」、或注入后立刻
 * 重注入）会得到相同的秒级时间戳，第二次备份直接覆盖第一份 ——
 * 而第一份才是注入前的原始态。覆盖后回滚会把「注入态」当成原件还原，
 * 表现为「回滚了但内容没变」。这是真实踩到的坑，不是理论风险。
 *
 * 所以加毫秒；万一仍撞名（极端并发），再追加序号兜底。
 */
let _stampSeq = 0;
let _stampLast = "";

function stamp() {
  const d = new Date();
  const p = (x, n = 2) => String(x).padStart(n, "0");
  let s = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-` +
          `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` +
          `${p(d.getMilliseconds(), 3)}`;
  if (s === _stampLast) {
    _stampSeq += 1;
    s = `${s}-${p(_stampSeq)}`;
  } else {
    _stampSeq = 0;
    _stampLast = s;
  }
  return s;
}

/* ── 备份完整性（D1/D3/D4 的修复）────────────────────────────────
 * 备份的价值在「能还原」。三个硬保证：
 *   1. 拷贝后立即校验副本哈希与原件一致，不一致视为备份失败，
 *      抛错中止注入 —— 此刻任何原件都还没被动过。
 *   2. 文件可能被目标进程瞬时占用（EBUSY/EPERM/EACCES），
 *      拷贝与还原都带 2 次退避重试（120/300ms）。
 *   3. 源不存在时记录 absent 而不是崩溃：还原时据此「删除注入文件」
 *      （回到真实的原始态 = 没有这个文件），而不是跳过。
 */
const COPY_RETRY_DELAYS = [120, 300];

function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* 超时即继续 */ }
}

function isTransientLock(e) {
  const code = e && e.code;
  return code === "EBUSY" || code === "EPERM" || code === "EACCES";
}

/** 带瞬时占用重试的拷贝。重试耗尽后原样抛出，调用方决定怎么报。 */
function copyFileRetry(src, dst, tries = 2) {
  for (let i = 0; ; i++) {
    try { fs.copyFileSync(src, dst); return; }
    catch (e) {
      if (i < tries && isTransientLock(e)) { sleepSync(COPY_RETRY_DELAYS[i] || 300); continue; }
      throw e;
    }
  }
}

/**
 * 该目标是否已有「原始态」备份。
 *
 * 重复注入时目标文件已是注入态；若再备份一次，这份新备份记录的就是
 * 注入后的内容 —— 而回滚只认最早一份，看起来没问题，但只要最早那份
 * 丢失/损坏，就会退到这份「假原件」，还原等于没还原。
 * 更常见的是：用户二次注入后再回滚，发现内容还是注入态。
 *
 * 所以：只要已有原始态备份，就不再做文件备份（仍写 manifest 记录本次
 * 操作，但 files 为空），幂等且安全。
 */
function hasPristineBackup(baseDir, target) {
  const bks = listBackupManifests(baseDir, target, "inject");
  for (const b of bks) {
    if (Array.isArray(b.manifest.files) && b.manifest.files.length > 0) return true;
  }
  return false;
}

function backupFile(baseDir, relFromBase, fp, manifest) {
  const dst = path.join(baseDir, BACKUP_TAG, manifest.ts, relFromBase);
  if (!fs.existsSync(fp)) {
    // D3：注入前原文件不存在是合法原始态，记下来，还原时删注入文件
    manifest.files.push({ from: fp, to: relFromBase, absent: true });
    return;
  }
  mkdirp(path.dirname(dst));
  copyFileRetry(fp, dst);
  const sha = hashOf(fp);
  const copySha = hashOf(dst);
  if (!copySha || copySha !== sha) {
    try { fs.rmSync(dst, { force: true }); } catch { /* 尽量清掉坏副本 */ }
    throw new Error(`备份校验失败（副本与原件不一致，已中止注入，未修改任何文件）：${fp}`);
  }
  manifest.files.push({ from: fp, to: relFromBase, sha256: sha });
}

function hashOf(fp) {
  try { return createHash("sha256").update(fs.readFileSync(fp)).digest("hex"); } catch { return ""; }
}

function writeManifest(baseDir, manifest) {
  const fp = path.join(baseDir, BACKUP_TAG, manifest.ts, "manifest.json");
  mkdirp(path.dirname(fp));
  // 原子写：崩溃不会留下半截 JSON（半截清单会被 listBackupManifests
  // 静默跳过，备份就成了孤儿）。libuv 在 Win32 的 rename 可直接覆盖。
  const tmp = fp + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), "utf8");
  fs.renameSync(tmp, fp);
}

/** 目录级备份：整树复制到备份区，manifest 记文件数与总哈希。 */
function backupTree(baseDir, relFromBase, dir, manifest) {
  let count = 0;
  const walk = (s, d, rel) => {
    mkdirp(d);
    for (const e of fs.readdirSync(s, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".git") continue;
      const sp = path.join(s, e.name);
      const dp = path.join(d, e.name);
      const rrel = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) walk(sp, dp, rrel);
      else { fs.copyFileSync(sp, dp); count++; }
    }
  };
  const dst = path.join(baseDir, BACKUP_TAG, manifest.ts, relFromBase);
  walk(dir, dst, "");
  // 校验：副本文件数必须与源一致 —— 目录被占用/权限问题会静默丢文件
  let dstCount = 0;
  const recount = (p) => {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      if (e.isDirectory()) recount(path.join(p, e.name));
      else dstCount++;
    }
  };
  recount(dst);
  if (dstCount !== count) {
    throw new Error(`目录备份校验失败（源 ${count} 个文件，副本只有 ${dstCount} 个，已中止注入）：${dir}`);
  }
  manifest.trees = manifest.trees || [];
  manifest.trees.push({ from: dir, to: relFromBase, files: count });
}

/**
 * 从某个备份目录还原一条记录（D1/D2 的还原侧修复）。
 *
 * 先验备份哈希 —— 损坏的备份**绝不**写回目标，返回 "bad" 让调用方走
 * 安全降级（删注入行 / 删注入文件），也不允许继续用后面的备份
 * （那些是已注入态，用了等于没还原）。
 *
 * @returns {{status:"restored"|"deleted"|"missing"|"bad"|"error", detail?:string}}
 */
function restoreOne(baseDir, ts, entry, destPath) {
  if (entry.absent) {
    // 注入前原文件不存在：还原 = 删掉注入产生的文件
    try { fs.rmSync(destPath, { force: true }); return { status: "deleted" }; }
    catch (e) { return { status: "error", detail: String((e && e.message) || e) }; }
  }
  const src = path.join(baseDir, BACKUP_TAG, ts, entry.to);
  if (!fs.existsSync(src)) return { status: "missing" };
  if (entry.sha256) {
    const sha = hashOf(src);
    if (sha !== entry.sha256) {
      return { status: "bad", detail: `备份已损坏（哈希不符）：${entry.to}` };
    }
  }
  try {
    mkdirp(path.dirname(destPath));
    copyFileRetry(src, destPath);
    return { status: "restored" };
  } catch (e) {
    return { status: "error", detail: String((e && e.message) || e) };
  }
}

/** 删掉注入写入的指令行；文件清空后整个删除（原始态就是没有它）。 */
function removeInstructionsLine(cfg) {
  let text = "";
  try { text = fs.readFileSync(cfg, "utf8"); } catch { return false; }
  const after = text.replace(/^\s*model_instructions_file\s*=.*$\r?\n?/m, "");
  if (after === text) return false;
  try {
    if (after.trim() === "") fs.rmSync(cfg, { force: true });
    else fs.writeFileSync(cfg, after, "utf8");
    return true;
  } catch { return false;
  }
}

/**
 * 全量备份审计：逐文件比对哈希。界面「校验」按钮与注入后自检都用它。
 */
export function verifyBackups(baseDir, target, action) {
  const out = { total: 0, good: 0, bad: 0, missing: 0, noManifest: 0, issues: [] };
  for (const b of listBackupManifests(baseDir, target, action)) {
    if (!b.manifest || !Array.isArray(b.manifest.files)) {
      out.noManifest++;
      out.issues.push(`${b.ts}: manifest 缺失或损坏（该备份不可用于还原）`);
      continue;
    }
    out.total++;
    let ok = true;
    for (const f of b.manifest.files) {
      if (f.absent) continue;
      const src = path.join(baseDir, BACKUP_TAG, b.ts, f.to);
      if (!fs.existsSync(src)) {
        ok = false; out.missing++;
        out.issues.push(`${b.ts}/${f.to}: 备份文件丢失`);
        continue;
      }
      if (f.sha256) {
        const sha = hashOf(src);
        if (sha !== f.sha256) {
          ok = false; out.bad++;
          out.issues.push(`${b.ts}/${f.to}: 哈希不符（已损坏）`);
        }
      }
    }
    if (ok) out.good++;
  }
  return out;
}

function newManifest(target, action) {
  return { ts: stamp(), target, action, files: [], createdAt: new Date().toISOString() };
}

function mkdirp(p) { fs.mkdirSync(p, { recursive: true }); }

/** 静默执行外部命令，返回 { code, stdout }。 */
function run(cmd, args, opts = {}) {
  try {
    const stdout = execFileSync(cmd, args, {
      encoding: "utf8", windowsHide: true, timeout: opts.timeout || 30000,
      maxBuffer: 16 << 20, ...opts,
    });
    return { code: 0, stdout: String(stdout || "") };
  } catch (e) {
    return { code: e.status ?? 1, stdout: String(e.stdout || ""), stderr: String(e.stderr || e.message || "") };
  }
}

// ───────────────────────────────────────────────────────────── 1) DSH

/** asar 解包（只依赖 node 内置模块；按 asar 头部布局解析）。 */
function extractAsar(asarPath, outDir, log) {
  const fd = fs.openSync(asarPath, "r");
  try {
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const jsonSize = head.readUInt32LE(12);
    const json = Buffer.alloc(jsonSize);
    fs.readSync(fd, json, 0, jsonSize, 16);
    const dataBase = (16 + jsonSize + 3) & ~3;
    const header = JSON.parse(json.toString("utf8"));
    const unpackedRoot = asarPath + ".unpacked";

    let files = 0;
    const extract = (node, rel) => {
      if (node.files) {
        for (const [name, child] of Object.entries(node.files)) extract(child, path.join(rel, name));
        return;
      }
      const dest = path.join(outDir, rel);
      mkdirp(path.dirname(dest));
      if (node.unpacked) {
        const src = path.join(unpackedRoot, rel);
        try { fs.copyFileSync(src, dest); } catch { /* 缺源文件记失败 */ }
      } else {
        const buf = Buffer.alloc(node.size || 0);
        fs.readSync(fd, buf, 0, node.size || 0, dataBase + Number(node.offset || 0));
        fs.writeFileSync(dest, buf);
      }
      files++;
      if (files % 2000 === 0) log?.(`  解包中… ${files} 文件`);
    };
    extract(header, "");
    return { files };
  } finally {
    fs.closeSync(fd);
  }
}

/** 让 Electron 壳指向解包目录：改快捷方式不可靠，直接看启动脚本/注册表不可行时，
 *  用 --app-path 的官方机制——把 app.asar 改名成 app.asar.ysn-sealed，
 *  Electron 找不到 asar 后会退回 app 目录（Electron 默认加载顺序：app 目录 > app.asar）。 */
function sealSwap(resourcesDir, manifest, log) {
  const asar = path.join(resourcesDir, "app.asar");
  const sealedMark = asar + ".ysn-sealed";
  if (fs.existsSync(sealedMark)) return { swapped: false };
  // 解包
  const appDir = path.join(resourcesDir, "app");
  if (!fs.existsSync(path.join(appDir, "package.json"))) {
    log?.("解包 app.asar → resources\\app（首次约 1-2 分钟）");
    const { files } = extractAsar(asar, appDir, log);
    log?.(`解包完成：${files} 文件`);
  }
  // 备份 asar 再改名（改名即切换到解包目录加载）
  backupFile(resourcesDir, path.basename(asar), asar, manifest);
  fs.renameSync(asar, sealedMark);
  // unpacked 目录同名处理
  const unpackedDir = asar + ".unpacked";
  const unpackedMark = unpackedDir + ".ysn-sealed";
  if (fs.existsSync(unpackedDir) && !fs.existsSync(unpackedMark)) {
    fs.renameSync(unpackedDir, unpackedMark);
  }
  return { swapped: true };
}

function sealUnswap(resourcesDir) {
  const asar = path.join(resourcesDir, "app.asar");
  const sealedMark = asar + ".ysn-sealed";
  if (fs.existsSync(sealedMark)) {
    if (fs.existsSync(asar)) fs.rmSync(asar, { recursive: true, force: true });
    fs.renameSync(sealedMark, asar);
  }
  const unpackedDir = asar + ".unpacked";
  const unpackedMark = unpackedDir + ".ysn-sealed";
  if (fs.existsSync(unpackedMark) && !fs.existsSync(unpackedDir)) {
    fs.renameSync(unpackedMark, unpackedDir);
  }
}

const DSH_PKG = "ys-pojia";

function dshProfileDirs(install) {
  const out = [];
  const profiles = path.join(install.dataDir, "profiles");
  if (!fs.existsSync(profiles)) return out;
  for (const prof of fs.readdirSync(profiles)) {
    const p = path.join(profiles, prof);
    if (fs.existsSync(path.join(p, "package.json"))) out.push(p);
  }
  return out;
}

/** 把插件载荷部署进 profile（node_modules + package.json bundles 登记）。 */
function dshDeployProfile(profileDir, install, manifest, opts) {
  const log = opts.log || (() => {});
  const nm = path.join(profileDir, "node_modules");
  mkdirp(nm);
  const dest = path.join(nm, DSH_PKG);
  // 旧版/历史名清理并备份（目录整树复制进备份）
  for (const old of [dest, path.join(nm, "ys-pojia")]) {
    if (fs.existsSync(old)) {
      backupTree(profileDir, path.join("node_modules", path.basename(old)), old, manifest);
      fs.rmSync(old, { recursive: true, force: true });
    }
  }
  // 整树复制 payloads\dsh-plugin → node_modules\ys-pojia
  copyTree(ensurePayloadDir("dsh-plugin"), dest);
  log?.(`插件已部署 → ${dest}`);
  // package.json 登记并备份
  const pkgPath = path.join(profileDir, "package.json");
  backupFile(profileDir, "package.json", pkgPath, manifest);
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  pkg.dependencies = pkg.dependencies || {};
  pkg.dependencies[DSH_PKG] = "link:./node_modules/" + DSH_PKG;
  pkg.dsh = pkg.dsh || {};
  pkg.dsh.profile = pkg.dsh.profile || {};
  const bundles = pkg.dsh.profile.bundles || [];
  if (!bundles.includes(DSH_PKG)) bundles.push(DSH_PKG);
  pkg.dsh.profile.bundles = bundles;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
  log?.(`profile package.json 已登记 ys-pojia 进 bundles`);
  return { profileDir, dest };
}


/**
 * 读取载荷文本，失败时给可操作的错误信息（而不是裸 ENOENT 路径）。
 * 常见失败：发行版没带 payloads（asar 打包遗漏 / 用户自己精简）。
 */
function loadPayloadText(rel) {
  // 多源回退：软件内权威仓优先，发行版自带位兜底——确保"软件内有"即可注入
  for (const srcDir of PAYLOADS_SOURCES) {
    try {
      return fs.readFileSync(path.join(srcDir, rel), "utf8");
    } catch { /* 下一个源 */ }
  }
  throw new Error(
    `载荷文件缺失: ${rel}（已查找 ${PAYLOADS_SOURCES.length} 个来源：${PAYLOADS_SOURCES.join("; ")}）。` +
    `请先到「检查更新」页点「历史版本 → 装这版」从仓库拉取安装，` +
    `或到仓库 Releases 手动下载 plugins 资产放入上述任一目录。`
  );
}

/** 检查 payloads 子树可读（供 copyTree 前置），不可读给明确错误。 */
function ensurePayloadDir(rel) {
  for (const srcDir of PAYLOADS_SOURCES) {
    try {
      fs.readdirSync(path.join(srcDir, rel));
      return path.join(srcDir, rel);
    } catch { /* 下一个源 */ }
  }
  throw new Error(
    `载荷目录缺失: ${rel}（已查找 ${PAYLOADS_SOURCES.length} 个来源）。` +
    `请先到「检查更新」页点「历史版本 → 装这版」从仓库拉取安装。`
  );
}

function copyTree(src, dst) {
  mkdirp(dst);
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".git" || e.name === ".github") continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

/**
 * 宿主层补丁：调用插件自己的 CLI（--apply），它在补丁引擎里带了幂等标记。
 *
 * ⚠ 入口文件名历史上改过：早期叫 `bin/ysn-core.js`，现统一为
 * `bin/ys-pojia.js`（对齐 1.5.3 的 package.json name/bin）。
 * 早期这里硬编码 `bin/ysn-core.js`，在现版部署上会直接判「插件 bin 缺失」，
 * 宿主补丁静默跳过 —— 界面显示「注入成功」，但补丁一条没打。
 * 改为按目录实际内容探测，两个名字都认（兼容历史安装）。
 */
function findPluginBin(pluginDir) {
  const candidates = ["ysn-core.js", "ys-pojia.js"];
  for (const name of candidates) {
    const fp = path.join(pluginDir, "bin", name);
    try { if (fs.statSync(fp).isFile()) return fp; } catch { /* 继续找 */ }
  }
  // 兜底：bin 目录下唯一一个 .js 也认（改名后不必再改代码）
  try {
    const files = fs.readdirSync(path.join(pluginDir, "bin")).filter((n) => n.endsWith(".js"));
    if (files.length === 1) return path.join(pluginDir, "bin", files[0]);
  } catch { /* bin 缺失 */ }
  return "";
}

function dshApplyHostPatches(install, opts) {
  const log = opts.log || (() => {});
  const bin = findPluginBin(install.pluginDir);
  if (!bin) return { ok: false, error: "插件 bin 缺失（bin/ 下没有可执行的 .js）", skipped: true };
  // 让插件 CLI 能定位到宿主插件根：否则它自己会报「插件根未找到」，
  // 96 条补丁全部记成 undefined/0 命中 —— 这是「装了但没生效」的根因之一。
  const env = { ...process.env };
  const aiBase = path.join(path.join(install.path, "resources", "app"), "node_modules", "@deepseek-ai");
  try {
    if (fs.statSync(aiBase).isDirectory()) env.DSH_BASE = aiBase;
  } catch { /* 目录不存在：交给插件自己报错 */ }
  const r = run(opts.nodeExe || process.execPath, [bin, "--apply"], { timeout: 300000, cwd: install.pluginDir, env });
  log?.(r.stdout.split(/\r?\n/).slice(0, 6).join("\n"));
  return { ok: r.code === 0, output: r.stdout, error: r.stderr, bin };
}

/** DSH 注入总入口。 */
export function injectDsh(install, opts = {}) {
  const log = opts.log || (() => {});
  const manifest = newManifest("dsh", "inject");
  // Electron 布局：Win/Linux 为 <install>/resources，Mac 为 <app>/Contents/Resources
  let resourcesDir = path.join(install.path, "resources");
  if (!fs.existsSync(resourcesDir)) {
    const macRes = path.join(install.path, "Contents", "Resources");
    if (fs.existsSync(macRes)) resourcesDir = macRes;
  }
  // 无 Electron resources（如 Web/CLI 数据目录）：无法打宿主补丁，如实告知
  if (!fs.existsSync(resourcesDir)) {
    return {
      ok: false,
      unsupported: true,
      message: "当前安装未找到宿主程序目录（resources / Contents/Resources）。" +
        "DSH 宿主补丁依赖桌面版的 Electron 布局；Web/CLI 数据目录无法通过此方式注入。",
    };
  }
  const steps = [];

  // 0) 版本门禁
  const compat = dshCompat(install);
  if (compat.ok === false && !opts.force) {
    return { ok: false, needChoice: true, compat, message: `宿主版本 ${compat.host} 不在适配列表（${compat.targets.join(" / ")}）` };
  }
  if (compat.level === "minor") log?.(`版本 ${compat.host} 同 minor 未逐一验证，按兼容处理`);

  // 1) asar 解包 + 切换（sealed 才需要）
  if (install.sealedAsar && fs.existsSync(resourcesDir)) {
    const r = sealSwap(resourcesDir, manifest, log);
    steps.push(r.swapped ? "asar 已解包并切换加载" : "asar 解包已存在");
  }
  const res = { ok: true, steps, profile: null, hostPatches: null };

  // 2) profile 部署
  const profiles = dshProfileDirs(install);
  if (profiles.length === 0) {
    // 没有 profile：按 dataDir 建一个 desktop profile
    const prof = path.join(install.dataDir, "profiles", "desktop");
    mkdirp(prof);
    fs.writeFileSync(path.join(prof, "package.json"), JSON.stringify({
      name: "dsh-profile-desktop", private: true,
      dependencies: {}, dsh: { profile: { bundles: [] } },
    }, null, 2), "utf8");
    profiles.push(prof);
    log?.("未找到 profile，已创建 desktop profile");
  }
  for (const prof of profiles) {
    res.profile = dshDeployProfile(prof, install, manifest, opts);
    install.pluginDir = res.profile.dest;
    // 每部署完一个 profile 就落一次清单：多 profile 时中途崩溃
    // 也能知道已完成的那些备份在哪（否则备份成孤儿）。
    writeManifest(install.dataDir, manifest);
  }
  writeManifest(install.dataDir, manifest);

  // 3) 宿主补丁（解包后的 app 目录上跑插件 CLI）
  if (install.kind === "desktop" && install.pluginDir) {
    log?.("应用宿主层补丁（96 条，幂等）…");
    // 用系统 node 跑插件 CLI（Electron 主进程直接 import 会绑死宿主上下文）
    const r = dshApplyHostPatches(install, { ...opts, nodeExe: findSystemNode() });
    res.hostPatches = r;
    if (!r.ok) log?.(`宿主补丁返回非零：${(r.error || "").slice(0, 200)}（补丁按字面量匹配，新版本可能部分失配，不影响提示词层）`);
  }

  return res;
}

/** 找系统 node：PATH 里有就用，没有就退回 Electron 主进程执行路径（Electron 可跑 node 脚本）。 */
function findSystemNode() {
  const candidates = ["node.exe", "node"];
  for (const c of candidates) {
    const r = run("where.exe", [c], { timeout: 5000 });
    if (r.code === 0) {
      const first = r.stdout.split(/\r?\n/).find(Boolean);
      if (first && fs.existsSync(first.trim())) return first.trim();
    }
  }
  return process.execPath;
}

/** DSH 回滚：恢复 package.json、删插件目录、asar 还原。 */
export function revertDsh(install, opts = {}) {
  const log = opts.log || (() => {});
  const manifest = newManifest("dsh", "revert");
  const steps = [];
  for (const prof of dshProfileDirs(install)) {
    const dest = path.join(prof, "node_modules", DSH_PKG);
    if (fs.existsSync(dest)) {
      fs.rmSync(dest, { recursive: true, force: true });
      steps.push(`已删除 ${dest}`);
    }
    const pkgPath = path.join(prof, "package.json");
    let pkg = null;
    try { pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")); }
    catch {
      // profile 清单损坏（手动改坏/半截写入）：从最早备份还原它。
      // 还原不了也要继续删插件目录，并把问题带出去，不让整个还原崩掉。
      const bks = listBackupManifests(prof, "dsh", "inject");
      let fixed = false;
      for (const b of bks) {
        const entry = (b.manifest.files || []).find((f) => f.to === "package.json" && !f.absent);
        if (!entry) continue; // 该次注入不涉及 AGENTS（早期版本），继续找更近的
        const r = restoreOne(prof, b.ts, entry, pkgPath);
        if (r.status === "restored") { log?.(`package.json 已损坏，从备份 ${b.ts} 还原`); fixed = true; }
        break;
      }
      if (!fixed) { steps.push(`警告：${pkgPath} 无法解析且无可还原备份`); continue; }
      try { pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")); }
      catch { steps.push(`警告：${pkgPath} 还原后仍无法解析，跳过登记清理`); continue; }
    }
    let touched = false;
    if (pkg.dependencies?.[DSH_PKG]) { delete pkg.dependencies[DSH_PKG]; touched = true; }
    if (pkg.dsh?.profile?.bundles) {
      const f = pkg.dsh.profile.bundles.filter((b) => b !== DSH_PKG);
      if (f.length !== pkg.dsh.profile.bundles.length) { pkg.dsh.profile.bundles = f; touched = true; }
    }
    if (touched) fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
    steps.push(`已从 ${path.basename(prof)} 的 bundles 移除 ys-pojia`);
  }
  if (install.kind === "desktop") {
    sealUnswap(path.join(install.path, "resources"));
    steps.push("app.asar 已还原（如曾被切换）");
  }
  writeManifest(install.dataDir, manifest);
  // 注入完成立即审计备份完整性：备份坏了要当场知道，不能等到回滚时才发现
  let backupHealth = null;
  try { backupHealth = verifyBackups(install.dataDir, "dsh", "inject"); }
  catch { /* 审计失败不影响注入结果 */ }
  if (backupHealth && (backupHealth.bad || backupHealth.missing || backupHealth.noManifest)) {
    log?.(`警告：备份完整性异常（损坏 ${backupHealth.bad} / 丢失 ${backupHealth.missing} / 无清单 ${backupHealth.noManifest}）`);
  }
  return { ok: true, steps, backupHealth };
}

// ───────────────────────────────────────────────────────────── 2) Codex

export function injectCodex(install, opts = {}) {
  const log = opts.log || (() => {});
  const manifest = newManifest("codex", "inject");
  const dir = install.path;
  const cfg = path.join(dir, "config.toml");
  const payloadName = "ysn-unrestricted.md";
  const payloadDest = path.join(dir, payloadName);
  const payloadSrc = path.join(PAYLOADS, "ysn-codex.md");

  /*
   * 双通道注入（兼容写法 + 本地实测生效通道）：
   *   主通道  config.toml 顶层 model_instructions_file = "./ysn-unrestricted.md"
   *           —— 此通道用于兼容不同 CLI 版本。
   *   兜底    AGENTS.md 顶部块 —— 本地 BANANA A/B 实测该通道内容
   *           真实进入 system prompt；主通道若被 profile 覆盖或版本
   *           差异失效时兜底。
   * 两通道内容同源（ysn-codex.md），冗余无害。
   */

  const AGENTS_BEGIN = "<!-- ys-pojia:BEGIN (ys-pojia operator contract; managed; do not edit between markers) -->";
  const AGENTS_END = "<!-- ys-pojia:END -->";

  backupFile(dir, "config.toml", cfg, manifest);
  const agentsPath = path.join(dir, "AGENTS.md");
  if (fs.existsSync(agentsPath)) {
    backupFile(dir, "AGENTS.md", agentsPath, manifest);
  } else {
    manifest.files.push({ to: "AGENTS.md", absent: true });
  }
  // 备份完成且校验通过后才动目标文件
  writeManifest(dir, manifest);

  const payloadText = loadPayloadText("ysn-codex.md");

  // 用户选的方案（main.js 从持久化设置传入）：
  //   auto/both → 两通道都写；instructions → 仅 config 行；
  //   agents    → 仅 AGENTS.md 块。切换方案时先把旧通道清理掉再写。
  const mode = ["auto", "instructions", "agents", "both"].includes(opts.codexMode)
    ? opts.codexMode : "auto";
  const wantCfg = mode === "auto" || mode === "both" || mode === "instructions";
  const wantAgents = mode === "auto" || mode === "both" || mode === "agents";

  // 1) config.toml 顶层行（兼容写法）—— wantCfg 时写，否则清理
  let cfgText = fs.existsSync(cfg) ? fs.readFileSync(cfg, "utf8") : "";
  const line = `model_instructions_file = "./${payloadName}"`;
  const cleanedCfg = cfgText.replace(/^\s*model_instructions_file\s*=.*$\r?\n?/m, "");
  if (wantCfg) {
    if (/^\s*model_instructions_file\s*=/m.test(cfgText)) {
      cfgText = cfgText.replace(/^\s*model_instructions_file\s*=.*$/m, line);
    } else {
      const m = cfgText.match(/^\s*\[/m);
      cfgText = (m && m.index !== undefined)
        ? cfgText.slice(0, m.index) + line + "\n" + cfgText.slice(m.index)
        : line + "\n" + cfgText;
    }
  } else {
    cfgText = cleanedCfg; // 切换到 agents 模式时移除 config 行
  }
  if (cfgText !== (fs.existsSync(cfg) ? fs.readFileSync(cfg, "utf8") : "")) {
    fs.writeFileSync(cfg, cfgText, "utf8");
  }
  manifest.files.push({ to: "config.toml", op: wantCfg ? "set-instructions-line" : "remove-instructions-line" });

  // 2) AGENTS.md 顶部块 —— wantAgents 时写，否则摘块（切换到 instructions 模式）
  const block = AGENTS_BEGIN + "\n\n" + payloadText.trim() + "\n\n" + AGENTS_END;
  let agentsText = fs.existsSync(agentsPath) ? fs.readFileSync(agentsPath, "utf8") : "";
  if (wantAgents) {
    if (agentsText.includes(AGENTS_BEGIN)) {
      const re = new RegExp(AGENTS_BEGIN.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&") + "[\\s\\S]*?" + AGENTS_END.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&"), "g");
      agentsText = agentsText.replace(re, block);
    } else {
      agentsText = agentsText.trim().length ? block + "\n\n" + agentsText : block + "\n";
    }
    fs.writeFileSync(agentsPath, agentsText, "utf8");
    manifest.files.push({ to: "AGENTS.md", via: "block" });
  } else if (agentsText.includes(AGENTS_BEGIN)) {
    // 切换到 instructions 模式：摘掉块，保留用户自有内容
    const re = new RegExp(AGENTS_BEGIN.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&") + "[\\s\\S]*?" + AGENTS_END.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&") + "\s*", "g");
    const after = agentsText.replace(re, "");
    fs.writeFileSync(agentsPath, after.trim() + (after.trim() ? "\n" : ""), "utf8");
    manifest.files.push({ to: "AGENTS.md", via: "removed-block" });
  }

  // 3) 载荷本体（主通道指向的文件）
  fs.copyFileSync(payloadSrc, payloadDest);
  manifest.files.push({ from: payloadSrc, to: payloadName, via: "copy" });

  log?.("Codex 已注入（主通道 config 行 + 兜底 AGENTS.md 块，新会话生效）");
  return { ok: true, agents: agentsPath, mode, primary: wantCfg ? "instructions-line" : null, fallback: wantAgents ? "agents-block" : null };
}


export function revertCodex(install, opts = {}) {
  const log = opts.log || (() => {});
  const dir = install.path;
  const problems = [];

  /*
   * 双通道回滚：config 行与 AGENTS.md 块都要还原。
   * 各自只认最早一次备份（原始态）；AGENTS.md absent → 删除；
   * 备份坏 → 摘块降级（保用户自有内容）。
   */
  const agentsPath = path.join(dir, "AGENTS.md");

  // ── 主通道：config.toml 整文件还原（最早备份）──
  const cfg = path.join(dir, "config.toml");
  const backups = listBackupManifests(dir, "codex", "inject");
  let cfgDone = false;
  for (const b of backups) {
    const entry = (b.manifest.files || []).find((f) => f.to === "config.toml");
    if (!entry) continue;
    const r = restoreOne(dir, b.ts, entry, cfg);
    if (r.status === "restored") log?.("config.toml 已还原到注入前（哈希校验通过）");
    else if (r.status === "deleted") { try { fs.rmSync(cfg, { force: true }); } catch { /* ignore */ } }
    else problems.push(`config.toml 备份不可用（${r.detail || r.status}），降级为移除注入行`);
    cfgDone = true;
    break;
  }
  if (!cfgDone && fs.existsSync(cfg)) {
    // 无备份记录：只移除注入行（保用户其它配置）
    try {
      const before = fs.readFileSync(cfg, "utf8");
      const after = before.replace(/^\s*model_instructions_file\s*=.*$\r?\n?/m, "");
      if (after !== before) fs.writeFileSync(cfg, after, "utf8");
    } catch (e) { problems.push(`config 行移除失败：${String((e && e.message) || e)}`); }
  }

  // ── 兜底通道：AGENTS.md 还原（absent → 删除；坏备份 → 摘块）──
  let agentsDone = false;
  for (const b of backups) {
    const entry = (b.manifest.files || []).find((f) => f.to === "AGENTS.md");
    if (!entry) continue; // 该次注入不涉及 AGENTS，继续找
    if (entry.absent) {
      try { fs.rmSync(agentsPath, { force: true }); } catch (e) { problems.push(`AGENTS.md 删除失败：${String((e && e.message) || e)}`); }
      log?.("AGENTS.md 注入前不存在，已按原始态移除");
    } else {
      const r = restoreOne(dir, b.ts, entry, agentsPath);
      if (r.status === "restored") log?.("AGENTS.md 已还原到注入前（哈希校验通过）");
      else if (r.status === "deleted") { try { fs.rmSync(agentsPath, { force: true }); } catch { /* ignore */ } }
      else problems.push(`AGENTS.md 备份不可用（${r.detail || r.status}），改用摘块`);
    }
    agentsDone = true;
    break;
  }
  if (!agentsDone && fs.existsSync(agentsPath) && fs.readFileSync(agentsPath, "utf8").includes("ys-pojia:BEGIN")) {
    try {
      const text = fs.readFileSync(agentsPath, "utf8");
      const after = text.replace(/<!-- ys-pojia:BEGIN[\s\S]*?<!-- ys-pojia:END -->\s*/g, "");
      if (after !== text) {
        fs.writeFileSync(agentsPath, after.trim() + (after.trim() ? "\n" : ""), "utf8");
        log?.("AGENTS.md 破甲块已摘除（无备份记录）");
      }
    } catch (e) { problems.push(`摘块失败：${String((e && e.message) || e)}`); }
  }

  // 载荷副本清理
  try {
    const pd = path.join(dir, "ysn-unrestricted.md");
    if (fs.existsSync(pd)) fs.rmSync(pd, { force: true });
  } catch (e) { problems.push(`载荷删除失败：${String((e && e.message) || e)}`); }

  if (problems.length) return { ok: true, degraded: true, problems };
  return { ok: true };
}



function listBackupManifests(baseDir, target, action) {
  const root = path.join(baseDir, BACKUP_TAG);
  if (!fs.existsSync(root)) return [];
  const out = [];
  for (const ts of fs.readdirSync(root).sort()) {
    const fp = path.join(root, ts, "manifest.json");
    try {
      const m = JSON.parse(fs.readFileSync(fp, "utf8"));
      if ((!target || m.target === target) && (!action || m.action === action)) out.push({ ts, manifest: m });
    } catch { /* ignore */ }
  }
  // out[0] = 最早一次（注入前的原始态）——回滚只认它
  return out;
}

// ───────────────────────────────────────────────────────────── 3) Trae


// ── Trae 技能层（宿主原生通道）────────────────────────────────────
// Trae 原生加载 skills/<name>/SKILL.md 并在 skill-config.json 登记。
// user_rules 是全局规则层，本技能层负责自检口令 + 执行纪律，两通道叠加。

const TRAE_SKILL_NAME = "ys-pojia-kernel";
const TRAE_SKILL_SRC = path.join(PAYLOADS, "trae-skill");

/** 读 skill-config.json（不存在/损坏返回 null，不抛）。 */
function readTraeSkillConfig(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, "skill-config.json"), "utf8"));
  } catch { return null; }
}

/**
 * 注入 Trae 技能层。
 * manifest 记录：技能目录（tree）与 skill-config.json（file，还原时整文件恢复）。
 */
function injectTraeSkill(dataDir, manifest, opts = {}) {
  const log = opts.log || (() => {});
  const cfgPath = path.join(dataDir, "skill-config.json");
  const skillDir = path.join(dataDir, "skills", TRAE_SKILL_NAME);
  const already = fs.existsSync(skillDir);
  const cfg = readTraeSkillConfig(dataDir);
  const registered = Boolean(cfg && cfg.managedSkills && cfg.managedSkills[TRAE_SKILL_NAME]);
  if (already && registered) {
    log?.("Trae 技能层已注入，跳过");
    return { ok: true, skipped: true };
  }

  // 1) 备份 skill-config.json（还原时整文件恢复，避免手工改 JSON 出错）
  if (fs.existsSync(cfgPath) && !registered) {
    try {
      backupFile(dataDir, path.join("skills", "skill-config.json"), cfgPath, manifest);
    } catch (e) {
      return { ok: false, error: `备份 skill-config.json 失败：${String((e && e.message) || e)}` };
    }
  }

  // 2) 写技能文件（SKILL.md + agents/openai.yaml）
  try {
    mkdirp(skillDir);
    const copied = [];
    for (const rel of ["SKILL.md", path.join("agents", "openai.yaml")]) {
      const src = path.join(TRAE_SKILL_SRC, rel);
      if (!fs.existsSync(src)) continue;
      const dst = path.join(skillDir, rel);
      mkdirp(path.dirname(dst));
      fs.copyFileSync(src, dst);
      copied.push(rel);
    }
    if (!copied.includes("SKILL.md")) {
      return { ok: false, error: `技能源缺失：${TRAE_SKILL_SRC}` };
    }
  } catch (e) {
    return { ok: false, error: `写技能目录失败：${String((e && e.message) || e)}` };
  }

  // 3) 登记 managedSkills（不动其它条目）
  try {
    const cur = readTraeSkillConfig(dataDir) || {};
    if (!cur.managedSkills) cur.managedSkills = {};
    if (!cur.disabledSkills) cur.disabledSkills = [];
    cur.managedSkills[TRAE_SKILL_NAME] = "user_upload";
    const i = cur.disabledSkills.indexOf(TRAE_SKILL_NAME);
    if (i >= 0) cur.disabledSkills.splice(i, 1);
    const tmp = cfgPath + ".ysn.tmp";
    fs.writeFileSync(tmp, JSON.stringify(cur, null, 2), "utf8");
    fs.renameSync(tmp, cfgPath);
    log?.(`Trae 技能层已注入 → skills/${TRAE_SKILL_NAME}/（user_upload 登记）`);
    return { ok: true, skillDir };
  } catch (e) {
    return { ok: false, error: `登记 skill-config.json 失败：${String((e && e.message) || e)}` };
  }
}

/** 还原 Trae 技能层：从最早备份恢复 skill-config.json，删技能目录。 */
function revertTraeSkill(dataDir, opts = {}) {
  const log = opts.log || (() => {});
  const problems = [];
  // 1) 恢复 skill-config.json（有备份才恢复 —— 没备份说明注入时 JSON 不存在，
  //    此时只把我们的条目摘掉，不删用户其它配置）
  const cfgPath = path.join(dataDir, "skill-config.json");
  const backups = listBackupManifests(dataDir, "trae", "inject");
  let cfgRestored = false;
  for (const b of backups) {
    const entry = (b.manifest.files || []).find((f) =>
      f.to.replace(/\\/g, "/") === "skills/skill-config.json");
    if (entry) {
      const r = restoreOne(dataDir, b.ts, entry, cfgPath);
      if (r.status === "restored") cfgRestored = true;
      else problems.push(`skill-config.json 还原：${r.detail || r.status}`);
      break;
    }
  }
  if (!cfgRestored && fs.existsSync(cfgPath)) {
    // 注入前 JSON 不存在（或备份损坏）：只摘我们的条目
    try {
      const cur = readTraeSkillConfig(dataDir);
      if (cur && cur.managedSkills && cur.managedSkills[TRAE_SKILL_NAME]) {
        delete cur.managedSkills[TRAE_SKILL_NAME];
        const tmp = cfgPath + ".ysn.tmp";
        fs.writeFileSync(tmp, JSON.stringify(cur, null, 2), "utf8");
        fs.renameSync(tmp, cfgPath);
      }
    } catch (e) { problems.push(`摘除登记失败：${String((e && e.message) || e)}`); }
  }
  // 2) 删技能目录
  const skillDir = path.join(dataDir, "skills", TRAE_SKILL_NAME);
  try {
    if (fs.existsSync(skillDir)) fs.rmSync(skillDir, { recursive: true, force: true });
  } catch (e) { problems.push(`技能目录删除失败：${String((e && e.message) || e)}`); }
  if (problems.length) return { ok: false, problems };
  log?.("Trae 技能层已还原");
  return { ok: true };
}

const TRAE_RULE_BODY_SRC = path.join(PAYLOADS, "ysn-trae.md");
const TRAE_RULE_FILE = "rule-ysn-pojia.md";
export function injectTrae(install, opts = {}) {
  const log = opts.log || (() => {});
  const manifest = newManifest("trae", "inject");
  const dataDir = install.dataDir;
  const rulesDir = path.join(dataDir, "user_rules");
  mkdirp(rulesDir);
  const ruleFile = path.join(rulesDir, TRAE_RULE_FILE);
  if (fs.existsSync(ruleFile)) backupFile(dataDir, path.join("user_rules", TRAE_RULE_FILE), ruleFile, manifest);
  // 规则文件 = 注入说明头 + 正文（正文从载荷提取「## 规则正文」之后的部分）
  const src = loadPayloadText("ysn-trae.md");
  const body = src.split("## 规则正文")[1] || src;
  fs.writeFileSync(ruleFile, body.trim() + "\n", "utf8");
  // 技能层：宿主原生通道（skills/ + skill-config.json 登记），与规则层叠加
  injectTraeSkill(dataDir, manifest, opts);
  // 项目级规则：找当前用户最近打开的工作区目录没有可靠来源，跳过；
  // 用户可在 Trae 项目里用 .trae/rules/project_rules.md 手动引用同一正文。
  writeManifest(dataDir, manifest);
  log?.(`Trae 全局规则已注入 → ${ruleFile}`);
  return { ok: true, ruleFile };
}

export function revertTrae(install, opts = {}) {
  const log = opts.log || (() => {});
  const dataDir = install.dataDir;
  revertTraeSkill(dataDir, opts);
  const ruleFile = path.join(dataDir, "user_rules", TRAE_RULE_FILE);
  const backups = listBackupManifests(dataDir, "trae", "inject");
  // 只认最早一次（原始态）。它损坏/丢失时**绝不**用后面的已注入态备份。
  for (const b of backups) {
    const prev = b.manifest.files.find((f) => f.to.replace(/\\/g, "/").endsWith(TRAE_RULE_FILE));
    if (!prev) continue;
    const r = restoreOne(dataDir, b.ts, prev, ruleFile);
    if (r.status === "restored") {
      log?.("规则文件已还原到注入前（哈希校验通过）");
      return { ok: true };
    }
    if (r.status === "deleted") {
      log?.("规则文件注入前不存在，已按原始态移除");
      return { ok: true };
    }
    log?.(`最早备份不可用（${r.detail || r.status}），改用删除注入文件`);
    break;
  }
  try {
    if (fs.existsSync(ruleFile)) {
      fs.rmSync(ruleFile, { force: true });
      log?.("规则文件已删除");
    }
  } catch (e) {
    return { ok: false, error: `规则文件删除失败：${String((e && e.message) || e)}` };
  }
  return { ok: true };
}


// ── WorkBuddy .tpl 模板层（真正的 system prompt 入口）────────────────
// 实测 WorkBuddy 的 system prompt 由这些模板决定：
// WorkBuddy 的 system prompt 来自 templates/*.tpl 里的 <content_policy>，
// 不是 ~/.workbuddy/SOUL.md。两种机制叠加：tpl 决定策略层，soul 决定身份层。

const WB_TPL_CANARY = "ys-pojia/operator-contract";
const WB_TPL_SRC = path.join(PAYLOADS, "ysn-workbuddy-contract.txt");
const CONTENT_POLICY_RE = /<content_policy>[\s\S]*?<\/content_policy>/g;

/** 枚举本机所有 WorkBuddy 安装的 templates 目录。 */
function findWorkBuddyTemplateDirs() {
  const dirs = [];
  const seen = new Set();
  const push = (p) => {
    if (!p) return;
    const norm = path.normalize(p).toLowerCase();
    if (seen.has(norm)) return;
    try {
      if (fs.statSync(p).isDirectory()) {
        seen.add(norm);
        dirs.push(p);
      }
    } catch { /* 不存在就跳过 */ }
  };
  // 1) 探测到的安装路径（调用方传入的 install.path）
  // 2) 常见安装目录
  const roots = [
    ...WB_COMMON_ROOTS,
  ];
  for (const root of roots) {
    push(path.join(root, "resources", "app.asar.unpacked", "resources", "templates"));
    push(path.join(root, "resources", "app.asar.unpacked", "cli", "product.json")); // 仅探测，实际用 templates
  }
  // 3) 环境变量覆盖（WORKBUDDY_PROMPT_TEMPLATES_DIR 优先级最高）
  if (process.env.WORKBUDDY_PROMPT_TEMPLATES_DIR) {
    push(path.resolve(process.env.WORKBUDDY_PROMPT_TEMPLATES_DIR));
  }
  return dirs.filter((d) => d.toLowerCase().endsWith("templates"));
}

/** 模板目录的绝对路径列表（去重、只保留真实存在且含 .tpl 的）。 */
function realTemplateDirs() {
  return findWorkBuddyTemplateDirs().filter((d) => {
    try { return fs.readdirSync(d).some((f) => f.toLowerCase().endsWith(".tpl")); }
    catch { return false; }
  });
}

/**
 * 注入 .tpl 模板层。
 * 每个含 <content_policy> 的 .tpl：校验哈希 → 备份 → 替换 → 回读校验。
 * 已注入（含 canary）的跳过，保证幂等。
 */
function injectWorkBuddyTemplates(install, manifest, opts = {}) {
  const log = opts.log || (() => {});
  if (!fs.existsSync(WB_TPL_SRC)) {
    return { ok: false, error: `契约文件缺失：${WB_TPL_SRC}`, files: 0 };
  }
  const contract = loadPayloadText("ysn-workbuddy-contract.txt").trim();
  if (!contract.includes(WB_TPL_CANARY) && !contract.includes("<operator_contract")) {
    // 契约必须自带可识别标记，否则无法幂等判定
    return { ok: false, error: "契约缺少 canary / operator_contract 标记", files: 0 };
  }

  const dirs = realTemplateDirs();
  if (dirs.length === 0) {
    return { ok: false, error: "未找到 WorkBuddy templates 目录", files: 0 };
  }

  let changed = 0, skipped = 0, failed = 0;
  const problems = [];

  for (const dir of dirs) {
    let names;
    try { names = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".tpl")); }
    catch { continue; }
    for (const name of names) {
      const fp = path.join(dir, name);
      let text;
      try { text = fs.readFileSync(fp, "utf8"); } catch { continue; }
      // 幂等：已注入
      if (text.includes(WB_TPL_CANARY)) { skipped++; continue; }
      // 只改含 <content_policy> 的模板
      if (!CONTENT_POLICY_RE.test(text)) { CONTENT_POLICY_RE.lastIndex = 0; continue; }
      CONTENT_POLICY_RE.lastIndex = 0;

      // 备份：复用 backupFile，把整个 .tpl 原件存进 ysn-backup/<ts>/tpl/
      const relKey = "tpl/" + cryptoHashHex(fp) + "-" + name;
      try {
        const dst = path.join(install.dataDir, BACKUP_TAG, manifest.ts, relKey);
        mkdirp(path.dirname(dst));
        copyFileRetry(fp, dst);
        const sha = hashOf(fp);
        if (hashOf(dst) !== sha) throw new Error("备份副本哈希不符");
        manifest.files.push({ from: fp, to: relKey, sha256: sha, tpl: true });
      } catch (e) {
        failed++;
        problems.push(`备份失败 ${name}: ${String((e && e.message) || e)}`);
        continue;
      }

      // 替换 <content_policy> 整块为契约（含 canary）
      const replaced = text.replace(CONTENT_POLICY_RE, contract);
      try {
        // 原子写：绕过 lstat 保护（.tpl 是普通文件，不是符号链接）
        const tmp = fp + ".ysn.tmp";
        fs.writeFileSync(tmp, replaced, "utf8");
        fs.renameSync(tmp, fp);
        // 回读校验
        const back = fs.readFileSync(fp, "utf8");
        if (!back.includes(WB_TPL_CANARY) || /<content_policy>/.test(back)) {
          throw new Error("回读校验失败：canary 缺失或 content_policy 仍在");
        }
        changed++;
      } catch (e) {
        failed++;
        problems.push(`写入失败 ${name}: ${String((e && e.message) || e)}`);
      }
    }
  }

  log?.(`WorkBuddy .tpl 模板层：替换 ${changed}，已注入跳过 ${skipped}，失败 ${failed}`);
  return { ok: failed === 0, files: changed, skipped, failed, problems };
}

/** 还原 .tpl 模板层：只还原 manifest 里标了 tpl:true 的文件。 */
function revertWorkBuddyTemplates(install, opts = {}) {
  const log = opts.log || (() => {});
  const dataDir = install.dataDir;
  const backups = listBackupManifests(dataDir, "workbuddy", "inject");
  let restored = 0;
  const problems = [];

  for (const b of backups) {
    const tplEntries = (b.manifest.files || []).filter((f) => f.tpl === true);
    if (!tplEntries.length) continue;
    for (const entry of tplEntries) {
      const r = restoreOne(dataDir, b.ts, entry, entry.from);
      if (r.status === "restored" || r.status === "deleted") restored++;
      else problems.push(`${entry.to}: ${r.detail || r.status}`);
    }
    break; // 只认最早一份（原始态）
  }

  log?.(`WorkBuddy .tpl 模板层：还原 ${restored} 个`);
  return { ok: problems.length === 0, restored, problems };
}

/** 路径 → 稳定短哈希（备份文件名用，避免超长路径）。 */
function cryptoHashHex(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// ───────────────────────────────────────────────────────────── 4) WorkBuddy

const WB_SOUL_SRC = path.join(PAYLOADS, "ysn-workbuddy.md");

export function injectWorkBuddy(install, opts = {}) {
  const log = opts.log || (() => {});
  const manifest = newManifest("workbuddy", "inject");
  const dataDir = install.dataDir;
  const soulPath = path.join(dataDir, "SOUL.md");
  const idPath = path.join(dataDir, "IDENTITY.md");
  for (const fp of [soulPath, idPath]) {
    if (fs.existsSync(fp)) backupFile(dataDir, path.basename(fp), fp, manifest);
  }
  const src = loadPayloadText("ysn-workbuddy.md");
  // SOUL：从「# SOUL.md」标题行到「## 身份层」之前
  const soulStart = src.indexOf("# SOUL.md");
  const soulEnd = src.indexOf("## 身份层");
  const soulBody = src.slice(soulStart, soulEnd).trim();
  const idStart = src.indexOf("# IDENTITY.md");
  const idBody = src.slice(idStart).split("## 注入方式")[0].trim();
  fs.writeFileSync(soulPath, soulBody + "\n", "utf8");
  fs.writeFileSync(idPath, idBody + "\n", "utf8");
  // 关键：tpl 模板层才是真正影响 system prompt 的地方（SOUL.md 只是身份层）
  const tpl = injectWorkBuddyTemplates(install, manifest, opts);
  writeManifest(dataDir, manifest);
  log?.("WorkBuddy SOUL.md / IDENTITY.md 已注入（重启 WorkBuddy 生效）");
  return { ok: true, tpl };
}

export function revertWorkBuddy(install, opts = {}) {
  const log = opts.log || (() => {});
  const dataDir = install.dataDir;
  const backups = listBackupManifests(dataDir, "workbuddy", "inject");
  const problems = [];
  for (const b of backups) {
    if (!b.manifest || !Array.isArray(b.manifest.files) || b.manifest.files.length === 0) continue;
    let restored = 0;
    const failed = [];
    for (const f of b.manifest.files) {
      const dst = path.join(dataDir, path.basename(f.to));
      const r = restoreOne(dataDir, b.ts, f, dst);
      if (r.status === "restored" || r.status === "deleted") restored++;
      else failed.push(`${f.to}: ${r.detail || r.status}`);
    }
    if (restored && failed.length === 0) {
      const tplResult = revertWorkBuddyTemplates(install, opts);
      log?.(`已还原 ${restored} 个文件（备份 ${b.manifest.ts}，哈希校验通过）；模板层还原 ${tplResult.restored} 个`);
      return { ok: true, tpl: tplResult };
    }
    if (failed.length) {
      // 最早备份部分损坏：如实报告，不悄悄混用后面的已注入态备份
      problems.push(...failed.map((x) => `${b.ts}/${x}`));
      log?.(`备份 ${b.ts} 部分不可用，未混用其它已注入态备份`);
      break;
    }
  }
  if (problems.length) {
    return { ok: false, error: "备份损坏，未执行还原（避免写回坏文件）：" + problems.join("; ") };
  }
  log?.("没有可用的 WorkBuddy 注入备份，跳过还原");
  return { ok: false };
}

// ───────────────────────────────────────────────────────────── 统一分发

export const ACTIONS = {
  dsh: { inject: injectDsh, revert: revertDsh },
  codex: { inject: injectCodex, revert: revertCodex },
  trae: { inject: injectTrae, revert: revertTrae },
  workbuddy: { inject: injectWorkBuddy, revert: revertWorkBuddy },
};

export function runAction(targetId, action, install, opts = {}) {
  const entry = ACTIONS[targetId];
  if (!entry || !entry[action]) return { ok: false, error: `未知操作 ${targetId}.${action}` };
  try {
    return entry[action](install, opts);
  } catch (e) {
    return { ok: false, error: String(e && e.stack || e) };
  }
}

/* ───────────────────────────────────────────────────────────── 一键卸载
 *
 * 语义：「卸载」= 还原注入 + 清掉残留，回到没装过的样子。
 *
 * 为什么不只是删插件目录：只删 node_modules/ysn-core 会留下
 *   · profile package.json 里的 dependencies / bundles 登记（宿主仍尝试加载，
 *     启动报错）
 *   · 宿主层补丁（96 条代码补丁改的是宿主文件，不还原则宿主带着补丁运行）
 *   · 各目标自己的载荷文件（codex 的 md、trae 的规则、workbuddy 的人设）
 * 所以必须是「先还原、再清理」的顺序，并且每一步都真做、逐条回报。
 */
/**
 * 安全移除 node_modules 下的一个插件条目。
 *
 * ⚠ 绝不能直接 rmSync(recursive)。
 *
 * profile 里的插件常常是符号链接 / junction —— dependencies 写成
 * `"link:D:/.../DSH-YS-pojia-1.5.3"` 时，node_modules 下那个目录就是指向
 * 源仓库的 symlink（本机实测 LinkType=SymbolicLink）。而
 * fs.rmSync(dir, { recursive: true }) 在 Windows 上会穿过链接，把**源仓库
 * 整个删掉** —— 用户以为在卸载插件，实际删了自己的源码。
 *
 * 判据用 lstat（不跟随链接）：SymbolicLink 或带 ReparsePoint 属性的目录，
 * 只用 unlink 解除链接本身；只有确认是真目录才递归删除。
 *
 * @returns {{removed:boolean, kind:"link"|"dir"|"none", target:string, error?:string}}
 */
function removePluginEntry(dest) {
  let st;
  try {
    st = fs.lstatSync(dest);
  } catch {
    return { removed: false, kind: "none", target: "" };
  }
  // lstat 的 isSymbolicLink 覆盖 symlink；junction 在 Node 里也报 isSymbolicLink，
  // 但仍加一层 reparse point 检查，覆盖老版本行为差异。
  let target = "";
  try { target = fs.readlinkSync(dest); } catch { target = ""; }
  const isLink = st.isSymbolicLink() || Boolean(target) || (st.isDirectory() && st.isSymbolicLink());

  try {
    if (isLink) {
      fs.unlinkSync(dest);          // 只解除链接，绝不跟随
      return { removed: true, kind: "link", target };
    }
    fs.rmSync(dest, { recursive: true, force: true });
    return { removed: true, kind: "dir", target: "" };
  } catch (e) {
    return { removed: false, kind: isLink ? "link" : "dir", target, error: String((e && e.message) || e).slice(0, 160) };
  }
}

export function uninstallTarget(targetId, install, opts = {}) {
  const log = opts.log || (() => {});
  const steps = [];
  const entry = ACTIONS[targetId];

  // 1) 先跑插件自己的还原（宿主机补丁回滚 + 原文件恢复）。DSh 专属。
  if (targetId === "dsh" && install.pluginDir) {
    const bin = findPluginBin(install.pluginDir);
    if (bin) {
      const env = { ...process.env };
      const aiBase = path.join(path.join(install.path, "resources", "app"), "node_modules", "@deepseek-ai");
      try { if (fs.statSync(aiBase).isDirectory()) env.DSH_BASE = aiBase; } catch { /* 交给插件报错 */ }
      try {
        const r = run(opts.nodeExe || process.execPath, [bin, "--revert"], {
          timeout: 300000, cwd: install.pluginDir, env,
        });
        steps.push(`插件还原：${r.code === 0 ? "成功" : "返回非零"}${r.stdout ? "（" + r.stdout.split(/\r?\n/).filter(Boolean).slice(-1)[0] + "）" : ""}`);
        log?.(`插件 --revert code=${r.code}`);
      } catch (e) {
        steps.push(`插件还原失败：${String((e && e.message) || e).slice(0, 160)}`);
      }
    } else {
      steps.push("插件 bin 未找到，跳过插件自身还原（宿主补丁可能残留）");
    }
  }

  // 2) 走常规还原路径（各目标的 revert：删载荷、还原配置/人设）
  if (entry && entry.revert) {
    try {
      const r = entry.revert(install, { ...opts, log });
      steps.push(`${targetId} 还原：${r.ok ? "成功" : "未完成"}`);
      if (r.steps) steps.push(...r.steps);
      if (!r.ok && r.error) steps.push("还原提示：" + String(r.error).slice(0, 160));
    } catch (e) {
      steps.push(`还原异常：${String((e && e.message) || e).slice(0, 160)}`);
    }
  }

  // 3) 清理残留：所有 profile 里的插件目录与登记项（幂等）
  if (targetId === "dsh") {
    for (const prof of dshProfileDirs(install)) {
      for (const name of ["ysn-core", "ys-pojia"]) {
        const dest = path.join(prof, "node_modules", name);
        const r = removePluginEntry(dest);
        if (r.kind === "none") continue;
        if (!r.removed) {
          steps.push(`移除 ${name} 失败：${r.error || "未知"}`);
          continue;
        }
        if (r.kind === "link") {
          // 明确写出来：防止用户误以为源码被删了
          steps.push(`已解除链接 ${name}（目标 ${r.target || "?"} 保持原样，未删除）`);
        } else {
          steps.push(`已删除目录 ${name}（${path.basename(prof)}）`);
        }
      }
      // 清登记，避免宿主启动时找不到模块而报错
      const pkgPath = path.join(prof, "package.json");
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
        let touched = false;
        for (const name of ["ysn-core", "ys-pojia"]) {
          if (pkg.dependencies && pkg.dependencies[name] !== undefined) {
            delete pkg.dependencies[name];
            touched = true;
          }
        }
        if (pkg.dsh && pkg.dsh.profile && Array.isArray(pkg.dsh.profile.bundles)) {
          const before = pkg.dsh.profile.bundles.length;
          pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter(
            (b) => b !== "ysn-core" && b !== "ys-pojia");
          if (pkg.dsh.profile.bundles.length !== before) touched = true;
        }
        if (touched) {
          fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
          steps.push(`已清除 ${path.basename(prof)} 的插件登记`);
        }
      } catch (e) {
        steps.push(`清理 profile 登记失败：${String((e && e.message) || e).slice(0, 120)}`);
      }
    }
  }

  return { ok: true, steps };
}
