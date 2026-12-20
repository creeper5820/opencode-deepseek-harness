"""Standalone closed-loop robot tracker model.

Implement the API and behavior described in TASK.md.
"""
from __future__ import annotations

STATE_NAMES = [
    "x",
    "y",
    "z",
    "vx",
    "vy",
    "vz",
    "rotation_angle",
    "rotation_speed",
    "radius_forward",
    "radius_lateral",
    "height_lateral",
]


class RobotModel:
    def __init__(self, config: dict | None = None):
        raise NotImplementedError

    def update_camera(self, matrix, coeff) -> None:
        raise NotImplementedError

    def update_transform(self, t, R) -> None:
        raise NotImplementedError

    def init(self, armors) -> bool:
        raise NotImplementedError

    def predict(self, dt: float) -> None:
        raise NotImplementedError

    def correct(self, armors, lightbars) -> None:
        raise NotImplementedError

    def converge(self) -> bool:
        raise NotImplementedError

    def diverged(self) -> bool:
        raise NotImplementedError

    def state(self) -> dict:
        raise NotImplementedError

    def full(self) -> list[dict]:
        raise NotImplementedError

    @property
    def addition(self) -> dict:
        raise NotImplementedError
