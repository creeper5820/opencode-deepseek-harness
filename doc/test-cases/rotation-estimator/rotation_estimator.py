"""Standalone visual rotation-rate estimator.

Implement the API and behavior described in TASK.md.
"""
from __future__ import annotations


class RotationEstimator:
    def __init__(self):
        raise NotImplementedError

    def configure(self, camera_matrix, distort_coeff=None) -> None:
        raise NotImplementedError

    def update(self, frame, timestamp):
        raise NotImplementedError

    def update_mask(self, armors=None, lightbars=None) -> None:
        raise NotImplementedError

    def reset(self) -> None:
        raise NotImplementedError

    @property
    def addition(self) -> dict:
        raise NotImplementedError
