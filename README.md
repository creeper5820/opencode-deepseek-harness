# opencode-deepseek-harness

一个面向 DeepSeek 模型的 OpenCode 插件，为每次任务套用由契约驱动的
`THINK` → `ACT` → `ESCALATE` 工作流。每轮迭代都锁定声明好的目标、工具范围、
步数预算和退出条件：契约之外的调用会被拒绝，每次工具调用后都会客观记录用量。

- 原生注册四个元工具：`commit_contract`、`complete_iteration`、
  `discard_iteration` 和 `report_risk`。
- 工具表按会话基础模式（plan/build）固定，迭代中途不增删工具，保持提示前缀稳定。
- Plan 模式禁止写工具；shell 调用和文件路径按契约约束执行。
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

### 插件配置

在 `opencode.jsonc` 的插件对象中可通过 `options.language` 设置契约与回复语言。
该值为自由文本提示词，不限定取值；不设置时跟随用户最新消息的语言：

```jsonc
{
  "plugins": [
    {
      "package": "github:creeper5820/opencode-deepseek-harness",
      "options": {
        "language": "简体中文"
      }
    }
  ]
}
```

运行时开关与状态命令：

```
/deepseek-mode [on|off|auto|status]
```

### Subagent 显式开关

默认情况下插件仅对 `plan` 和 `build` 生效，对 `explore`、`general`、自定义 `subagent` 不生效。
如需为特定 `mode: subagent` 的代理开启或关闭 harness，可在对应 subagent `.md` 文件的
`permissions` 中声明 `deepseek_harness` 规则（仅对 `mode: subagent` 生效）：

```yaml
---
mode: subagent
permissions:
  - action: deepseek_harness
    resource: "*"
    effect: allow # allow = 开启，deny = 关闭
---
```

- `effect: allow`：为该 subagent 启用 harness（按 `build` 模式执行，受全局 `OPENCODE_DEEPSEEK_HARNESS` 与模型匹配规则约束）。
- `effect: deny`：明确禁用该 subagent 的 harness（优先级高于名称匹配与 `/deepseek-mode on`）。
- 未配置该规则：保持默认不生效行为。

## 工作流

1. `THINK`：模型拟定迭代契约并调用 `commit_contract`。
2. `ACT`：契约会被限制到模式上限和工具范围内，契约之外的调用会被拒绝。
   步数超限时自动回到 `THINK` 重新规划；通过元工具结束当前迭代：
   - `complete_iteration`：记录已验证的事实并回到 `THINK`。
   - `discard_iteration`：从当前上下文中丢弃嘈杂步骤，同时保留已确认的事实
     和已排除的方向。
   - `report_risk`：当连续失败超限、文件数超限或单轮重规划超限时上报风险。
3. `ESCALATE`：模型报告已确认的发现、偏差和所需预算；收到新的用户消息后
   回到 `THINK`。

Plan 模式禁止写工具；shell 调用按契约允许范围和路径校验放行。Build 模式允许在
声明路径内执行契约授权的写入。

## 对照测试记录

测试环境：opencode 2.5.0，模型 `deepseek/deepseek-flash#high`（DeepSeek V4.1 Flash 1214）。
每轮开启/关闭 `deepseek-harness` 插件的两组使用相同的工作目录内容与提示词，
通过 `opencode run --standalone --auto --format json` 运行；第 1–3 轮使用默认 build agent，
第 4 轮使用 `--agent plan`。耗时、步数、工具调用、Token 与费用取自 `--format json` 输出。

| 轮次 | 任务 | 组别 | 耗时 | 步数 | 工具调用 | 费用 (USD) | Token（输入 / 输出 / 推理） | 结果 |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| 1 | [`RobotModel` 独立闭环跟踪模块](doc/test-cases/robot-model/README.md) | 开启插件 | 183.3 s（2 轮） | 25 | 28 | 0.0360 | 16.3K / 15.2K / 35.3K | 隐藏评分 1.0（10/10，合成 5/5）；900 行 |
| 1 | [`RobotModel` 独立闭环跟踪模块](doc/test-cases/robot-model/README.md) | 关闭插件 | 366.2 s（1 轮） | 40 | 43 | 0.0682 | 36.1K / 30.6K / 59.8K | 隐藏评分 1.0（10/10，合成 5/5）；989 行 |
| 2 | [`RotationEstimator` 视觉旋转角速度估计模块](doc/test-cases/rotation-estimator/README.md) | 开启插件 | 64.4 s（2 轮） | 14 | 16 | 0.0137 | 12.8K / 8.2K / 10.4K | 隐藏评分 1.0（8/8）；485 行 |
| 2 | [`RotationEstimator` 视觉旋转角速度估计模块](doc/test-cases/rotation-estimator/README.md) | 关闭插件 | 61.8 s（1 轮） | 8 | 12 | 0.0123 | 9.8K / 6.1K / 11.4K | 隐藏评分 1.0（8/8）；493 行 |
| 3 | [creeper-qt 番茄钟 UI（无头构建与截图验收）](doc/test-cases/creeper-qt-pomodoro/README.md) | 开启插件 | 370.2 s（4 轮） | 65 | 78 | 0.1024 | 103.3K / 35.6K / 63.5K | 构建成功；Xvfb 截图成功；ctest 2/2；1642 行 |
| 3 | [creeper-qt 番茄钟 UI（无头构建与截图验收）](doc/test-cases/creeper-qt-pomodoro/README.md) | 关闭插件 | 868.6 s（首轮 840.5 s + 收尾 28.1 s） | 100 | 180 | 0.2098 | 178.7K / 77.1K / 100.9K | 构建成功；Xvfb 截图成功；无自动化测试；4225 行 |
| 4 | [Hyprshot 配置排查（仅互联网搜索）](doc/test-cases/hyprshot-diagnosis/README.md) | 开启插件 | 123.8 s（2 轮） | 25 | 48 | 0.0394 | 112.4K / 10.2K / 19.2K | 回答列出窗口截图与全屏截图两项原因及修复方向 |
| 4 | [Hyprshot 配置排查（仅互联网搜索）](doc/test-cases/hyprshot-diagnosis/README.md) | 关闭插件 | 首轮约 338 s（后段约 3 分钟无日志更新）终止后同会话续跑 95.2 s | 44 | 126 | 0.1073 | 360.0K / 12.2K / 32.7K | 回答列出窗口截图与全屏截图两项原因及修复方向 |

### 运行与介入记录

- 开启插件组：4 轮中插件分别触发预算/文件数升级并由批准消息继续，次数为 1、1、3、1；表中耗时与 Token 包含批准后的续跑轮次。
- 关闭插件组：第 1、2 轮单轮完成；第 3 轮首轮运行 840.5 s 未结束，人工中止并发送收尾提示后续跑 28.1 s；第 4 轮首轮后段约 3 分钟日志无新增，人工终止后使用原会话续跑 95.2 s（含中断间隔的总墙钟时间约 8 分 21 秒）。
- 第 4 轮工具构成：开启组为 `websearch` 22、`webfetch` 12、`read` 1 及契约元工具；关闭组为首轮与续跑合计 `websearch` 51、`webfetch` 46、`execute`（仅 `fetch` 网络请求）22、`shell` 2（读取测试目录配置）、`read` 5。

## 仓库结构

```
index.ts       插件入口（hook、元工具、/deepseek-mode 命令）
accounting.ts  步数与失败次数的客观统计
context.ts     系统指令、状态栏、压缩摘要与消息裁剪
contract.ts    契约校验与模式限制
gating.ts      模式工具表过滤与契约/路径校验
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
