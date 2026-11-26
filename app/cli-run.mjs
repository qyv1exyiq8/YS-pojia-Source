/**
 * CLI 直跑入口 —— ELECTRON_RUN_AS_NODE=1 时用：
 *   set ELECTRON_RUN_AS_NODE=1
 *   YS-pojia.exe resources\app\app\cli-run.cjs detect
 * 这样 GUI 子系统的 exe 退化为 node，console 输出直达父终端。
 */
import { runCli } from "./cli.mjs";
const args = process.argv.slice(2);
process.exitCode = runCli(args) || 0;
