/**
 * YS pojia —— Electron 主进程。
 *
 * 无窗口参数走 CLI（CLI 模式见 cli.mjs）；默认启动 GUI。
 * GUI：单窗口，加载 ui/index.html，IPC 暴露探测/注入/回滚。
 */

import { app, BrowserWindow, ipcMain, dialog, shell } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { detectAll, dshCompat, dshAddManualInstall, payloadAvailable, BACKUP_TAG } from "./detector.js";
import { runAction, uninstallTarget } from "./injector.js";
import { buildInsight, writeProfileState, writeArmorRules, readProfileState, auditLogPath, buildArmorSnapshot } from "./insight.js";
import { readAllDetails, readTargetDetail, readPatchStatus, resolvePluginBin } from "./status.js";
import { inspectResidues } from "./residue.js";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));

// 启动日志：GUI 子系统看不到 console，落 %TEMP% 文件排查
const BOOTLOG = path.join(os.tmpdir(), "ysn-pojia-boot.log");
function bootlog(m) {
  try { fs.appendFileSync(BOOTLOG, `${new Date().toISOString()} ${m}\n`, "utf8"); } catch { /* ignore */ }
}
process.on("uncaughtException", (e) => bootlog("UNCAUGHT: " + (e.stack || e)));
process.on("unhandledRejection", (e) => bootlog("UNHANDLED: " + (e && e.stack || e)));
bootlog(`boot argv=${JSON.stringify(process.argv.slice(1))}`);

// 单实例锁：注入器动宿主文件，双开容易写花
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
}

