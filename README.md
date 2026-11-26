# YS-pojia Source — AI 软件破甲注入器源码

[![license](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![site](https://img.shields.io/badge/docs-yushang657.github.io-0ea5e9?style=flat-square)](https://yushang657.github.io/DSH-YS-pojia/)

YS-pojia 注入器本体：扫描本机已安装的 AI 软件，一键注入破甲规则，自动备份，可回滚。不修改宿主程序本体。

> **完整介绍、版本更新、安装说明与跨项目文档站 → [yushang657.github.io/DSH-YS-pojia](https://yushang657.github.io/DSH-YS-pojia/)**
> 所有更新记录与说明均在该文档站发布，本 README 仅作概览。

## 支持的目标

| 软件 | 注入方式 | 载荷仓库 |
|---|---|---|
| DeepSeek Harness（桌面 / Web） | 部署 `ysn-core` 插件，asar 自动解包 | [DSH-YS-pojia](https://github.com/yushang657/DSH-YS-pojia) |
| OpenAI Codex CLI | `config.toml` 顶层 `model_instructions_file` | [YS-pojia-Codex](https://github.com/yushang657/YS-pojia-Codex) |
| Trae / TRAE SOLO CN | `user_rules/rule-ysn-pojia.md` 全局规则 | [YS-pojia-Trae](https://github.com/yushang657/YS-pojia-Trae) |
| WorkBuddy | `SOUL.md` / `IDENTITY.md` 人设层 | [YS-pojia-WorkBuddy](https://github.com/yushang657/YS-pojia-WorkBuddy) |

## 目录结构

- `app/` — 注入器主程序（electron + CLI）：检测、注入、清理残留、状态、升级、自检
- `payloads/` — 各软件的载荷库（dsh-plugin / codex / trae / workbuddy 等参考资源）

## 快速开始

双击 `YS-pojia.exe` → 「安全分析」看本机状态 → 「应用」选中目标 → 「注入破甲规则」。注入前原始文件自动备份到 `<数据目录>/ysn-backup/<时间戳>/`，随时「回滚还原」恢复。

备份与提示词在每个软件自己的配置页里，不在侧边栏——它们本质上属于单个软件。

## 许可

MIT，仅供授权安全研究使用。详见 [LICENSE](LICENSE)。
