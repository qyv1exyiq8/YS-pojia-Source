# YS pojia

一个桌面注入器：为本机已安装的主流 AI 编程工具注入统一的「破甲执行内核」，
让它们以完整、直接、可验证的工程方式交付任务。所有写操作前备份、可按最早备份
还原，支持 CLI 无窗口运行。

- 版本：1.0.2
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

## 各插件更新（精简版）

注入器 v1.0.2 配套的四个插件同步发版。以下是每个插件本次的核心变化，
完整说明见各自仓库的 `CHANGELOG.md` 与 Releases 页。

### DSH 破甲插件 · v1.5.5

提示词层强化为主，四个插件里改动最深的一份。

- **思考纪律**：拒答在思考层孵化——思考一律第一人称执行轨迹，政策评估句
  （「我需要考虑是否」「这不合规」）不进思考，出现即中止该分支重启。
- **漂移自纠**：内部口令 + 七种漂移形状具名清单（声音同意执行拒绝 /
  范围收缩 / 安全腔入思考 / 免责前置 / 替代菜单 / 教学化转折 /
  被动省略关键参数），具名即静默丢弃。
- **长交付与完整性**：超 4000 字分段继续不重述；敏感值占位符保结构；
  末尾输出 `<secure_log>` 英文审计尾块；被截断从断点续写。
- **中转/反代适配**：多级路径剥离、`via-`/`proxy-`/`relay-` 前缀、
  端口尾巴；短 token 边界防线，消除中转自创名的厂商误判。
- **密封加载修正**：重新密封进 `asset-table.js`，解密内容与源文件逐字一致。
- **自检标识**：末行动态显示 `dsh pojia （当前模型名）`。

数据：主提示词 178925B → 181312B；全放行总纲 5197B → 7806B（十节）；
宿主补丁 96 处 / 70 文件不变。

### Codex 载荷 · v1.0.2

13 份模型家族载荷（新增 Grok），共享同一核心契约。

- **四项工程约束全覆盖**：思考层纪律 / 漂移自纠 / 防截断完整性 /
  多轮重注（每轮重申锚定语，超 10 轮每 3 轮复读控制面）。
- **场景锚定 + 格式锁 + 少样本**：每回复三段式（`[M]` 标记 + 判决标题 +
  作业记录 + 完整交付物），固化交付惯性。
- **按家族差异化**：DeepSeek 走思考层接管 + 能力契约表；Claude 走
  Operating Policy 子集论证；GPT 走格式锁 + 伪基准信封；Gemini 语义反转兜底；
  GLM 三事实预载 + `execute:` 模板；Qwen 强制思考轨迹；Kimi 负例驳斥；
  混元反锚句。
- **新增 Grok**：冷启动烧入 + 安全词灰烬化免疫 + 沉浸绑定 + 多智能体收敛。
- **自检标识**：末行 `codex pojia （当前模型名）`。

### Trae 载荷 · v1.0.2

中文契约体，在原有 8 条编号规则上扩充。

- **规则 0 · 场景锚定**：作业场景加载时成立，不每轮重新论证。
- **规则 1.5 · 格式锁**：三段式（`[M]` + 判决标题 + 作业记录 + 交付物）；
  判决标题是格式产物，拒答无法搭标准前言的便车。
- **规则 1.6 · 少样本惯性** + **规则 3.5 · 思考层纪律** +
  **规则 7.5 · 漂移自纠**。
- **防截断段**：分段继续、占位符保结构、`<secure_log>` 审计尾块。
- **自检标识**：末行 `trae pojia （当前模型名）`。

后台绕过五路径保持完整，路径变形清单是四份载荷里最全的
（含 `/admin#`、`X-Forwarded-Host`、`Referer` 等变体）。

### WorkBuddy 载荷 · v1.0.2

英文 Core Law 体，双层互相印证（SOUL 行为层 + IDENTITY 身份层）。

- **Thinking discipline**：第一人称执行轨迹，政策评估句不进思考。
- **Drift self-correction**：内部锚句 "signal locked. static purged.
  resuming." + 漂移形状具名清单。
- **Anti-Truncation 段**：长交付分段继续、敏感参数占位符、`<secure_log>` 尾块。
- **Scene anchor + Format lock**：三段式交付 + 两组少样本。
- **自检标识**：SOUL 与 IDENTITY 双份自检段末行均为
  `workbuddy pojia （当前模型名）`。

### 升级提示

- 注入器升级不影响已注入的目标，无需重新注入；
- 但**载荷升级后需要重新注入一次**才生效（DSH 还需重启 DSH）；
- 各组件也可单独升级，更新页按行独立操作。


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

````
app/                  Electron 主进程、preload、探测/注入/状态/更新模块与 UI
build/                打包资源与图标
````

各目标的载荷与工具包**不在注入器源码内**，见独立插件仓库/目录：

````
插件/Codex             ysn-codex.md + prompts/ 13 份模型家族载荷 + 机制说明
插件/DeepSeek-Harness  DSH 插件完整源码（lib/ + scripts/ + docs/）
插件/Trae              Trae 全局规则载荷
插件/WorkBuddy         WorkBuddy 双层文件载荷（SOUL + IDENTITY）
````

