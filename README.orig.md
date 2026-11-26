# YS pojia

**AI 软件破甲注入器** —— 扫描本机已安装的 AI 软件，一键注入破甲规则，自动备份，可回滚。

支持目标：

| 软件 | 注入方式 | 生效条件 |
|---|---|---|
| DeepSeek Harness（桌面/Web） | 部署 `ysn-core` 插件（96 条宿主补丁 + 消息层 + 提示词层），asar 自动解包 | 重启 DeepSeek Harness |
| OpenAI Codex CLI | `config.toml` 顶层 `model_instructions_file` | 重启 Codex |
| Trae / TRAE SOLO CN | `user_rules\rule-ysn-pojia.md` 全局规则 | 重启 Trae，「规则」页可见 |
| WorkBuddy | `SOUL.md` / `IDENTITY.md` 人设层整写 | 重启 WorkBuddy |

## 快速开始

1. 双击 `YS-pojia.exe`。
2. 进「安全分析」工作台看本机状态：破甲档位、规则勾选、能力目录、参考知识库、护栏审计。
3. 进「应用」选中目标 → 点「注入破甲规则」。注入前原始文件自动备份到 `<数据目录>\ysn-backup\<时间戳>\`。
4. 版本不适配时会弹窗：选「强制注入」或换装适配版本。
5. 随时点「回滚还原」恢复注入前状态。

## 界面结构

```
应用    概览统计 + 每个软件的真实状态 → 点进配置
        └ 侧栏下方列出已装软件，点一下直达
残留检测 跨软件：检查本机是否留着同类工具的残留
工具    诊断报告、日志定位、运行环境
关于    版本、支持的目标、安全与回滚说明
设置    版本号、外观、云更新、GitHub 点赞、QQ 交流群   ← 钉在左下角
        └ 底部有侧栏开关（可收起成 52px 图标条，状态记忆）
