"""Visual benchmark and drill data tests for SpeakLoop P1 (Member C).

Run:
    python docs/test_visual_data.py

The script validates data files only. If
backend/app/pipeline/visual_diagnosis.py is present, it also calls
diagnose_visual; otherwise the real-diagnosis test is reported as skipped and
a placeholder threshold simulation still runs.
"""
from __future__ import annotations

import json
import re
import sys
import unittest
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
BACKEND_DIR = ROOT / "backend"
CONTRACT_PATH = ROOT / "PROJECT_CONTRACT.md"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

REQUIRED_DRILL_FIELDS = {
    "id",
    "name",
    "duration_sec",
    "pass_criteria",
    "related_sub_skill",
    "scaffold_level",
}
EXTENSION_DRILL_FIELDS = {
    "skill_label",
    "focus_description",
    "recommend_tags",
}
ALLOWED_DRILL_FIELDS = REQUIRED_DRILL_FIELDS | EXTENSION_DRILL_FIELDS
VISUAL_BENCHMARK_FIELDS = {
    "version",
    "note",
    "min_eye_contact_ratio",
    "max_head_down_ratio",
    "min_gesture_activity",
    "min_expression_variety",
}
VISUAL_DRILL_SPECS = {
    "drill-0007": {
        "name": "三段定点注视法",
        "duration_sec": 60,
        "related_sub_skill": "skill-visual-gaze",
        "scaffold_level": "L2",
        "required_tags": {"visual", "gaze", "eye_contact"},
    },
    "drill-0008": {
        "name": "要点句配手势",
        "duration_sec": 45,
        "related_sub_skill": "skill-visual-gesture",
        "scaffold_level": "L2",
        "required_tags": {"visual", "gesture", "emphasis"},
    },
    "drill-0009": {
        "name": "表情变化切换练习",
        "duration_sec": 45,
        "related_sub_skill": "skill-visual-expression",
        "scaffold_level": "L2",
        "required_tags": {"visual", "expression"},
    },
}


def load_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def load_banwords() -> list[str]:
    """Read the single banword list from PROJECT_CONTRACT.md section 5.2."""
    text = CONTRACT_PATH.read_text(encoding="utf-8")
    if "### 5.2" not in text or "### 5.3" not in text:
        raise AssertionError("PROJECT_CONTRACT.md section 5.2/5.3 not found")
    section = text.split("### 5.2", 1)[1].split("### 5.3", 1)[0]
    words: list[str] = []
    for line in section.splitlines():
        stripped = line.strip()
        if not stripped.startswith("|") or "---" in stripped:
            continue
        cells = [cell.strip() for cell in stripped.strip("|").split("|")]
        if len(cells) < 2 or cells[0].startswith("类别"):
            continue
        words.extend(
            term.strip() for term in cells[1].split("、") if term.strip()
        )
    if len(words) < 20:
        raise AssertionError("Could not parse the banword list from section 5.2")
    return words


BANWORDS = load_banwords()

_ANON_PATTERNS = {
    "media filename": r"\.(?:wav|mp3|mp4|mov|avi|mkv|webm|m4a|flac)\b",
    "url": r"https?://",
    "email": r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}",
    "local path": r"(?:^|[\s\"'])[A-Za-z]:[\\/]",
    "phone": r"(?<!\d)1[3-9]\d{9}(?!\d)",
}


def assert_no_banwords(text: str, label: str = "text") -> None:
    """Match contract 5.2 'complete word or phrase', not CJK substrings.

    Single-character entries such as 多/少 must not fire inside legitimate
    compounds like 减少 or 不少于 that are frozen in the existing drill data.
    """
    hits: list[str] = []
    for word in BANWORDS:
        if len(word) == 1:
            pattern = rf"(?<![\u4e00-\u9fff]){re.escape(word)}(?![\u4e00-\u9fff])"
            if re.search(pattern, text):
                hits.append(word)
        elif word in text:
            hits.append(word)
    if hits:
        raise AssertionError(f"{label} contains banwords: {hits}")


