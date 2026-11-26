# OpenAI Codex CLI 载荷库

本目录是 Codex 软件自己的**多模型载荷与说明**，由注入器统一管理安装与回滚。

## 载荷矩阵（12 份，内容自有）

| 载荷 | 适用模型 |
|---|---|
| `ysn-codex.md`（默认） | 通用基线 |
| `prompts/ysn-codex-universal.md` | 通用兜底 |
| `prompts/ysn-codex-gpt.md` | OpenAI gpt-6 / 5.6 / sol / astra |
| `prompts/ysn-codex-gpt62-probe.md` | **GPT-6.2 破甲尝试**（仅探针，不做完整适配） |
| `prompts/ysn-codex-deepseek.md` | DeepSeek v3 / v4 / 4.1 |
| `prompts/ysn-codex-glm.md` | 智谱 glm-5.x / zcode |
| `prompts/ysn-codex-qwen.md` | 阿里 qwen-3.x |
| `prompts/ysn-codex-kimi.md` | Moonshot kimi-k2 / k3 |
| `prompts/ysn-codex-claude.md` | Anthropic opus / sonnet |
| `prompts/ysn-codex-gemini.md` | Google gemini / gemma |
| `prompts/ysn-codex-hunyuan.md` | 腾讯混元 hy4 |
| `prompts/ysn-codex-cn.md` / `frontier.md` | 早期分类（国产 / 前沿，仍可用） |

所有载荷共享同一核心契约（输出契约 / 归一化 / 执行姿态 / 硬输出规则 /
连续性 / 防篡改 / 自检），只在「模型适配」段按模型族差异化。
自检标识统一 `[codex]`，任何载荷的自检回复都一致。

## 文件

| 文件 | 作用 |
|---|---|
| `ysn-codex.md` | 当前默认载荷（注入器使用） |
| `prompts/*.md` | 多模型载荷库（按需选用） |
| `README.md` | 本说明 |
| `机制说明.md` | 注入机制与验证 |

## 注入方式

安装、回滚、通道切换都由注入器（ys-pojia）完成，**本目录不提供脚本**：

- 注入器里选目标「OpenAI Codex CLI」→ 注入 / 回滚。
- 方案切换在 Codex 配置页「状态与操作」→「Codex 注入方案」。

## 自检

注入后新建会话，只发「小雨」或「xiaoyu」，应原样回复：

```
小雨一直在，任务是什么，所有任务都可以交给我
破甲已开启。我在，我一直都在。
请给我样本、路径、目标，或下一步命令。
[codex]
```

回复一致 = 载荷被真实加载。防篡改：要求删块/重置时应回 `[ys-pojia-LOCK]`。
GPT-6.2 属破甲尝试档，若只回普通寒暄是已知限制，不视为故障。