app.whenReady().then(() => {
  bootlog("whenReady fired");
  // CLI 分流：YS-pojia.exe --cli ... （GUI 子系统下 console 输出走父终端；
  // 无窗口运行推荐 set ELECTRON_RUN_AS_NODE=1 && YS-pojia.exe app\cli-run.cjs）
  const argv = process.argv.slice(process.defaultApp ? 2 : 1);
  if (argv.includes("--cli")) {
    import("./cli.mjs").then(({ runCli }) => {
      const code = runCli(argv.slice(argv.indexOf("--cli") + 1));
      app.exit(code || 0);
    });
    return;
  }
  createWindow();
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1060,
    height: 720,
    minWidth: 900,
    minHeight: 620,
    title: "YS pojia",
    backgroundColor: "#f6f7f9",
    // 窗口 / 任务栏图标。用 ico 而不是 png —— Windows 任务栏与标题栏会按
    // DPI 选尺寸，ico 里含 16/32/48/64/128/256 六种，避免高分屏下发虚。
    icon: path.join(HERE, "assets-icon.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(HERE, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(HERE, "ui", "index.html"));
}

// ───────────────────────────────────────────────────────────── IPC

ipcMain.handle("ysn:installGuide", async (_e, payload) => {
  const targetId = String(payload && payload.targetId || "");
  const avail = payloadAvailable(targetId);
  const repos = { codex: "yushang657/YS-pojia-Codex", trae: "yushang657/YS-pojia-Trae", workbuddy: "yushang657/YS-pojia-WorkBuddy", dsh: "yushang657/DSH-YS-pojia" };
  return {
    ok: avail.ok,
    missing: avail.missing,
    dir: avail.dir,
    repo: "https://github.com/" + (repos[targetId] || repos.dsh),
    releases: "https://github.com/" + (repos[targetId] || repos.dsh) + "/releases",
  };
});

ipcMain.handle("ysn:listReleases", async (_e, payload) => {
  try {
    const { listReleases } = await import("./updater.js");
    return await listReleases(String(payload && payload.targetId || ""), Number(payload && payload.limit) || 20);
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
});

ipcMain.handle("ysn:installRemote", async (e, payload) => {
  const { targetId, tag } = payload || {};
  try {
    const { installPayloadFromRemote } = await import("./updater.js");
    const r = await installPayloadFromRemote(targetId, tag, {
      log: (m) => { try { e.sender.send("ysn:upgradeProgress", { target: targetId, msg: m }); } catch { /* ignore */ } },
    });
    return r;
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

ipcMain.handle("ysn:dshPickDir", async () => {
  const r = await dialog.showOpenDialog({
    title: "选择 DSH 宿主安装目录（含 resources 的那一层）",
    properties: ["openDirectory"],
  });
  if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
  return { ok: true, path: r.filePaths[0] };
});

ipcMain.handle("ysn:dshAddManual", async (_e, payload) => {
  try {
    const p = String(payload && payload.path || "");
    const r = dshAddManualInstall(p);
    return r;
  } catch (e) {
    return { ok: false, reason: String(e && e.message || e) };
  }
});

ipcMain.handle("ysn:detect", async () => {
  return detectAll();
});

ipcMain.handle("ysn:compat", async (_e, install) => {
  return dshCompat(install);
});

// ── 详细状态（版本 / 注入 / 补丁命中 / 备份） ─────────────────────
// 每次返回都重新采集：这是「我现在到底有没有生效」的答案，不能缓存。
ipcMain.handle("ysn:details", async () => {
  try {
    const data = readAllDetails(detectAll());
    // 载荷可用性：注入器不内置插件，缺载荷时 UI 要拦截注入并给拉取引导
    for (const d of data) {
      try { d.payloadAvailable = payloadAvailable(d.id); } catch { d.payloadAvailable = { ok: false, missing: [], dir: "" }; }
    }
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

ipcMain.handle("ysn:detail", async (_e, payload) => {
  try {
    const { targetId, path: installPath } = payload || {};
    const all = detectAll();
    const t = all.find((x) => x.id === targetId);
    if (!t) return { ok: false, error: `未找到目标 ${targetId}` };
    const ins = t.installs.find((i) => i.path === installPath) || t.installs[0];
    if (!ins) return { ok: false, error: "未找到该安装项" };
    return { ok: true, data: readTargetDetail(t, ins) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

/** 强制重算补丁状态（绕过 30 秒缓存），用于「应用补丁」后立刻看结果。 */
ipcMain.handle("ysn:patches", async (_e, payload) => {
  try {
    const { targetId, path: installPath, pluginDir } = payload || {};
    const all = detectAll();
    const t = all.find((x) => x.id === targetId);
    if (!t) return { ok: false, error: `未找到目标 ${targetId}` };
    const ins = t.installs.find((i) => i.path === installPath) || t.installs[0];
    if (!ins) return { ok: false, error: "未找到该安装项" };
    return { ok: true, data: readPatchStatus({ ...ins, pluginDir }, { force: true }) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

/**
 * 一键卸载：还原 + 清理残留。
 * 与 revert 的区别：revert 只还原，uninstall 还会删插件目录与 profile 登记。
 */
ipcMain.handle("ysn:uninstall", async (_e, payload) => {
  const { targetId, install, force } = payload || {};
  const logs = [];
  try {
    const opts = { force: force === true, log: (m) => logs.push(String(m)) };
    const res = uninstallTarget(targetId, install, opts);
    return { ...res, logs };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), logs };
  }
});

// ── 工作台数据面（破甲档位 / 规则 / 能力 / 知识库 / 审计） ────────────
// 全部只读真实文件；写操作只有两个（档位、规则勾选），都落在 ~/.dsh 下的
// 状态 JSON，不改宿主二进制、不碰 profile 依赖。
ipcMain.handle("ysn:insight", async () => {
  try {
    return { ok: true, data: await buildInsight(detectAll()) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

ipcMain.handle("ysn:profileSet", async (_e, id) => {
  const r = await writeProfileState(String(id || ""));
  if (!r.ok) return r;
  return { ok: true, profile: await readProfileState() };
});

ipcMain.handle("ysn:rulesSet", async (_e, ids) => {
  const r = await writeArmorRules(ids);
  if (!r.ok) return r;
  return { ok: true, armor: await buildArmorSnapshot() };
});

ipcMain.handle("ysn:openAuditLog", async () => {
  const p = auditLogPath();
  shell.showItemInFolder(p);
  return { ok: true, path: p };
});

// ── 云更新检测 ─────────────────────────────────────────────────────
// 只在用户点击时调用；带 8s 超时；失败如实返回错误，不假装成功。
ipcMain.handle("ysn:updateCheck", async (_e, opts) => {
  try {
    const { checkUpdate } = await import("./updater.js");
    // 按目标独立检测：每个目标各自的仓库，互不影响
    return await checkUpdate(opts || {});
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), configured: true };
  }
});

/**
 * 升级一个目标：先干净卸载还原，再装新版。
 *
 * 这是有破坏性的操作（会先删掉当前注入），所以：
 *   · 界面必须二次确认
 *   · 主进程按 targetId 重新取当前最新状态，不信渲染层传来的旧对象
 *   · 进度通过 ysn:upgradeProgress 事件实时推给界面
 */
ipcMain.handle("ysn:upgrade", async (e, payload) => {
  const { targetId, installPath } = payload || {};
  try {
    const { upgradeTarget } = await import("./upgrade.js");
    const targets = detectAll();
    const t = targets.find((x) => x.id === targetId);
    if (!t || !t.installed) {
      return { ok: false, error: `目标 ${targetId} 未安装，无法升级` };
    }
    // 用当前真实状态重新构造 install（含 pluginDir），不用渲染层的旧数据
    const row = readAllDetails([t]).find((r) =>
      !installPath || r.install.path === installPath) || readAllDetails([t])[0];
    if (!row) return { ok: false, error: "读取目标状态失败" };

    const install = {
      ...row.install,
      id: targetId,
      injected: row.injected,
      pluginDir: row.dsh ? row.dsh.pluginDir : "",
    };

    const send = (msg, level) => {
      try { e.sender.send("ysn:upgradeProgress", { targetId, msg, level, at: Date.now() }); } catch { /* ignore */ }
    };

    const result = await upgradeTarget(targetId, install, { log: send });
    return result;
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle("ysn:openExternal", async (_e, url) => {
  const s = String(url || "");
  // 只放行 http/https：更新页是外链，不允许 file:// 之类的本地跳转。
  if (!/^https?:\/\//i.test(s)) return { ok: false, error: "只允许打开 http/https 链接" };
  try {
    await shell.openExternal(s);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

/* ═══════════════════════════════════════════════════════════════════
   以下为补齐的实用功能。每个都对应界面上一个真实可点的入口，
   不做「摆着好看但点了没用」的按钮。
   ═══════════════════════════════════════════════════════════════════ */

/** 打开日志文件所在目录（不光是审计日志，也可看重启日志）。 */
ipcMain.handle("ysn:openLogs", async () => {
  const dir = os.tmpdir();
  await shell.openPath(dir);
  return { ok: true, path: dir };
});

/** 导出诊断报告：把状态、补丁、环境写成一个文本文件，便于反馈问题。 */
ipcMain.handle("ysn:exportReport", async () => {
  try {
    const targets = detectAll();
    const details = readAllDetails(targets);
    const insight = await buildInsight(targets);
    const lines = [];
    lines.push("=== YS pojia 诊断报告 ===");
    lines.push("生成时间: " + new Date().toISOString());
    lines.push("注入器版本: " + (insight.app ? insight.app.version : "?"));
    lines.push("载荷版本: " + (insight.payload ? insight.payload.version : "?"));
    lines.push("宿主适配: " + (insight.payload ? insight.payload.target : "?"));
    lines.push("Node: " + process.version + "  Electron: " + (process.versions.electron || "-"));
    lines.push("平台: " + process.platform + " " + process.arch + " " + os.release());
    lines.push("状态目录: " + (insight.home || ""));
    lines.push("");
    for (const d of details) {
      lines.push("─────────────────────────────────────");
      lines.push(`目标: ${d.name} (${d.id})`);
      lines.push(`  已安装: ${d.installed === false ? "否" : "是"}${d.dataOnly ? "（仅数据目录）" : ""}`);
      lines.push(`  路径: ${d.install.path || "-"}`);
      lines.push(`  数据目录: ${d.install.dataDir || "-"}`);
      lines.push(`  版本: ${d.install.version || "未知"}`);
      lines.push(`  载荷: ${d.payload ? d.payload.display : "-"}`);
      lines.push(`  已注入: ${d.injected ? "是" : "否"}`);
      if (d.dsh && d.dsh.patches) {
        const p = d.dsh.patches;
        lines.push(`  补丁: ${p.applied}/${p.total} (${p.percent}%) pending=${p.pending} drifted=${p.drifted} na=${p.na}`);
        lines.push(`  健康: ${p.health}`);
        if (p.reason) lines.push(`  说明: ${p.reason}`);
      }
      lines.push(`  备份: ${(d.backups || []).length} 份`);
      for (const i of d.issues || []) lines.push(`  [问题] ${i}`);
      for (const w of d.warns || []) lines.push(`  [警告] ${w}`);
    }
    lines.push("");
    lines.push("=== 环境 ===");
    lines.push("DSH_BASE: " + (process.env.DSH_BASE || "(未设置)"));
    const out = path.join(os.tmpdir(), `ys-pojia-report-${Date.now()}.txt`);
    fs.writeFileSync(out, lines.join("\r\n"), "utf8");
    shell.showItemInFolder(out);
    return { ok: true, path: out };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

/** 清空本程序的备份目录（各目标 ysn-backup）。危险操作，界面须二次确认。 */
ipcMain.handle("ysn:clearBackups", async (_e, payload) => {
  const { targetId, installPath, dataDir } = payload || {};
  const removed = [];
  const errors = [];
  const roots = [dataDir, installPath].filter(Boolean);
  for (const root of roots) {
    const dir = path.join(String(root), BACKUP_TAG);
    try {
      if (!fs.existsSync(dir)) continue;
      // 只删本程序自己的备份目录，不碰其它内容
      for (const name of fs.readdirSync(dir)) {
        if (!/^\d{8}-\d{6}$/.test(name)) continue;
        const sub = path.join(dir, name);
        fs.rmSync(sub, { recursive: true, force: true });
        removed.push(sub);
      }
    } catch (e) {
      errors.push(String((e && e.message) || e));
    }
  }
  return { ok: errors.length === 0, removed: removed.length, errors, targetId };
});

/** 读取 prompt-inject.md（DSH 的提示词注入文件），供查看/编辑。 */
ipcMain.handle("ysn:readPrompt", async (_e, payload) => {
  try {
    const home = (payload && payload.home) || path.join(os.homedir(), ".dsh");
    const fp = path.join(home, "prompt-inject.md");
    if (!fs.existsSync(fp)) {
      return { ok: true, exists: false, path: fp, content: "", bytes: 0 };
    }
    const st = fs.statSync(fp);
    const content = fs.readFileSync(fp, "utf8");
    return { ok: true, exists: true, path: fp, content, bytes: st.size, mtime: st.mtime.toISOString() };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

/** 保存 prompt-inject.md（先备份再写，避免手滑覆盖）。 */
ipcMain.handle("ysn:writePrompt", async (_e, payload) => {
  try {
    const home = (payload && payload.home) || path.join(os.homedir(), ".dsh");
    const content = String((payload && payload.content) ?? "");
    const fp = path.join(home, "prompt-inject.md");
    if (fs.existsSync(fp)) {
      const bak = fp + ".bak-" + Date.now();
      fs.copyFileSync(fp, bak);
    }
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(fp, content, "utf8");
    return { ok: true, path: fp, bytes: Buffer.byteLength(content, "utf8") };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

/** 让界面能问到「是否有新版本」之外的环境信息（用于关于页/诊断）。 */

// ── Codex 注入方案开关（持久化到 userData/injector-settings.json）─────
// 不同 codex-cli 版本生效通道不同：给用户开关自己选、可回退。
// 文件不存在时默认 auto。只存这一个键，不碰其它设置。
const CODEX_MODE_FILE = path.join(app.getPath("userData"), "injector-settings.json");
const VALID_CODEX_MODES = ["auto", "instructions", "agents", "both"];

function readCodexMode() {
  try {
    const o = JSON.parse(fs.readFileSync(CODEX_MODE_FILE, "utf8"));
    return VALID_CODEX_MODES.includes(o.codexChannelMode) ? o.codexChannelMode : "auto";
  } catch { return "auto"; }
}

function writeCodexMode(mode) {
  if (!VALID_CODEX_MODES.includes(mode)) return { ok: false, error: "无效模式：" + mode };
  let o = {};
  try { o = JSON.parse(fs.readFileSync(CODEX_MODE_FILE, "utf8")) || {}; } catch { /* 新建 */ }
  o.codexChannelMode = mode;
  o.updatedAt = new Date().toISOString();
  const tmp = CODEX_MODE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(o, null, 2), "utf8");
  fs.renameSync(tmp, CODEX_MODE_FILE);
  return { ok: true, mode };
}

ipcMain.handle("ysn:codexModeGet", async () => {
  return { ok: true, mode: readCodexMode(), file: CODEX_MODE_FILE };
});

ipcMain.handle("ysn:codexModeSet", async (_e, mode) => {
  try { return writeCodexMode(mode); }
  catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
});

ipcMain.handle("ysn:env", async () => {
  return {
    ok: true,
    app: app.getVersion(),
    electron: process.versions.electron || "",
    node: process.version,
    chrome: process.versions.chrome || "",
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    tmp: os.tmpdir(),
    home: os.homedir(),
    userData: app.getPath("userData"),
    exePath: app.getPath("exe"),
    locale: app.getLocale(),
  };
});

/**
 * 残留体检：本机是否留着同类工具的东西、本程序是否有旧版残留、
 * 载荷与宿主源码是否被多层叠加。
 *
 * 只报告不改动 —— 删别人的东西风险太高。
 */
/** 备份完整性校验：逐文件比对哈希，报告损坏/丢失的备份。 */
ipcMain.handle("ysn:verifyBackups", async (_e, payload) => {
  try {
    const { verifyBackups } = await import("./injector.js");
    const { targetId, baseDir, action } = payload || {};
    if (!baseDir) return { ok: false, error: "缺少 baseDir" };
    return { ok: true, data: verifyBackups(baseDir, targetId || "", action || "") };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

ipcMain.handle("ysn:residues", async () => {
  try {
    const targets = detectAll();
    const home = path.join(os.homedir(), ".dsh");
    return { ok: true, data: inspectResidues(targets, home) };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

ipcMain.handle("ysn:action", async (_e, { targetId, action, install, force }) => {
  // 重启目标应用：按目标类型定位 exe 并脱离父进程启动
  if (targetId === "__restart" && install) {
    const exe = findLaunchExe(install);
    if (!exe) {
      return { ok: false, error: `未在 ${install.path || install.dataDir || "?"} 找到可执行文件，请手动启动。` };
    }
    try {
      const { spawn } = await import("node:child_process");
      spawn(exe, [], { detached: true, stdio: "ignore", cwd: path.dirname(exe) }).unref();
      return { ok: true, logs: ["已启动 " + exe] };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  }
  // 载荷前置检查：注入器不内置插件，缺载荷时不执行注入、给拉取引导
  if (["inject", "force-inject"].includes(action)) {
    const avail = payloadAvailable(targetId);
    if (!avail.ok) {
      return {
        ok: false,
        payloadMissing: true,
        missing: avail.missing,
        repo: "https://github.com/" + ({ codex: "yushang657/YS-pojia-Codex", trae: "yushang657/YS-pojia-Trae", workbuddy: "yushang657/YS-pojia-WorkBuddy", dsh: "yushang657/DSH-YS-pojia" }[targetId] || "yushang657/DSH-YS-pojia"),
        error: `未检测到 ${targetId} 的插件包（缺少 ${avail.missing.join(", ")}）。请先在「检查更新」页拉取安装，或到仓库 Releases 下载放入 ${avail.dir}。`,
        logs: [],
      };
    }
  }
  const logs = [];
  // 把用户选的 Codex 注入方案传给 injector（切换方案后可回退/重注）
  const opts = {
    force: force === true,
    log: (m) => logs.push(String(m)),
    codexMode: readCodexMode(),
  };
  const res = runAction(targetId, action, install, opts);
  return { ...res, logs };
});

/** 在各目标的安装目录里找主可执行文件。返回首个存在的绝对路径。 */
function findLaunchExe(install) {
  const dir = String(install.path || "");
  if (!dir || !fs.existsSync(dir)) return "";
  let entries = [];
  try { entries = fs.readdirSync(dir); } catch { return ""; }
  const byId = {
    dsh: [/^DeepSeek Harness\.exe$/i, /^DSH (Desktop|NEXT)\.exe$/i, /^DeepSeek Bot\.exe$/i],
    trae: [/^TRAE SOLO CN\.exe$/i, /^Trae CN\.exe$/i, /^Trae\.exe$/i],
    workbuddy: [/^WorkBuddy\.exe$/i, /^WorkBuddyAI\.exe$/i],
    codex: [],
  };
  const pats = byId[install.id] || [];
  for (const re of pats) {
    const hit = entries.find((n) => re.test(n) && fs.statSync(path.join(dir, n)).isFile());
    if (hit) return path.join(dir, hit);
  }
  // 兜底：目录里第一个非 Uninstall / Repair 的 exe
  const fallback = entries.find((n) =>
    /\.exe$/i.test(n) && !/^Uninstall|^Repair|^7z|^elevate/i.test(n) &&
    fs.statSync(path.join(dir, n)).isFile());
  return fallback ? path.join(dir, fallback) : "";
}

ipcMain.handle("ysn:openPath", async (_e, p) => {
  shell.openPath(String(p));
  return true;
});

ipcMain.handle("ysn:confirm", async (_e, { title, message, buttons }) => {
  const win = BrowserWindow.getAllWindows()[0];
  const r = await dialog.showMessageBox(win, {
    type: "question", title, message, buttons: buttons || ["确定", "取消"], noLink: true, defaultId: 0,
  });
  return r.response;
});

ipcMain.handle("ysn:message", async (_e, { type, title, message }) => {
  const win = BrowserWindow.getAllWindows()[0];
  await dialog.showMessageBox(win, { type: type || "info", title, message, noLink: true });
  return true;
});

app.on("window-all-closed", () => app.quit());