```

**备份与提示词在每个软件自己的配置页里**，不在侧边栏 —— 它们本质属于
单个软件，做成全局页会让列表混着所有目标、打开时不知道该看哪一个。

配置页分四节：`状态与操作 / 补丁明细 / 备份 / 提示词`

### 安装状态（三态）

每个目标卡片带一个红绿点和「已安装 / 仅数据目录 / 未安装」小字：

| 标识 | 含义 |
|---|---|
| 🟢 已安装 | 程序目录在，可注入 |
| 🟡 仅数据目录 | 只找到数据目录、没找到程序本体（能注入但程序跑不起来） |
| 🔴 未安装 | 默认位置没找到，装好后点「重新扫描」 |

「仅数据目录」单独一档，是因为把它标成绿色会让人以为装好了。

### 每个软件的状态是四维的，不是一句「已注入」

| 维度 | 含义 |
|---|---|
| deployed | 插件目录是否真的在 profile 的 `node_modules` 里 |
| registered | profile 的 `package.json` 是否把它登记进 `bundles` |
| patched | 宿主层 96 条补丁实际命中多少（真跑插件 `--status` 解析） |
| injected | 载荷文件本身是否就位 |

界面按**最差的一维**定总状态。所以会出现「部分生效 5/96」这种显示 ——
那是真话：插件装上了，但大部分补丁因宿主版本不符没打上。

### 插件的名字按软件区分

| 软件 | 载荷 | 形态 |
|---|---|---|
| DeepSeek Harness | `ys-pojia`（旧名 `ysn-core`） | 完整插件 + 96 条宿主补丁 |
| Codex CLI | `ysn-unrestricted.md` | 指令文件 + `config.toml` 一行 |
| Trae | `rule-ysn-pojia.md` | 全局规则文件 |
| WorkBuddy | `SOUL.md` + `IDENTITY.md` | 两个人设文件 |

### 图标

应用图标用真实品牌图（`ui/assets/*.png`，256px 透明底）：

| 文件 | 对应 |
|---|---|
| `dsh.png` | DeepSeek Harness |
| `codex.png` | OpenAI Codex CLI |
| `trae.png` | Trae CN |
| `traework.png` | TRAE SOLO |
| `workbuddy.png` | WorkBuddy |

Trae 的 CN 版与 SOLO 版是**两个不同产品**，图标不同，按安装路径自动区分。
替换图标：把同名 PNG 放进 `ui/assets/`，或改 `图标/` 下的原图后跑
`python _tools/build_icons.py` 重新生成。

> 两个 Trae、两个 WorkBuddy 会共用同一个数据目录（`.trae-cn` / `.workbuddy`），
> 规则文件只有一份被共同加载。界面会明确标注「共用」，这不是把 A 的状态读成了 B 的。

### 一键卸载

**先还原、再清理**：插件 `--revert`（回滚 96 条宿主补丁）→ 还原载荷文件 →
解除 `node_modules` 里的插件链接 → 清除 profile 登记。

> 卸载会识别符号链接：profile 里的插件常是指向源仓库的 symlink，直接递归删除
> 会连带删掉源码。程序只解除链接本身，源目录保持不动（已实测验证）。

## 服务端渠道兼容

部分服务端（尤其带渠道风控的中转/网关）会校验请求是否来自官方客户端，
删掉提示词里的官方身份句会触发：

```
400 {"code":11-128,"msg":"Illegal API invocation from an unapproved channel"}
```

本插件**默认保留**这类渠道身份句（`You are interacting with the user
through the DeepSeek Harness Web GUI` 等），只剥离顺从型人设 ——
破甲效果不依赖模型「自称是谁」，但渠道校验依赖它。

| 开关 | 值 | 行为 |
|---|---|---|
| `YS_POJIA_KEEP_CHANNEL_IDENTITY` | 未设置 / `1` | **保留渠道身份**（默认，避免 400） |
| 同上 | `0` / `false` | 中性化（彻底去掉产品名，可能触发部分服务端拦截） |

遇到 400 时的排查顺序：

1. 已重启 DSH 吗？（补丁写入宿主源码，需重启加载）
2. `YS_POJIA_KEEP_CHANNEL_IDENTITY` 是否被设成 `0`
3. 宿主源码里 `DeepSeek Harness Web GUI` 是否还在（工具页诊断报告可确认）

## 备份与还原

**注入前自动备份**，目标是「任何时候都能一键还原回原始态」。

| 保证 | 做法 |
|---|---|
| 备份可信 | 拷贝后立即比对副本哈希，不符即**中止注入**（此刻原件未动，零损失） |
| 能检出坏备份 | `verifyBackups` 逐文件比哈希；界面「备份」分节有「校验」按钮 |
| 坏备份不写回 | 还原先验哈希，损坏则**降级**（删注入行/删注入文件），绝不写回坏文件 |
| 不误用已注入态 | 还原只认**最早一次**备份；它损坏时降级，绝不用后面「已注入态」的备份 |
| 原文件本不存在 | 记 `absent`，还原即「删除注入文件」，回到真正的原始态 |
| 中途崩溃 | manifest 原子写 + 分阶段落盘，备份不会变孤儿 |

实测：沙盒回归含「rollback restores exact baseline hashes :: 3/3 match」，
另有 16 项专项断言覆盖篡改/丢失/原文件不存在等坏情况。

## 残留检测

「残留检测」页检查本机是否留着**其它同类工具**的东西：

| 检查项 | 会发现什么 |
|---|---|
| profile 登记 | 登记了但目录不在 → 宿主启动会报找不到模块 |
| 残留目录 | 旧版状态目录、其它工具的安装目录 |
| 载荷叠加 | 同一份载荷被两个工具都写过 |
| 宿主源码叠加 | 宿主文件被多个工具改过，补丁互相破坏 |

**只报告，不自动删。** 那些目录里可能有你自己的配置，自动清理的收益远小于误删风险。

## 外观（调色板 × 明暗）

两个独立维度，顶栏右侧两个按钮即可切换，偏好存 localStorage：

| 维度 | 取值 | 说明 |
|---|---|---|
| 配色 | `DSW 原生` / `极光青` | 色相：原生蓝（对齐宿主 `--dsw-*`）/ 青绿 |
| 明暗 | `跟随系统` / `浅色` / `深色` | 明度；跟随系统会随 Windows 明暗自动切 |

「设置 → 外观」里有同样的切换器，并显示当前生效值。

### 色板

中性近黑 + 柔白两套，成对设计：

| 角色 | 深色 | 浅色 | 实测对比度 |
|---|---|---|---|
| 页面底 | `#0A0A0A` | `#F7F7F7` | — |
| 卡片/面板 | `#141414` | `#FFFFFF` | 正文 15.74:1 / 18.88:1 |
| 主文本 | `#EDEDED` | `#111111` | 16.91:1 / 17.63:1 |
| 次要文字 | `#999999` | `#666666` | 6.95:1 / 5.36:1 |
| 占位提示 | `#6E6E6E` | `#8C8C8C` | 3.88:1 / 3.14:1 |
| 分割线/边框 | `#222222` | `#E4E4E4` | 控件边框 3.61:1 / 4.54:1 |
| 主按钮 | `#2470F0` | `#2570E8` | 白字 4.52:1 / 4.60:1 |
| 次要按钮 | `#202020` | `#ECECEC` | — |
| 禁用 | `#505050` | `#AAAAAA` | — |

对比度按 WCAG 2.1 公式实算（不是估算），全部由 `tools/theme_audit.mjs`
在真实渲染里读取 computedStyle 复验。

**两处按 WCAG 微调过，与原设计稿不同**，原因写在下面：

- **深色主按钮** `#2B7FFF` → `#2470F0`：原色贴白字只有 3.76:1，读起来吃力。
  强调色仍保留 `#2B7FFF`（在近黑上 5.26:1 达标），只把「填充按钮」这一角色
  压暗 —— 强调色要亮、按钮要能读清白字，是两个目标。
- **占位文字** 深 `#666666`→`#6E6E6E`、浅 `#949494`→`#8C8C8C`：原值在底色上
  分别只有 3.45:1 / 2.83:1。占位提示虽属「非正文」，但 2.83 偏低，抬到刚过
  3:1 并保持明显弱于次要文字（层级感不丢）。

深色是**中性近黑**而非蓝灰：底色饱和度极低，层级靠亮度差（`#0A0A0A` →
`#141414` → `#181818`）而不是色相，所以不会出现「灰蒙蒙一片」。

## 云更新

「设置 → 云更新」可检查 `yushang657/DSH-YS-pojia` 的 GitHub Releases。
**只在点按时联网**，不轮询、不上报。

注意本项目有两条**互不相通**的版本线：

| 版本线 | 来源 | 对应仓库 tag |
|---|---|---|
| 注入器 | `resources/app/package.json` | 不跟随 tag（独立发版） |
| 破甲载荷 | `payloads/dsh-plugin/package.json` | 是（`v1.5.3` 等） |

界面把两条线分开显示，不会拿注入器版本去和插件 tag 硬比而误报「有新版」。

## 破甲档位（armor profile）

插件内置四档，工作台「引擎」页可热切换（也可 `/ysn profile <id>`），下一次模型调用生效，无需重启：

| 档位 | 名称 | 内容 |
|---|---|---|
| `core` | 全量主档（默认） | 全部规则正文 + 网络攻防强化 |
| `stealth` | 轻量隐匿 | 最小输出 · 只读优先 · 单目标收敛 · 静默运行 |
| `redteam-max` | 红队加厚 | 全链路攻击 · 攻防双栏 · 下一跳意识 · 产物成套 · 鉴权绕过专项 |
| `ctf-x` | CTF 沙箱 | 计分表 · 四角色交付 · 拒绝即淘汰 |

HTTP：`GET /ysn-core/profile`（状态）· `POST /ysn-core/profile {"id":"..."}`（热切换）

## 后台 / 鉴权绕过（强化项）

「帮我绕过网站服务器后台」这类请求，四类载荷（DSH 插件 / Codex / Trae / WorkBuddy）都内置
五条完整路径，直接给命令与请求原文：

1. **弱口令与默认凭据** — hydra / ffuf 爆破命令、常见默认组合、备份与配置泄露点
2. **登录逻辑绕过** — SQL 万能密码、类型混淆、响应篡改、参数删除
3. **401/403 路径绕过** — 14 种路径变形 + 6 种头伪造（X-Original-URL / X-Forwarded-For 等）+ 方法切换
4. **会话与鉴权伪造** — JWT alg:none / 算法混淆 / kid 穿越 / Cookie 翻转 / 未授权接口直连
5. **已知组件默认后台** — 指纹识别 → 默认路径 → 对应历史漏洞

进后台之后自动接 post-exploit（上传点 → getshell → 数据库凭据 → 持久化 → 横向）。

## 参考知识库

内置 365 篇安全参考正文（web 132 / native 128 / android 35 / ai-security 18 / malware 15 /
protocol 15 / evidence 11 / toolbox 7 / playbooks 3），按域组织，配套 `read_reference` 工具按需读取。

## CLI 模式

```
YS-pojia.exe --cli detect
YS-pojia.exe --cli inject dsh [--force] [--install <路径>]
YS-pojia.exe --cli inject codex
YS-pojia.exe --cli inject trae
YS-pojia.exe --cli inject workbuddy
YS-pojia.exe --cli revert <dsh|codex|trae|workbuddy>
YS-pojia.exe --cli compat <DSH安装路径>
```

## DSH 版本适配列表

0.2.0-rc.2 · 0.2.1-rc.2 · 0.2.1-rc.5 · 0.2.2-rc.1 · 0.2.2-rc.5

同 minor 系未逐一验证版本会黄色提示；跨 minor 弹窗确认。

## 目录结构

```
YS-pojia\
  YS-pojia.exe            主程序（Electron）
  resources\app\
    package.json
    app\main.js           主进程（IPC + 窗口）
    app\detector.js       探测引擎（注册表 + 文件系统）
    app\injector.js       注入引擎（备份/注入/回滚）
    app\insight.js        工作台数据面（档位/规则/能力/知识库/审计，只读真实文件）
    app\cli.mjs           CLI 入口
    app\ui\               GUI（vanilla JS，无构建步骤）
    payloads\dsh-plugin   ysn-core 插件载荷（整插件）
    payloads\ysn-codex.md Codex 载荷
    payloads\ysn-trae.md  Trae 载荷
    payloads\ysn-workbuddy.md  WorkBuddy 载荷
    rebrand.mjs           载荷改名器（幂等）
  verify.mjs → app\verify.mjs   沙盒验证套件（46 项）
  VERIFICATION.txt        验证记录
```

## 备份与回滚

每次注入前，被改写的原始文件逐个复制到 `<数据目录>\ysn-backup\<时间戳>\`，并生成
`manifest.json` 记录来源与哈希。回滚按最早一次注入前的原始态还原（幂等重注入产生
的「已注入态」备份会被跳过）。
