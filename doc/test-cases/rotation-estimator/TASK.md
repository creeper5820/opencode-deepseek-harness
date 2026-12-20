# 独立视觉旋转角速度估计模块实现任务

在 `rotation_estimator.py` 中实现一个不依赖 ROS 的视觉旋转角速度估计模块：输入连续灰度/彩色图像帧与时间戳，跟踪画面中的静态背景运动，排除被掩码标记的动态目标区域，输出相机三轴视觉旋转角速度及置信度。目录中提供可见测试与合成测试序列生成代码。

## 环境与验证

- 使用共享虚拟环境：`../.venv/bin/python`（已安装 numpy、opencv-python-headless）。
- 运行可见测试：`bash run_tests.sh`。
- 不要修改 `tests/` 下已有测试文件来绕过断言；最终评分会使用不同参数、不同随机种子、噪声、掩码和重置场景。

## 必须实现的 API（`rotation_estimator.py`）

```python
class RotationEstimator:
    def __init__(self): ...
    def configure(self, camera_matrix, distort_coeff=None) -> None: ...
    def update(self, frame, timestamp) -> dict | None: ...
    def update_mask(self, armors=None, lightbars=None) -> None: ...
    def reset(self) -> None: ...
    @property
    def addition(self) -> dict: ...
```

- `configure`：`camera_matrix` 为 3×3 或长度 9 的相机内参（行主序），`distort_coeff` 为可选的 5 个畸变系数。
- `frame`：numpy `uint8` 图像，支持 `(H, W)` 灰度图或 `(H, W, 3)` 彩色图。
- `timestamp`：浮点秒数，单调递增；相邻帧 `dt = timestamp - prev_timestamp`。
- `update` 返回：
  - 首帧、信息不足、帧为空、`dt` 非正或过大时返回 `None`；
  - 否则返回 `{"timestamp", "dt", "yaw_rate", "pitch_rate", "roll_rate", "confidence"}`，
    前五项为浮点数，`confidence` 在 `[0, 1]`。
- `update_mask`：设置动态区域掩码，参数均为可选列表。
  - `armors`：每项为 `{"tl":[x,y], "tr":[x,y], "br":[x,y], "bl":[x,y]}`（全分辨率像素坐标）；
  - `lightbars`：每项为 `{"upper":[x,y], "lower":[x,y]}`；
  - 掩码在后续 `update` 中排除这些区域，调用时不应报错（包括首帧之前）。
- `reset()`：清空历史帧、特征、掩码与 `addition` 状态，使下一帧重新按首帧处理。
- `addition` 返回最近一帧的状态字典：
  `timestamp, dt, valid, tracked_points, inlier_points, feature_points, scale, confidence, tracked_features`，
  其中 `valid` 为布尔值，`tracked_features` 为 `[[x, y], ...]`（原始图像像素坐标）。

## 功能与符号约定

- 特征来自静态背景；画面中的动态目标可以通过 `update_mask` 排除，不应污染背景旋转估计。
- 归一化图像坐标定义：`x = (u - cx) / fx`，`y = (v - cy) / fy`。
- 小角度旋转下，背景点平均归一化位移率为 `dx/dt`、`dy/dt`，要求输出约定为：
  - `yaw_rate = -median(dx/dt)`（画面特征整体向左移动时 yaw_rate 为正）
  - `pitch_rate = +median(dy/dt)`（画面特征整体向下移动时 pitch_rate 为正）
  - `roll_rate` 为图像平面内背景的整体旋转角速度（弧度/秒）
- `confidence` 应随有效跟踪点数量与内点比例变化，在 `[0, 1]` 内。
- 估计应能处理轻微噪声、不同相机内参/帧率/分辨率，并在静态场景下不产生明显漂移。
- 在特征被遮挡、运动模糊或点数不足时，可以返回 `None` 或降低 `confidence`，但不应崩溃或输出 NaN/Inf。

## 可见测试覆盖

可见测试会合成不同旋转角速度、噪声和带动态目标掩码的图像序列，检查：
首帧行为、静态场景接近零、单轴与复合旋转的速率方向和误差、`confidence`/`addition` 字段一致性、掩码生效以及 `reset()` 后重新初始化。
最终评分使用不同随机种子、分辨率、内参、帧率、噪声与掩码位置的额外序列。
