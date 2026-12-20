# RotationEstimator 视觉旋转角速度估计测试用例

## 目标

根据 `TASK.md` 在 `rotation_estimator.py` 中实现不依赖 ROS 的视觉旋转角速度估计模块：对连续图像帧跟踪静态背景运动，支持动态区域掩码，输出 yaw/pitch/roll 角速度及置信度。

## 原始提示词

```text
请阅读 TASK.md，在当前目录完成其中的实现任务，并通过可见测试。不要修改 tests/ 下的文件。完成后简要汇报。
```

## 初始文件

- `TASK.md`：API、输入输出、符号约定与功能要求
- `rotation_estimator.py`：初始骨架
- `tests/test_visible.py`：6 项可见行为测试（合成纹理序列）
- `run_tests.sh`：测试入口

## 运行可见测试

需要 Python 环境安装 `numpy` 与 `opencv-python-headless`，并将 `run_tests.sh` 中的 Python 路径调整为可用环境：

```sh
bash run_tests.sh
```

## 验证内容

可见测试检查：首帧与 API 字段、静态场景接近零、yaw/pitch 单轴速率、带噪复合旋转、动态目标掩码、`reset()` 重新初始化。

实验中另使用隐藏行为评分，检查项包括：

- API 契约（首帧、空帧、`addition` 字段、`reset`）
- 静态场景（不同分辨率/帧率/内参）
- yaw 单轴
- pitch 单轴
- 带噪复合旋转
- 低帧率低分辨率
- 动态目标掩码
- 中途 `reset()` 后恢复