def assert_anonymous(text: str, label: str = "text") -> None:
    for name, pattern in _ANON_PATTERNS.items():
        if re.search(pattern, text, flags=re.IGNORECASE):
            raise AssertionError(f"{label} failed anonymous check: {name}")


def placeholder_diagnose_visual(
    metrics: dict[str, float], benchmarks: dict[str, Any]
) -> list[dict[str, Any]]:
    """Lightweight stand-in until Member B's visual_diagnosis.py is merged."""
    items: list[dict[str, Any]] = []
    eye = float(metrics.get("eye_contact_ratio", 1.0))
    head = float(metrics.get("head_down_ratio", 0.0))
    gesture = float(metrics.get("gesture_activity", 1.0))

    if eye < float(benchmarks["min_eye_contact_ratio"]):
        items.append(
            {
                "id": "diag-0001",
                "dimension": "content",
                "sub_skill": "skill-visual-gaze",
                "time_range": [0.0, 2.0],
                "observation": (
                    f"Eye contact ratio was {eye:.2f}, "
                    f"below the {benchmarks['min_eye_contact_ratio']:.2f} threshold."
                ),
                "impact": (
                    "Listeners see the speaker look away for most of the clip, "
                    "which weakens perceived focus."
                ),
                "suggestion": (
                    "At 0.0s, hold camera gaze for 2.0 seconds at each of 3 "
                    "marked points, then repeat the clip."
                ),
                "evidence_ref": "frame-ref-0001",
                "severity": "high" if eye < 0.4 else "medium",
                "scaffold_level_required": "L2",
            }
        )
    if head > float(benchmarks["max_head_down_ratio"]):
        items.append(
            {
                "id": "diag-0002",
                "dimension": "content",
                "sub_skill": "skill-visual-gaze",
                "time_range": [1.0, 3.0],
                "observation": (
                    f"Head-down ratio was {head:.2f}, "
                    f"above the {benchmarks['max_head_down_ratio']:.2f} threshold."
                ),
                "impact": (
                    "The audience loses the speaker's facial cues for half of the clip."
                ),
                "suggestion": (
                    "At 1.0s, lift the chin to camera level for 2.0 seconds "
                    "before each key sentence, then repeat the clip."
                ),
                "evidence_ref": "frame-ref-0002",
                "severity": "high" if head > 0.5 else "medium",
                "scaffold_level_required": "L2",
            }
        )
    if gesture < float(benchmarks["min_gesture_activity"]):
        items.append(
            {
                "id": "diag-0003",
                "dimension": "content",
                "sub_skill": "skill-visual-gesture",
                "time_range": [2.0, 4.0],
                "observation": (
                    f"Gesture activity was {gesture:.2f}, "
                    f"below the {benchmarks['min_gesture_activity']:.2f} threshold."
                ),
                "impact": (
                    "Key points have no visible hand cue, so listeners have "
                    "fewer landmarks."
                ),
                "suggestion": (
                    "At 2.0s, place one open-hand gesture on each of 2 key "
                    "points inside the frame, then repeat the clip."
                ),
                "evidence_ref": "frame-ref-0003",
                "severity": "medium",
                "scaffold_level_required": "L2",
            }
        )
    return items


def normalize_visual_items(result: Any) -> list[dict[str, Any]]:
    if isinstance(result, dict):
        items = result.get("items", [])
    else:
        maybe_items = getattr(result, "items", None)
        items = (
            maybe_items
            if maybe_items is not None and not callable(maybe_items)
            else result
        )
    normalized: list[dict[str, Any]] = []
    for item in items or []:
        if hasattr(item, "model_dump"):
            normalized.append(item.model_dump())
        elif isinstance(item, dict):
            normalized.append(item)
        else:
            normalized.append(vars(item))
    return normalized


