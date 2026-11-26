/**
 * YS pojia CLI 模式 —— 无窗口运行，供脚本与排查使用。
 *
 *   YS-pojia.exe --cli detect                       列出本机 AI 软件与注入状态
 *   YS-pojia.exe --cli inject <dsh|codex|trae|workbuddy> [--force] [--install <路径>]
 *   YS-pojia.exe --cli revert <dsh|codex|trae|workbuddy> [--install <路径>]
 *   YS-pojia.exe --cli compat <dsh 安装路径>         版本适配判定
 */

import { detectAll, dshCompat } from "./detector.js";
import { runAction } from "./injector.js";
import fs from "node:fs";
import path from "node:path";

/** 直接读安装目录的宿主版本（探测没覆盖到的路径兜底）。 */
function directDshVersion(installPath) {
  for (const rel of ["resources/app/package.json", "resources/app/dsh/package.json"]) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(installPath, rel), "utf8"));
      if (pkg && typeof pkg.version === "string") return pkg.version;
    } catch { /* next */ }
  }
  return "";
}

export function runCli(args) {
  const cmd = args[0];
  const logs = [];
  const log = (m) => { logs.push(String(m)); console.log(String(m)); };

  if (cmd === "detect" || !cmd) {
    const rows = detectAll();
    for (const r of rows) {
      console.log(`\n== ${r.name} (${r.id}) — ${r.installed ? "已安装" : "未检出"}`);
      for (const ins of r.installs) {
        console.log(`   ${ins.kind}  ${ins.path}`);
        if (ins.version) console.log(`   版本 ${ins.version} (${ins.versionVia})`);
        console.log(`   注入 ${ins.injected ? "✓" : "✗"}  备份 ${ins.backupCount}${ins.detail ? "  · " + ins.detail : ""}`);
      }
    }
    return 0;
  }

  if (cmd === "compat") {
    const p = args[1];
    const det = detectAll().find((r) => r.id === "dsh");
    const found = det?.installs.find((i) => i.path.toLowerCase() === String(p || "").toLowerCase());
    if (!found) {
      // 容错：用户传的是安装根目录，探测没扫到时直接读版本再判定
      const ver = directDshVersion(p);
      if (!ver) { console.error("未找到该安装: " + p); return 2; }
      const c = dshCompat({ version: ver });
      console.log(`安装 ${p}`);
      console.log(`版本 ${ver}`);
      console.log(`适配级别 ${c.level}  ok=${c.ok}`);
      console.log(`适配列表 ${c.targets.join(" / ")}`);
      return c.ok === false ? 3 : 0;
    }
    const c = dshCompat(found);
    console.log(JSON.stringify(c, null, 2));
    return c.ok === false ? 3 : 0;
  }

  if (cmd === "inject" || cmd === "revert" || cmd === "force-inject") {
    const targetId = args[1];
    const force = cmd === "force-inject" || args.includes("--force");
    const installIdx = args.indexOf("--install");
    const det = detectAll().find((r) => r.id === targetId);
    if (!det) { console.error("未知目标: " + targetId); return 2; }
    let install = det.installs[0];
    if (installIdx >= 0) {
      const want = args[installIdx + 1];
      const hit = det.installs.find((i) => i.path.toLowerCase() === String(want).toLowerCase());
      if (hit) install = hit;
    }
    if (!install) { console.error(`${det.name} 未检出，无法${cmd}`); return 2; }
    if (targetId === "dsh") {
      const c = dshCompat(install);
      if (c.ok === false && !force) {
        console.error(`版本不适配: 宿主 ${c.host}，适配 ${c.targets.join(" / ")}`);
        console.error("用 --force 或 force-inject 强制注入，或更换适配版本后重试。");
        return 3;
      }
    }
    const res = runAction(targetId, cmd === "force-inject" ? "inject" : cmd, install, { force, log });
    if (!res.ok) { console.error(res.error || "操作失败"); return 1; }
    console.log(`${cmd} 完成`);
    return 0;
  }

  console.error("未知命令: " + cmd);
  console.error("用法: YS-pojia.exe --cli detect|inject|revert|force-inject|compat");
  return 2;
}
