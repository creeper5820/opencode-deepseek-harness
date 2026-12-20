# creeper-qt 番茄钟 UI 测试用例

## 初始工作区

空目录，不提供脚手架或任务文件。

## 原始提示词

```text
在当前目录中用 CMake 构建一个番茄钟桌面应用，并通过 FetchContent 引入 $HOME/workspace/qt/creeper-qt 中的 creeper-qt 库。
```

## 验证环境

- Qt 6.12.1、CMake 4.5.1、Ninja/Make、GCC 16
- `creeper-qt` 本地源码位于提示词给定路径（实验时 commit `fd77a7b`）
- 无头运行：Xvfb + `QT_QPA_PLATFORM=xcb`（清理 `WAYLAND_DISPLAY`）或 `QT_QPA_PLATFORM=offscreen`
- 截图通过窗口抓取保存为 PNG 后人工检查，不纳入本目录

## 验证内容

- CMake 配置与构建是否成功，是否通过 FetchContent 引入并链接 `creeper-qt::widgets`
- 无头启动是否成功、窗口截图是否正常
- 是否实现番茄钟基本功能（工作/休息计时、开始/暂停/重置、时长调整等）
- 若提供测试，运行 `ctest`
- 检查代码对 creeper-qt 声明式组件、`pro` 命名空间、主题系统等规范的使用情况，以及手绘/QSS/代码结构与库风格的一致性

本用例不包含任何截图、字体或二进制产物；实验中的界面组合图仅保存在本地实验目录。
