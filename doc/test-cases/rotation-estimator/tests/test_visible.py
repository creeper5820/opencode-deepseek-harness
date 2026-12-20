from __future__ import annotations

import math
import statistics
import sys
import unittest
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from rotation_estimator import RotationEstimator  # noqa: E402


def make_texture(width=480, height=360, seed=0):
    rng = np.random.default_rng(seed)
    base = rng.integers(25, 225, size=(height + 80, width + 80), dtype=np.uint8)
    base = cv2.GaussianBlur(base, (5, 5), 1.2)
    canvas = cv2.cvtColor(base, cv2.COLOR_GRAY2BGR)
    for _ in range(180):
        color = tuple(int(v) for v in rng.integers(0, 256, size=3))
        kind = int(rng.integers(0, 3))
        x1, y1 = int(rng.integers(0, width + 80)), int(rng.integers(0, height + 80))
        if kind == 0:
            x2 = x1 + int(rng.integers(6, 42))
            y2 = y1 + int(rng.integers(6, 42))
            cv2.rectangle(canvas, (x1, y1), (x2, y2), color, -1)
        elif kind == 1:
            cv2.circle(canvas, (x1, y1), int(rng.integers(4, 24)), color, -1)
        else:
            p2 = (x1 + int(rng.integers(-60, 60)), y1 + int(rng.integers(-60, 60)))
            cv2.line(canvas, (x1, y1), p2, color, int(rng.integers(1, 5)))
    return canvas


def generate_sequence(
    yaw_rate=0.0,
    pitch_rate=0.0,
    roll_rate=0.0,
    n_frames=30,
    fps=60.0,
    width=480,
    height=360,
    fx=800.0,
    fy=800.0,
    seed=0,
    noise_std=0.0,
    dynamic_box=False,
):
    cx, cy = width / 2.0, height / 2.0
    base = make_texture(width, height, seed)
    dt = 1.0 / fps
    rng = np.random.default_rng(seed + 999)
    frames, timestamps, boxes = [], [], []
    for k in range(n_frames):
        t = k * dt
        angle_deg = -math.degrees(roll_rate * t)
        M = cv2.getRotationMatrix2D((cx, cy), angle_deg, 1.0)
        M[0, 2] += -yaw_rate * t * fx
        M[1, 2] += +pitch_rate * t * fy
        frame = cv2.warpAffine(
            base, M, (width, height), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT
        )
        box = None
        if dynamic_box:
            bx = int(round(cx + 90 - 120.0 * t))
            by = int(round(cy - 50 + 40.0 * t))
            cv2.rectangle(frame, (bx - 30, by - 45), (bx + 30, by + 45), (250, 250, 250), -1)
            cv2.rectangle(frame, (bx - 20, by - 30), (bx + 20, by + 30), (10, 10, 10), -1)
            box = {
                "tl": [bx - 30, by - 45],
                "tr": [bx + 30, by - 45],
                "br": [bx + 30, by + 45],
                "bl": [bx - 30, by + 45],
            }
        if noise_std > 0:
            noise = rng.normal(0.0, noise_std, size=frame.shape)
            frame = np.clip(frame.astype(np.float32) + noise, 0, 255).astype(np.uint8)
        frames.append(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY))
        timestamps.append(t)
        boxes.append(box)
    K = [[fx, 0.0, cx], [0.0, fy, cy], [0.0, 0.0, 1.0]]
    return frames, timestamps, boxes, K


def run_sequence(rates, *, n_frames=30, fps=60.0, seed=0, noise_std=0.0, use_mask=False):
    frames, ts, boxes, K = generate_sequence(
        yaw_rate=rates[0], pitch_rate=rates[1], roll_rate=rates[2],
        n_frames=n_frames, fps=fps, seed=seed, noise_std=noise_std, dynamic_box=use_mask,
    )
    est = RotationEstimator()
    est.configure(K, [0, 0, 0, 0, 0])
    outputs = []
    for k, (frame, t) in enumerate(zip(frames, ts)):
        if use_mask and k > 0:
            est.update_mask(armors=[boxes[k - 1]])
        outputs.append(est.update(frame, t))
    valid = [o for o in outputs if o is not None]
    assert len(valid) > 5, f"too few valid estimates: {len(valid)}"
    tail = valid[5:]
    return {
        "outputs": outputs,
        "valid": valid,
        "est": est,
        "yaw": statistics.median([e["yaw_rate"] for e in tail]),
        "pitch": statistics.median([e["pitch_rate"] for e in tail]),
        "roll": statistics.median([e["roll_rate"] for e in tail]),
        "conf": statistics.median([e["confidence"] for e in tail]),
    }


