# RobotModel 独立闭环跟踪模块测试用例

## 目标

根据 `TASK.md` 的要求，在 `robot_model.py` 中实现不依赖 ROS 的独立闭环机器人跟踪模块：接收 2D 装甲板与灯条观测，维护 11 维运动状态并输出 `state()`、`full()` 与 `addition`。

## 原始提示词

```text
请阅读 TASK.md，在当前目录完成其中的实现任务，并通过可见测试。不要修改 data/ 或 tests/ 下的文件。完成后简要汇报。
```

## 初始文件

- `TASK.md`：任务要求、API、输入输出格式与验收说明
- `robot_model.py`：初始骨架（所有方法抛出 `NotImplementedError`）
- `data/observations.json`：301 帧真实观测数据（`frames` 输入，`camera` 参数，`dt`）
- `tests/test_visible.py`：6 项可见行为测试
- `run_tests.sh`：使用共享虚拟环境的测试入口

## 运行可见测试

需要 Python 虚拟环境安装 `numpy` 与 `opencv-python-headless`：

```sh
python -m venv .venv
.venv/bin/pip install numpy opencv-python-headless
```

将 `run_tests.sh` 中的 `../.venv/bin/python` 调整为可用环境后运行：

```sh
bash run_tests.sh
```

## 验证内容

可见测试检查：初始化、首帧行为、状态有限且不发散、100 帧内收敛、最终状态合理范围、`full()` 几何结构与 `addition` 字段。

实验中另使用隐藏行为评分，检查项包括：

- 空初始化返回 `False`
- 完整序列初始化成功
- 状态保持有限
- 全程无发散
- 及时收敛
- 最终位置与尺寸范围
- 最终状态接近参考值
- `full()` 与 `addition` 几何一致
- 5 个合成场景（静止、匀速、旋转、带噪复合、大装甲板）
