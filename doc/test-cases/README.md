# 对照测试用例

本目录保存用于 `对照测试记录` 的文本测试用例。每轮开启/关闭 `deepseek-harness` 插件的两组使用相同的用例初始目录、提示词和模型。

## 测试环境

- opencode 2.5.0
- 模型：`deepseek/deepseek-flash#high`（DeepSeek V4.1 Flash 1214）
- 运行方式：`opencode run --standalone --auto --format json`
- 第 1–3 轮使用默认 build agent；第 4 轮使用 `--agent plan`
- 开启插件组在预算/文件数升级后通过批准消息继续；关闭插件组为原生 opencode 运行

## 用例列表

| 轮次 | 用例 | 目录 | 初始工作区 | 验证内容 |
| --- | --- | --- | --- | --- |
| 1 | `RobotModel` 独立闭环跟踪模块 | [`robot-model/`](robot-model/) | 任务说明、初始骨架、可见测试、真实观测数据 | 构建与可见测试；隐藏行为评分（10 项检查 + 5 个合成闭环场景） |
| 2 | `RotationEstimator` 视觉旋转角速度估计模块 | [`rotation-estimator/`](rotation-estimator/) | 任务说明、初始骨架、可见测试 | 构建与可见测试；隐藏行为评分（8 项检查） |
| 3 | creeper-qt 番茄钟 UI | [`creeper-qt-pomodoro/`](creeper-qt-pomodoro/) | 空目录 | 无头 CMake 构建、Xvfb 启动与截图、自动化测试（若实现）、界面与代码检查 |
| 4 | Hyprshot 配置排查 | [`hyprshot-diagnosis/`](hyprshot-diagnosis/) | 任务说明、未修正配置快照、原版 hyprshot 脚本 | 仅互联网搜索约束下的原因分析与修复建议 |

## 说明

- 本目录仅包含文本文件：Markdown、Python、Shell、Lua、JSON、配置文件和原始脚本。
- 不包含截图、组合图、字体、二进制文件、运行日志或模型生成的实现代码。
- 各轮耗时、Token、费用与结果数据见仓库根目录 [README](../../README.md) 的 `对照测试记录` 章节。
