from __future__ import annotations

import json
import math
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from robot_model import RobotModel  # noqa: E402

STATE_KEYS = [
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


class VisibleTrackingTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = json.loads((ROOT / "data" / "observations.json").read_text())
        model = RobotModel()
        cam = cls.fixture["camera"]
        model.update_camera(cam["K"], cam["dist"])
        model.update_transform(cam["t"], cam["R"])
        dt = cls.fixture["dt"]
        frames = cls.fixture["frames"]
        cls.model = model
        cls.frames = frames
        cls.init_ok = model.init(frames[0]["armors"])
        cls.trace = []

        def snap(model):
            return {
                "state": model.state(),
                "converge": model.converge(),
                "diverged": model.diverged(),
                "finite": all(
                    math.isfinite(float(v)) for v in model.state().values()
                ),
            }

        cls.trace.append(snap(model))
        for k in range(1, len(frames)):
            model.predict(dt)
            model.correct(frames[k]["armors"], frames[k]["lightbars"])
            cls.trace.append(snap(model))

    def test_init(self):
        self.assertTrue(self.init_ok)
        self.assertFalse(self.trace[0]["converge"])
        self.assertFalse(self.trace[0]["diverged"])

    def test_trace_is_finite_and_stable(self):
        for idx, item in enumerate(self.trace):
            self.assertTrue(item["finite"], f"non-finite state at frame {idx}")
            self.assertFalse(item["diverged"], f"diverged at frame {idx}")
            self.assertEqual(set(item["state"].keys()), set(STATE_KEYS))

    def test_converges_within_sequence(self):
        first = next((i for i, x in enumerate(self.trace) if x["converge"]), None)
        self.assertIsNotNone(first)
        self.assertLessEqual(first, 100)

    def test_final_state_is_reasonable(self):
        st = self.trace[-1]["state"]
        self.assertGreater(st["x"], 7.5)
        self.assertLess(st["x"], 10.0)
        self.assertLess(abs(st["y"]), 1.0)
        self.assertLess(abs(st["z"]), 1.0)
        self.assertLess(abs(st["vx"]), 2.0)
        self.assertLess(abs(st["vy"]), 2.0)
        self.assertLess(abs(st["rotation_speed"]), 12.0)
        self.assertGreaterEqual(st["radius_forward"], 0.12)
        self.assertLessEqual(st["radius_forward"], 0.38)
        self.assertGreaterEqual(st["radius_lateral"], 0.12)
        self.assertLessEqual(st["radius_lateral"], 0.38)
        self.assertGreaterEqual(st["height_lateral"], -0.2)
        self.assertLessEqual(st["height_lateral"], 0.2)

    def test_full_structure_and_geometry(self):
        st = self.model.state()
        center = np.array([st["x"], st["y"], st["z"]], dtype=float)
        full = self.model.full()
        self.assertEqual(len(full), 4)
        self.assertEqual([a["id"] for a in full], [0, 1, 2, 3])
        for armor in full:
            self.assertEqual(len(armor["translation"]), 3)
            self.assertTrue(all(math.isfinite(v) for v in armor["translation"]))
            R = np.array(armor["orientation_matrix"], dtype=float)
            self.assertEqual(R.shape, (3, 3))
            self.assertTrue(np.all(np.isfinite(R)))
            self.assertLess(np.max(np.abs(R @ R.T - np.eye(3))), 0.05)
            self.assertGreater(np.linalg.det(R), 0.8)
            pos = np.array(armor["translation"], dtype=float)
            dist = np.linalg.norm(pos[:2] - center[:2])
            if armor["id"] in (0, 2):
                self.assertLess(abs(dist - st["radius_forward"]), 0.08)
            else:
                self.assertLess(abs(dist - st["radius_lateral"]), 0.08)
                self.assertLess(abs((pos[2] - center[2]) - st["height_lateral"]), 0.08)

    def test_addition_structure(self):
        addition = self.model.addition
        self.assertIn("tracked", addition)
        self.assertIn("armors", addition)
        self.assertEqual(len(addition["armors"]), 4)
        for armor in addition["armors"]:
            for key in ("tl", "tr", "br", "bl"):
                self.assertEqual(len(armor[key]), 2)
                self.assertTrue(all(math.isfinite(float(v)) for v in armor[key]))
        self.assertGreater(len(addition["tracked"]), 0)
        for item in addition["tracked"]:
            self.assertIn(item["lightbar_id"], range(8))
            self.assertEqual(len(item["point"]), 2)
            self.assertTrue(all(math.isfinite(float(v)) for v in item["point"]))

    def test_empty_initialization(self):
        model = RobotModel()
        self.assertFalse(model.init([]))


if __name__ == "__main__":
    unittest.main()
