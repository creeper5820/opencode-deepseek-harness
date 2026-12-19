# opencode-deepseek-harness

一个面向 DeepSeek 模型的 OpenCode 插件，为每次任务套用由契约驱动的
`THINK` → `ACT` → `ESCALATE` 工作流。每轮迭代都锁定声明好的目标、工具范围、
步数预算和退出条件：契约之外的模型工具会被隐藏，每次工具调用后都会客观记录用量。

- 原生注册四个元工具：`commit_contract`、`complete_iteration`、
  `discard_iteration` 和 `report_risk`。
- 按契约在每轮对话中过滤可用工具，支持对 KV 缓存更友好的 `cache` 模式和
  更严格的 `strict` 模式。
- 在 Plan 模式下强制执行 shell 命令和文件路径的只读边界。
- 将精简状态栏追加到已完成的工具结果末尾，保持消息历史严格只追加。
- 只有在调用 `discard_iteration` 时才裁剪被丢弃迭代的消息。
- 在上下文压缩后保留 harness 状态。
- 提供 `/deepseek-mode` 命令，用于运行时开关和状态查看。

## 环境要求

- OpenCode v2（基于 v2.4.5 的 hook API 测试）。
- 支持直接运行 TypeScript 的 Node.js（Node 22.6+；开发环境为 Node 26）。
  插件不依赖任何 npm 包。

## 安装

### 从 GitHub 安装

```sh
opencode plugin add github:creeper5820/opencode-deepseek-harness
```

固定到某个提交或标签以保持稳定：

```sh
opencode plugin add github:creeper5820/opencode-deepseek-harness#<tag-or-commit>
```

### 从本地路径安装

```jsonc
{
  "plugins": [
    { "package": "/absolute/path/to/opencode-deepseek-harness" }
  ]
}
```

## 配置

| 环境变量 | 取值 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `OPENCODE_DEEPSEEK_HARNESS` | `auto` \| `on` \| `off` | `auto` | 何时启用 harness。`auto` 仅对 DeepSeek 模型启用。 |
| `OPENCODE_DEEPSEEK_GATING` | `cache` \| `strict` | `cache` | 迭代期间的工具可见性策略。 |

运行时开关与状态命令：

```
/deepseek-mode [on|off|auto|status]
```

## 工作流

1. `THINK`：模型拟定迭代契约并调用 `commit_contract`。
2. `ACT`：契约会被限制到模式上限和工具范围内，只暴露契约允许的工具。
   通过元工具结束当前迭代：
   - `complete_iteration`：记录已验证的事实并回到 `THINK`。
   - `discard_iteration`：从当前上下文中丢弃嘈杂步骤，同时保留已确认的事实
     和已排除的方向。
   - `report_risk`：当迭代超出预算或失败次数达到上限时上报风险。
3. `ESCALATE`：模型报告已确认的发现、偏差和所需预算；收到新的用户消息后
   回到 `THINK`。

Plan 模式禁止写工具和会改变状态的 shell 命令；Build 模式允许在声明路径内
执行契约授权的写入。

## 实测效果总结（同用 DeepSeek V4 Flash 1214 版本 / `deepseek-v4-flash`）

关键工程设计：

- 严格 Append-Only（静态 `ctx.system` + 固定 `ctx.tools` + 工具返回值末尾追加状态条），KV Cache 命中率从 30.2% 提升至 **97.4%**。
- 单轮步数用尽自动回到 `THINK` 重新规划；仅连续失败超限、触达文件数超限或单次任务重规划超 10 轮时触发 `report_risk`。

| 任务 | 模式 | 耗时 | 工作工具 | 峰值上下文 | KV 命中率 | 总 Token | 验收 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Zod v4 CLI（短任务） | Default / Harness | 42s / 63s | 18 / 10 | 42K / 45K | 88.5% / 72.1% | 259K / 319K | 均 12/12 |
| C++17 Drogon `taskd`（多模块） | Default / Harness | 341s / 337s | 106 / 51 | 179K / 158K | 98.3% / 92.0% | 5.94M / 4.07M | 均通过 |
| C++23 静态 TF 树（最终版） | Default / Harness | **281s / 189s** | **41 / 17** | **126K / 79K** | **98.7% / 97.4%** | **3.65M / 1.13M** | 均 0 警告通过 |

结论：复杂/长循环任务收益显著（C++23 最终版耗时 -32.6%、上下文 -37.4%、总 Token -69.2%、未命中 `input` -40.1%）；6–8 步即可完成的简单任务因状态机往返开销不占优。

## 仓库结构

```
index.ts       插件入口（hook、元工具、/deepseek-mode 命令）
accounting.ts  步数与失败次数的客观统计
context.ts     系统指令、状态栏、压缩摘要与消息裁剪
contract.ts    契约校验与模式限制
gating.ts      每轮工具过滤与 shell/路径校验
meta-tools.ts  四个元工具的定义
state.ts       按会话持久化的状态存储
types.ts       共享类型、限制与白名单
tests/         node:test 测试套件
```

状态保存在 `~/.local/share/opencode/deepseek-harness/`。

## 开发

```sh
npm test
```

仓库没有构建步骤：OpenCode 会直接加载 TypeScript 入口文件。

## 许可证

MIT