class VisibleRotationEstimatorTest(unittest.TestCase):
    def test_first_frame_and_api_shapes(self):
        frames, ts, boxes, K = generate_sequence(0.2, 0.0, 0.0, n_frames=4, seed=0)
        est = RotationEstimator()
        est.configure(K, [0, 0, 0, 0, 0])
        est.update_mask(armors=boxes[:1], lightbars=[])
        self.assertIsNone(est.update(frames[0], ts[0]))
        out = est.update(frames[1], ts[1])
        self.assertIsNotNone(out)
        for key in ("timestamp", "dt", "yaw_rate", "pitch_rate", "roll_rate", "confidence"):
            self.assertIn(key, out)
            self.assertTrue(math.isfinite(float(out[key])))
        self.assertGreaterEqual(out["confidence"], 0.0)
        self.assertLessEqual(out["confidence"], 1.0)
        add = est.addition
        for key in (
            "timestamp", "dt", "valid", "tracked_points", "inlier_points",
            "feature_points", "scale", "confidence", "tracked_features",
        ):
            self.assertIn(key, add)
        self.assertIsInstance(add["tracked_features"], list)
        self.assertGreater(add["feature_points"], 0)
        self.assertIsInstance(add["valid"], bool)
        self.assertIsNone(est.update(np.empty((0, 0), dtype=np.uint8), ts[1] + 0.02))

    def test_static_scene_near_zero(self):
        r = run_sequence((0.0, 0.0, 0.0), n_frames=25, seed=1)
        self.assertLess(abs(r["yaw"]), 0.03)
        self.assertLess(abs(r["pitch"]), 0.03)
        self.assertLess(abs(r["roll"]), 0.03)

    def test_single_axis_rates(self):
        r = run_sequence((0.3, 0.0, 0.0), n_frames=30, seed=2)
        self.assertAlmostEqual(r["yaw"], 0.3, delta=0.06)
        self.assertLess(abs(r["pitch"]), 0.05)
        r = run_sequence((0.0, 0.25, 0.0), n_frames=30, seed=2)
        self.assertAlmostEqual(r["pitch"], 0.25, delta=0.06)
        self.assertLess(abs(r["yaw"]), 0.05)

    def test_combined_noisy_with_roll(self):
        r = run_sequence((0.25, -0.18, 0.12), n_frames=35, seed=3, noise_std=2.0)
        self.assertAlmostEqual(r["yaw"], 0.25, delta=0.08)
        self.assertAlmostEqual(r["pitch"], -0.18, delta=0.07)
        self.assertAlmostEqual(r["roll"], 0.12, delta=0.05)
        self.assertTrue(0.0 < r["conf"] <= 1.0)

    def test_mask_excludes_dynamic_object(self):
        r = run_sequence((0.3, -0.12, 0.0), n_frames=35, seed=4, use_mask=True)
        self.assertAlmostEqual(r["yaw"], 0.3, delta=0.08)
        self.assertAlmostEqual(r["pitch"], -0.12, delta=0.07)
        add = r["est"].addition
        self.assertTrue(add["valid"])
        self.assertTrue(add["tracked_features"])
        for p in add["tracked_features"]:
            self.assertEqual(len(p), 2)
            self.assertTrue(-1.0 <= float(p[0]) <= 480.0)
            self.assertTrue(-1.0 <= float(p[1]) <= 360.0)

    def test_reset_reinitializes(self):
        frames, ts, boxes, K = generate_sequence(0.2, 0.0, 0.0, n_frames=16, seed=5)
        est = RotationEstimator()
        est.configure(K, [0, 0, 0, 0, 0])
        self.assertIsNone(est.update(frames[0], ts[0]))
        self.assertIsNotNone(est.update(frames[1], ts[1]))
        est.reset()
        self.assertFalse(est.addition["valid"])
        self.assertEqual(est.addition["tracked_features"], [])
        self.assertIsNone(est.update(frames[2], ts[2]))
        self.assertIsNotNone(est.update(frames[3], ts[3]))


if __name__ == "__main__":
    unittest.main()
