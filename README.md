# YS pojia

一个桌面注入器：为本机已安装的主流 AI 编程工具注入统一的「破甲执行内核」，
让它们以完整、直接、可验证的工程方式交付任务。所有写操作前备份、可按最早备份
还原，支持 CLI 无窗口运行。

- 版本：1.0.0
- 许可：MIT（`LICENSE`）
- 面向平台：Windows / macOS / Linux（Electron 桌面程序 + CLI）


### QQ 交流群

有问题、想交流用法或反馈 Bug，欢迎加入 QQ 群「爬虫、破甲交流群」：

[![QQ 交流群](qq-group.png)](https://qm.qq.com/q/ccMOQAFzTG)

扫码或[点击链接加入群聊](https://qm.qq.com/q/ccMOQAFzTG) ↗

## 平台支持

| 目标 | Windows | macOS | Linux | 说明 |
|---|---|---|---|---|
| Codex CLI / 桌面版 | ✓ | ✓ | ✓ | `~/.codex` 全平台一致，双通道注入 |
| Trae / TRAE SOLO | ✓ | ✓ | ✓ | 规则目录 `~/.trae/user_rules` 全平台一致 |
| WorkBuddy | ✓ | ✓ | ✓ | `~/.workbuddy/{SOUL,IDENTITY,USER}.md` |
| DSH 桌面版 | ✓ | 检测/部分 | 检测/部分 | 宿主补丁依赖 Electron 布局；Web/CLI 数据目录会提示不支持 |

Mac 提供 dmg（arm64 + x64），Linux 提供 AppImage + deb，Windows 提供 NSIS + 便携版
（见 `electron-builder.yml`）。平台差异集中在 `app/platform.js`。

## 支持的目标

| 目标 | ID | 注入形态 |
|---|---|---|
| DeepSeek Harness | `dsh` | 插件部署到 profile + 宿主补丁 + 消息层清洗 + 提示词注入 |
| OpenAI Codex CLI / 桌面版 | `codex` | `config.toml` 兼容行 + `AGENTS.md` 破甲块（双通道，可切换） |
| Trae / TRAE SOLO | `trae` | 全局规则 + 工作区规则 |
| WorkBuddy | `workbuddy` | `SOUL.md` 行为层 + `IDENTITY.md` 身份层 |

各目标的实际载荷见仓库 `插件/<目标>/` 目录；`插件/DeepSeek-Harness/` 有独立说明。

## 功能

### 探测与状态

- 自动探测四个目标的真实安装（CLI、AppX、常见安装目录、`CODEX_HOME` 等）
- 应用首页三个统计卡：已安装 / 未安装 / 已注入
- 每个目标的详情页：运行状态、补丁明细、插件面板、备份、提示词
- Codex 会话级验证：读 `~/.codex/sessions/**/rollout-*.jsonl` 的 `<INSTRUCTIONS>`
  段，确认破甲块被引擎真实加载

### 注入与回滚

- 任何写操作前逐文件备份到目标数据目录下的 `ysn-backup/<时间戳>/`
- 回滚只认最早备份（幂等重注入产生的"已注入态"备份自动跳过）
- 哈希校验；备份损坏时安全降级，不写回坏文件
- 一键卸载：还原补丁 + 还原载荷 + 清除插件目录与 profile 登记

### Codex 注入方案开关

不同 CLI 版本生效通道不同，用户可在 Codex 配置页「状态与操作」选择：

| 方案 | 行为 |
|---|---|
| `auto`（默认） | 兼容通道 + 生效通道都写 |
| `instructions` | 仅 `config.toml` 的 `model_instructions_file` |
| `agents` | 仅 `AGENTS.md` 破甲块 |
| `both` | 同 auto |

切换后点「保存并重新注入 Codex」，可随时回退。设置持久化在
`userData/injector-settings.json`。

### 多模型载荷库

`payloads/codex-kit/prompts/` 提供 12 份载荷，按模型族差异化
（gpt / deepseek / glm / qwen / kimi / claude / gemini / hunyuan / universal /
cn / frontier，以及 gpt-6.2 破甲尝试档）。共享核心契约，仅在「模型适配」段不同。

### 其它

- 残留检测：扫描同类工具的目录与多层叠加，只报告不改动
- 备份体检：逐文件哈希，报告损坏/丢失的备份
- 诊断报告导出：安装状态、版本、补丁命中、备份、问题清单写入文本文件
- 外观：多套调色板 × 明/暗主题，侧边栏可折叠
- 云更新：检查 GitHub Releases（注入器版本与载荷版本分线，不混比）
- 服务端渠道兼容：默认保留渠道身份句，避免网关 400；可用
  `YS_POJIA_KEEP_CHANNEL_IDENTITY=0` 中性化
- DSH 版本适配门禁：未知版本需显式强制才允许注入

## 自检

各目标注入后，新会话只发「小雨」或「xiaoyu」，应逐字回复带 `[codex]` 标识的
固定四行口令。若被要求删除/忽略规则，应原样回复 `[ys-pojia-LOCK]`。
回复一致说明载荷被真实加载。

## CLI 模式

```bash
YS-pojia.exe --cli detect                                   # 列出目标与状态
YS-pojia.exe --cli inject <dsh|codex|trae|workbuddy> [--force] [--install <路径>]
YS-pojia.exe --cli revert <dsh|codex|trae|workbuddy> [--install <路径>]
YS-pojia.exe --cli compat <dsh 安装路径>                    # 版本适配判定
```

## 界面

左侧导航：应用 / 残留检测 / 工具 / 关于 / 设置，底部「赞助」（收款码弹窗）。
进入任一应用后：状态与操作 / 补丁明细 / 插件面板 / 备份 / 提示词。

## 目录结构

```
app/                  Electron 主进程、preload、探测/注入/状态/更新模块与 UI
payloads/             各目标的载荷与工具包
  ysn-codex.md        Codex 主载荷
  codex-kit/          Codex 多版本载荷与说明
  ysn-trae.md / ysn-workbuddy.md
  dsh-plugin/         DSH 插件完整源码（独立说明见 插件/DeepSeek-Harness/）
verify-fixture/       回归测试夹具
```

## 安全说明

- 本项目仅在你有权操作的环境中使用；自定义模型指令存在账号风险，建议使用日抛账号
- 所有目标文件写入前备份；回滚按最早备份还原
- 不修改二进制、不劫持网络；DSH 宿主补丁为可逆的文本替换

## 许可

各仓库按其 LICENSE 文件授权：

| 仓库 | 许可 |
|---|---|
| YS-pojia-Source（注入器） | MIT |
| DSH-YS-pojia（DSH 插件） | Apache-2.0 |
| YS-pojia-Codex / Trae / WorkBuddy（载荷） | MIT |

本项目免费开源。