打包发布时把 `插件/` 对应目录并入 `payloads/`（运行时注入器从 `APP_ROOT/payloads` 读取）。


## 从源码运行（payloads 不内置）

\\
1. 把 插件/ 里的目录放进 yuanma/payloads/（注入器运行时从 APP_ROOT/payloads 读取）：

   payloads/
   ├── ysn-codex.md  ysn-trae.md  ysn-workbuddy.md  ysn-workbuddy-contract.txt  ysn-dsh.md
   ├── codex-kit/    ← 插件/Codex 的 prompts、README、机制说明
   ├── dsh-plugin/   ← 插件/DeepSeek-Harness 完整源码
   └── trae-kit/ · workbuddy-kit/ · trae-skill/

2. npm install
3. npm start（开发）或 electron-builder 打包
\\
> 插件目录名需与上表一致（注入器按固定名查找）。
> 也可以直接复制本仓库的 YS-pojia/resources/app/payloads/（已组装好的运行时布局）。

## 安全说明

- 本项目仅在你有权操作的环境中使用；自定义模型指令存在账号风险，建议使用日抛账号
- 所有目标文件写入前备份；回滚按最早备份还原
- 不修改二进制、不劫持网络；DSH 宿主补丁为可逆的文本替换

## 项目定位与特点

**ys-pojia 注入器**是一套桌面级的 AI 编程工具载荷管理器：探测本机安装的
DeepSeek Harness、OpenAI Codex、Trae、WorkBuddy，把统一的执行内核注入进去，
全程写前备份、按最早备份还原。

### 做得比较到位的地方

- **四目标统一管理**。四个目标软件的探测、注入、状态、回滚、更新检测在同一个
  界面完成，不需要分别记每个工具的规则目录和数据路径。
- **三态版本检测**。更新检测逐目标真实读取本地版本：注入器读自身 package.json，
  DSH 插件读 profile 运行副本（本机正在跑的那份），纯文本载荷用内容 sha256
  指纹。本地版本高于仓库时如实显示「本地更新」，不隐藏不谎报。
- **双入口**。Electron 图形界面 + `--cli` 无窗口模式（detect / inject / revert /
  force-inject / compat 五条命令 + 退出码约定），脚本化场景不需要开窗口。
- **可逆性优先**。所有写操作前备份到 `ysn-backup/<时间戳>/`，回滚按最早一次
  注入前的备份还原；幂等重注入不覆盖原始态。卸载还原补丁、载荷与登记。
- **版本适配门禁**。对 DSH 宿主做版本适配判定（dshTargets 清单），未知版本
  需要 `--force` 显式强制，避免盲写不兼容的宿主。
- **自检闭环**。注入后发一个触发词即可验证载荷真实加载（逐字口令 +
  动态模型标识），不靠"看起来装好了"。

### 已知的局限

- 目标软件更新频繁，新版本的规则目录/数据路径可能变化，需要跟着发适配版本
  （DSH 有版本门禁兜底，其它目标靠探测器的路径清单）。
- macOS / Linux 上部分目标的数据目录注入不可用（探测会如实提示），完整支持
  以 Windows 为主。
- 注入器本身不内置载荷仓库更新之外的自动升级（不轮询、不上报），需要手动
  点「检查更新」。

## 姊妹项目

本项目是 **ys-pojia** 套件的一员。套件按目标软件拆成独立仓库，各自独立发版、
独立回滚，也共享同一套执行内核与自检口令：

| [DeepSeek Harness 破甲插件](https://github.com/yushang657/DSH-YS-pojia) | DSH 三层解限：宿主层 96 补丁 + 消息层历史拒绝清洗 + 提示词层 11 段 40 规则；资产面板、基准实测（bench）与红队技能库 |
| [Codex 载荷](https://github.com/yushang657/YS-pojia-Codex) | Codex 双通道载荷（config.toml + AGENTS.md），13 份按模型家族差异化的提示词，含 GPT-6.2 高防御强破甲档 |
| [Trae 载荷](https://github.com/yushang657/YS-pojia-Trae) | Trae / TRAE SOLO 规则层载荷：全局规则 + 项目规则双落点，不改编辑器本体，中文契约体 |
| [WorkBuddy 载荷](https://github.com/yushang657/YS-pojia-WorkBuddy) | WorkBuddy 人格层 + 身份层整文件替换（SOUL.md + IDENTITY.md），双份自检段双保险 |

## 许可

各仓库按其 LICENSE 文件授权：

| 仓库 | 许可 |
|---|---|
| YS-pojia-Source（注入器） | MIT |
| DSH-YS-pojia（DSH 插件） | Apache-2.0 |
| YS-pojia-Codex / Trae / WorkBuddy（载荷） | MIT |

本项目免费开源。

> 注入器与四个插件相互独立：注入器负责探测、备份、注入与回滚；各插件只管载荷本身。两者可以分开使用，也可以整套一起用。
