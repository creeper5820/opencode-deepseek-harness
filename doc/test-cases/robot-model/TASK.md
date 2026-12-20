# 独立闭环机器人跟踪模块实现任务

在 `robot_model.py` 中实现一个不依赖 ROS 的独立闭环跟踪模块，用于根据连续的 2D 装甲板与灯条观测，
估计一个带 4 块装甲板的旋转机器人的运动状态，并在每一步输出预测的装甲板角点与 3D 位姿。
目录中提供了一段真实视频观测序列及可见测试。

## 环境与验证

- 使用共享虚拟环境：`../.venv/bin/python`（已安装 numpy、opencv-python-headless）。
- 运行可见测试：`bash run_tests.sh`。
- 不要修改 `data/observations.json` 或测试；最终评分会使用更长的观测序列和额外边界检查。

## 必须实现的 API（`robot_model.py`）

```python
class RobotModel:
    def __init__(self, config: dict | None = None): ...
    def update_camera(self, matrix, coeff) -> None: ...
    def update_transform(self, t, R) -> None: ...
    def init(self, armors) -> bool: ...
    def predict(self, dt: float) -> None: ...
    def correct(self, armors, lightbars) -> None: ...
    def converge(self) -> bool: ...
    def diverged(self) -> bool: ...
    def state(self) -> dict: ...
    def full(self) -> list[dict]: ...
    @property
    def addition(self) -> dict: ...
```

- `matrix`：3×3 行主序相机内参；`coeff`：`[k1, k2, p1, p2, k3]` 畸变系数。
- `update_transform(t, R)`：相机在 odom 系下的位置 `t` 与姿态矩阵 `R`（camera→odom）。
- 观测格式：
  - armor：`{"genre": str, "color": str, "tl": [x,y], "tr": [x,y], "br": [x,y], "bl": [x,y]}`，
    四个角点顺序为左上、右上、右下、左下。
  - lightbar：`{"upper": [x,y], "lower": [x,y]}`（可能附带 genre/color）。
  - `genre` 例如 `INFANTRY_3`、`HERO` 等；`HERO` 使用大装甲板，其余使用小装甲板。
- `state()` 返回 11 个浮点状态量：
  `x, y, z`（机器人中心坐标）、`vx, vy, vz`（速度）、`rotation_angle, rotation_speed`（朝向与角速度）、
  `radius_forward, radius_lateral, height_lateral`（前后/侧向装甲板装配半径、侧向高度偏移）。
- `full()` 返回 4 个装甲板：
  `{"genre","color","id","translation":[x,y,z],"orientation_matrix":[[...]]}`；
  `id` 为 0..3，`orientation_matrix` 为 3×3 旋转矩阵，装甲板局部 X 轴指向机器人中心。
- `addition` 返回 `{"tracked":[{"lightbar_id":int,"point":[x,y]},...], "armors":[4 个 {"genre","color","tl","tr","br","bl"}]}`，
  其中 `armors` 为当前状态下 4 块装甲板的预测角点像素坐标。

## 功能要求

- **观测模型**：机器人有 4 块装甲板，按逆时针 id 0..3 分别位于前、左、后、右四个方向，
  前后安装半径为 `radius_forward`、左右为 `radius_lateral`，侧向两块带 `height_lateral` 高度偏移，
  装甲板有 15° 俯仰安装角；小装甲板宽 0.135 m、大装甲板宽 0.23 m、灯条高 0.056 m。
  相机观测带畸变，需要正确投影和反投影。
- **初始化 `init`**：从观测中选出最可靠的完整装甲板，估计目标初始位置、朝向和尺寸；无有效观测时返回 `False`。
- **预测 `predict(dt)`**：按 `dt` 推进状态与不确定性，并刷新 4 块装甲板及 8 根灯条的预测像素位置与可见性。
- **校正 `correct(armors, lightbars)`**：将当前可见装甲板/灯条观测与预测关联后融合进状态，
  更新 `addition`；只有发生有效融合时才累计一次校正计数。空观测或无法关联时不应破坏当前状态。
- **收敛 `converge()`**：至少完成 10 次有效校正，且位置的横向/纵向不确定性足够小。
- **发散 `diverged()`**：状态出现数值异常或估计值超出合理范围时返回 `True`
  （例如位置、速度、角速度或尺寸明显越界，或出现 NaN/Inf）。
- **稳定性**：在连续观测下应平滑跟踪，能处理单块/两块装甲板交替可见、短暂无观测、噪声与遮挡；
  不应轻易发散或输出 NaN。

## 可见数据与验收

`data/observations.json` 包含：

- `camera`: `K`, `dist`, `t`, `R`；`dt`: 帧间隔；
- `frames`: 每帧的 `{"frame","t","armors":[...],"lightbars":[...]}`。

复现方式：`update_camera/update_transform` 后 `init(frames[0].armors)`，再对每帧 `k>=1`
依次调用 `predict(dt)`、`correct(armors, lightbars)`。

可见测试会检查：初始化成功、在示例序列内收敛且不发散、最终中心位置与尺寸估计在合理范围、
状态量均为有限数、`full()` 与 `addition` 的结构和几何关系自洽。最终评分使用完整序列和额外边界场景。