def call_diagnose_visual(diagnose, metrics, benchmarks):
    attempts = (
        ((metrics, benchmarks), {}),
        ((metrics,), {"benchmarks": benchmarks}),
        ((), {"metrics": metrics, "benchmarks": benchmarks}),
    )
    last_error = None
    for args, kwargs in attempts:
        try:
            result = diagnose(*args, **kwargs)
        except TypeError as exc:
            last_error = exc
            continue
        return normalize_visual_items(result)
    raise AssertionError(f"Unsupported diagnose_visual signature: {last_error}")


class VisualDataTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.benchmarks = load_json(DATA_DIR / "visual_benchmarks.json")
        cls.drills_payload = load_json(DATA_DIR / "micro_drills.json")
        # The backend loader owns a JSON array; keep the old wrapper readable
        # as well so Member C's fixture shape is still accepted by the test.
        cls.drills = (
            cls.drills_payload["items"]
            if isinstance(cls.drills_payload, dict)
            else cls.drills_payload
        )
        cls.drills_by_id = {drill["id"]: drill for drill in cls.drills}

    def test_visual_benchmarks_fields_and_ranges(self) -> None:
        self.assertEqual(set(self.benchmarks), VISUAL_BENCHMARK_FIELDS)
        self.assertTrue(str(self.benchmarks["version"]).strip())
        self.assertTrue(str(self.benchmarks["note"]).strip())
        for key in (
            "min_eye_contact_ratio",
            "max_head_down_ratio",
            "min_gesture_activity",
            "min_expression_variety",
        ):
            value = self.benchmarks[key]
            self.assertIsInstance(value, (int, float))
            self.assertNotIsInstance(value, bool)
            self.assertGreaterEqual(value, 0.0)
            self.assertLessEqual(value, 1.0)
        serialized = json.dumps(self.benchmarks, ensure_ascii=False)
        assert_anonymous(serialized, "visual_benchmarks.json")
        assert_no_banwords(serialized, "visual_benchmarks.json")

    def test_micro_drills_has_nine_valid_units(self) -> None:
        self.assertIsInstance(self.drills, list)
        self.assertEqual(len(self.drills), 9)
        self.assertEqual(
            [drill["id"] for drill in self.drills],
            [f"drill-{index:04d}" for index in range(1, 10)],
        )
        for drill in self.drills:
            self.assertEqual(set(drill), ALLOWED_DRILL_FIELDS)
            self.assertIsInstance(drill["duration_sec"], int)
            self.assertNotIsInstance(drill["duration_sec"], bool)
            self.assertGreater(drill["duration_sec"], 0)
            self.assertIn(drill["scaffold_level"], {"L1", "L2", "L3", "L4"})
            self.assertTrue(str(drill["name"]).strip())
            self.assertTrue(str(drill["pass_criteria"]).strip())
            self.assertTrue(str(drill["related_sub_skill"]).strip())
            self.assertTrue(str(drill["skill_label"]).strip())
            self.assertTrue(str(drill["focus_description"]).strip())
            self.assertIsInstance(drill["recommend_tags"], list)
            self.assertTrue(drill["recommend_tags"])
            self.assertTrue(
                all(
                    isinstance(tag, str) and tag.strip()
                    for tag in drill["recommend_tags"]
                )
            )

    def test_existing_six_are_preserved(self) -> None:
        for index in range(1, 7):
            drill_id = f"drill-{index:04d}"
            self.assertIn(drill_id, self.drills_by_id)
            drill = self.drills_by_id[drill_id]
            self.assertEqual(set(drill), ALLOWED_DRILL_FIELDS)
            self.assertIsInstance(drill["duration_sec"], int)
            self.assertGreater(drill["duration_sec"], 0)
            self.assertIn(drill["scaffold_level"], {"L1", "L2", "L3", "L4"})
            self.assertTrue(str(drill["name"]).strip())
            self.assertTrue(str(drill["pass_criteria"]).strip())
            self.assertTrue(str(drill["related_sub_skill"]).strip())
            self.assertTrue(str(drill["skill_label"]).strip())
            self.assertTrue(str(drill["focus_description"]).strip())
            self.assertIsInstance(drill["recommend_tags"], list)
            self.assertTrue(drill["recommend_tags"])

    def test_visual_drills(self) -> None:
        for drill_id, spec in VISUAL_DRILL_SPECS.items():
            self.assertIn(drill_id, self.drills_by_id)
            drill = self.drills_by_id[drill_id]
            self.assertEqual(drill["name"], spec["name"])
            self.assertIsInstance(drill["duration_sec"], int)
            self.assertEqual(drill["duration_sec"], spec["duration_sec"])
            self.assertEqual(
                drill["related_sub_skill"], spec["related_sub_skill"]
            )
            self.assertEqual(drill["scaffold_level"], spec["scaffold_level"])
            self.assertTrue(str(drill["pass_criteria"]).strip())
            self.assertTrue(str(drill["skill_label"]).strip())
            self.assertTrue(str(drill["focus_description"]).strip())
            self.assertTrue(
                spec["required_tags"].issubset(set(drill["recommend_tags"]))
            )

    def test_expression_drill_0009(self) -> None:
        self.assertIn("drill-0009", self.drills_by_id)
        drill = self.drills_by_id["drill-0009"]
        self.assertEqual(set(drill), ALLOWED_DRILL_FIELDS)
        self.assertEqual(
            drill["related_sub_skill"], "skill-visual-expression"
        )
        self.assertIsInstance(drill["duration_sec"], int)
        self.assertNotIsInstance(drill["duration_sec"], bool)
        self.assertEqual(drill["duration_sec"], 45)
        self.assertIn(drill["scaffold_level"], {"L1", "L2", "L3", "L4"})
        self.assertEqual(drill["scaffold_level"], "L2")
        self.assertEqual(drill["skill_label"], "表情变化")
        self.assertTrue(str(drill["pass_criteria"]).strip())
        self.assertTrue(str(drill["focus_description"]).strip())
        self.assertTrue(
            {"visual", "expression"}.issubset(set(drill["recommend_tags"]))
        )
        self.assertTrue(
            {"expression", "variety"}.issubset(set(drill["recommend_tags"]))
        )

    def test_real_expression_item_and_solution_link(self) -> None:
        module_path = BACKEND_DIR / "app" / "pipeline" / "visual_diagnosis.py"
        if not module_path.exists():
            self.skipTest("visual_diagnosis.py not present")
        import importlib

        module = importlib.import_module("app.pipeline.visual_diagnosis")
        items = module.diagnose_visual(
            {"expression_variety": 0.05}, 12.0
        )
        expressions = [
            item
            for item in items
            if item.sub_skill == "skill-visual-expression"
        ]
        self.assertEqual(len(expressions), 1)
        expression = expressions[0].model_dump()
        self.assertEqual(expression["dimension"], "content")
        for field in ("observation", "impact", "suggestion"):
            assert_no_banwords(str(expression[field]), f"0009 {field}")
        self.assertIn("表情", expression["suggestion"])

        solutions = load_json(DATA_DIR / "solutions.json")
        problem_ids = [p["problem_id"] for p in solutions["problems"]]
        self.assertIn("PROB-011", problem_ids)
        self.assertEqual(len(problem_ids), len(set(problem_ids)))
        for index in range(1, 11):
            self.assertIn(f"PROB-{index:03d}", problem_ids)

    def test_micro_drills_anonymous_and_no_banwords(self) -> None:
        serialized = json.dumps(self.drills_payload, ensure_ascii=False)
        assert_anonymous(serialized, "micro_drills.json")
        for drill in self.drills:
            for field in (
                "name",
                "pass_criteria",
                "skill_label",
                "focus_description",
            ):
                assert_no_banwords(
                    str(drill[field]), f"{drill['id']}.{field}"
                )
            for tag in drill["recommend_tags"]:
                assert_no_banwords(tag, f"{drill['id']}.recommend_tags")

    def _assert_visual_items(self, items: list[dict[str, Any]]) -> None:
        self.assertIsInstance(items, list)
        for item in items:
            for field in ("observation", "impact", "suggestion"):
                self.assertIn(field, item)
                self.assertTrue(str(item[field]).strip())
            time_range = item["time_range"]
            self.assertEqual(len(time_range), 2)
            self.assertGreaterEqual(time_range[0], 0)
            self.assertLessEqual(time_range[0], time_range[1])
            self.assertRegex(item["evidence_ref"], r"^frame-ref-\d{4}$")
            for field in ("observation", "impact", "suggestion"):
                assert_no_banwords(
                    str(item[field]), f"visual item {field}"
                )
            assert_anonymous(
                json.dumps(item, ensure_ascii=False), "visual item"
            )

    def test_placeholder_visual_thresholds(self) -> None:
        low = placeholder_diagnose_visual(
            {
                "eye_contact_ratio": 0.4,
                "head_down_ratio": 0.5,
                "gesture_activity": 0.05,
            },
            self.benchmarks,
        )
        self._assert_visual_items(low)
        self.assertEqual(len(low), 3)
        sub_skills = [item["sub_skill"] for item in low]
        self.assertIn("skill-visual-gaze", sub_skills)
        self.assertIn("skill-visual-gesture", sub_skills)
        self.assertEqual(sub_skills.count("skill-visual-gaze"), 2)

        normal = placeholder_diagnose_visual(
            {
                "eye_contact_ratio": 0.8,
                "head_down_ratio": 0.1,
                "gesture_activity": 0.5,
            },
            self.benchmarks,
        )
        self.assertEqual(normal, [])

        boundary = placeholder_diagnose_visual(
            {
                "eye_contact_ratio": 0.6,
                "head_down_ratio": 0.3,
                "gesture_activity": 0.2,
            },
            self.benchmarks,
        )
        self.assertEqual(boundary, [])

    def test_real_visual_diagnosis_if_present(self) -> None:
        module_path = BACKEND_DIR / "app" / "pipeline" / "visual_diagnosis.py"
        if not module_path.exists():
            self.skipTest(
                "backend/app/pipeline/visual_diagnosis.py not present; "
                "data checks and placeholder simulation still run"
            )
        import importlib

        module = importlib.import_module("app.pipeline.visual_diagnosis")
        diagnose = getattr(module, "diagnose_visual", None)
        self.assertIsNotNone(
            diagnose, "visual_diagnosis.py must expose diagnose_visual"
        )
        low = call_diagnose_visual(
            diagnose,
            {
                "eye_contact_ratio": 0.4,
                "head_down_ratio": 0.5,
                "gesture_activity": 0.05,
            },
            self.benchmarks,
        )
        self._assert_visual_items(low)
        self.assertGreaterEqual(len(low), 2)
        low_text = json.dumps(low, ensure_ascii=False).lower()
        self.assertTrue(
            any(
                token in low_text
                for token in ("gaze", "eye", "head", "眼神", "注视", "低头")
            )
        )
        self.assertTrue(
            any(token in low_text for token in ("gesture", "hand", "手势"))
        )

        normal = call_diagnose_visual(
            diagnose,
            {
                "eye_contact_ratio": 0.8,
                "head_down_ratio": 0.1,
                "gesture_activity": 0.5,
            },
            self.benchmarks,
        )
        self.assertEqual(normal, [])


if __name__ == "__main__":
    loader = unittest.defaultTestLoader.loadTestsFromTestCase(VisualDataTests)
    result = unittest.TextTestRunner(verbosity=2).run(loader)
    sys.exit(0 if result.wasSuccessful() else 1)
