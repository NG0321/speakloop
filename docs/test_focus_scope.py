"""Tests for the dimension-picker focus scope (backend/app/pipeline/focus_scope.py).

Run:
    python docs/test_focus_scope.py

Covers:
  * 12 picker codes and their exact option names (must match labels.js).
  * focus_sub_skills parsing (JSON array / comma list / malformed -> ValueError).
  * scope_items: no-op without focus, filters unselected codes, keeps camera and
    evidence items, fills every selected code in picker order.
  * Every supplement item for all 12 codes under weak/strong script and
    ASR-verified/degraded conditions: OIS valid, no banned phrase in any of the
    three fields, no template fallback marker.
  * HTTP: /diagnose honors focus_sub_skills, rejects malformed JSON with 400, and
    leaves the silent evidence prompt untouched.
"""
from __future__ import annotations

import json
import math
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.pipeline.focus_scope import (  # noqa: E402
    CODE_DIMENSION,
    DIMENSION_GROUPS,
    DIMENSION_LABELS,
    DIMENSION_ORDER,
    item_dimension,
    normalize_focus,
    parse_focus_field,
    scope_items,
)
from app.pipeline.ois_generator import (  # noqa: E402
    TEMPLATE_MARKER,
    find_forbidden_phrases,
    validate_ois_item,
)
from app.pipeline.prosody import analyze_prosody  # noqa: E402
from app.pipeline.speech_corpus import (  # noqa: E402
    evaluate_against_corpus,
    split_script_sentences,
)

SAMPLE_RATE = 16000

WEAK_SCRIPT = (
    "Today I want to talk about public speaking. Basically, in order to make a lot of "
    "progress due to the fact that we all feel nervous, we need to practice in front "
    "of a mirror because practice helps us remember every key point clearly and "
    "actually it also helps us feel calm when we stand on a stage in front of "
    "a large audience for the first time."
)
STRONG_SCRIPT = (
    "Imagine standing on a stage with no notes. Last year I froze for ten seconds "
    "before my first sentence. First, I recorded myself every night. For example, "
    "my third recording was 22 percent faster than my first. Finally, I learned to "
    "breathe before I spoke."
)
REFERENCE = (
    "Good morning everyone. Today I want to talk about public speaking. "
    "First, practice in front of a mirror because it helps you remember every key point. "
    "For example, last year I recorded my speech three times. "
    "Finally, breathe before you start."
)


def _make_wav(spans: list[tuple[float, float]], total_sec: float, freq: float = 185.0) -> bytes:
    total = int(total_sec * SAMPLE_RATE)
    samples = [0.0] * total
    for start, end in spans:
        a, b = int(start * SAMPLE_RATE), int(end * SAMPLE_RATE)
        for i in range(a, min(b, total)):
            env = 0.6 + 0.4 * math.sin(2 * math.pi * 3.2 * (i - a) / SAMPLE_RATE)
            value = 0.5 * env * (
                math.sin(2 * math.pi * freq * i / SAMPLE_RATE)
                + 0.45 * math.sin(2 * math.pi * freq * 2 * i / SAMPLE_RATE)
                + 0.2 * math.sin(2 * math.pi * freq * 3 * i / SAMPLE_RATE)
            )
            samples[i] = max(-1.0, min(1.0, value))
    data = b"".join(struct.pack("<h", int(value * 32767)) for value in samples)
    header = (
        b"RIFF"
        + struct.pack("<I", 36 + len(data))
        + b"WAVEfmt "
        + struct.pack("<IHHIIHH", 16, 1, 1, SAMPLE_RATE, SAMPLE_RATE * 2, 2, 16)
        + b"data"
        + struct.pack("<I", len(data))
    )
    return header + data


SPOKEN_WAV = _make_wav(
    [(0.3, 1.4), (1.5, 2.6), (2.8, 3.9), (4.0, 5.2), (5.4, 6.6)], 7.0
)
SILENT_WAV = _make_wav([], 3.0)


class DimensionCatalogTests(unittest.TestCase):
    def test_twelve_codes_and_groups(self):
        self.assertEqual(len(DIMENSION_ORDER), 12)
        self.assertEqual(
            DIMENSION_ORDER,
            ("A2", "B1", "B2", "B3", "B4", "B5", "B6", "B7", "C1", "C2", "C3", "C4"),
        )
        grouped = tuple(code for group in DIMENSION_GROUPS.values() for code in group)
        self.assertEqual(grouped, DIMENSION_ORDER)
        self.assertEqual(set(DIMENSION_LABELS), set(DIMENSION_ORDER))

    def test_option_names_are_verbatim(self):
        self.assertEqual(DIMENSION_LABELS["A2"], "开场第一句怎么写才抓人（钩子句）")
        self.assertEqual(DIMENSION_LABELS["B1"], "分清容易混的发音（比如 think / sink）")
        self.assertEqual(DIMENSION_LABELS["B4"], "减少口头禅：um、uh 这类填充词")
        self.assertEqual(DIMENSION_LABELS["B6"], "语调起伏：别用一个调子从头读到尾")
        self.assertEqual(DIMENSION_LABELS["C2"], "结构条理：先说什么、后说什么")
        self.assertEqual(DIMENSION_LABELS["C4"], "少说重复、啰嗦的话")

    def test_labels_match_client_labels_js(self):
        labels_js = (ROOT / "client" / "src" / "labels.js").read_text(encoding="utf-8")
        for code in DIMENSION_ORDER:
            needle = f"{code}: '{DIMENSION_LABELS[code]}',"
            self.assertIn(needle, labels_js, code)


class FocusParsingTests(unittest.TestCase):
    def test_normalize(self):
        self.assertEqual(normalize_focus(None), [])
        self.assertEqual(normalize_focus("b5,a2,B3"), ["A2", "B3", "B5"])
        self.assertEqual(normalize_focus(["A2", "A2", "ZZ", ""]), ["A2"])
        self.assertEqual(normalize_focus(["C4", "A2"]), ["A2", "C4"])

    def test_parse_field(self):
        self.assertEqual(parse_focus_field(None), [])
        self.assertEqual(parse_focus_field(""), [])
        self.assertEqual(parse_focus_field('["B3", "B5"]'), ["B3", "B5"])
        self.assertEqual(parse_focus_field("B3,B5"), ["B3", "B5"])
        self.assertEqual(parse_focus_field("B3, unknown"), ["B3"])
        with self.assertRaises(ValueError):
            parse_focus_field("[oops")
        with self.assertRaises(ValueError):
            parse_focus_field('{"a": 1}')

    def test_item_dimension_aliases(self):
        class FakeItem:
            def __init__(self, sub_skill: str):
                self.sub_skill = sub_skill

        self.assertEqual(item_dimension(FakeItem("B5")), "B5")
        self.assertEqual(item_dimension(FakeItem("skill-0002")), "B4")
        self.assertIsNone(item_dimension(FakeItem("C5")))
        self.assertIsNone(item_dimension(FakeItem("skill-visual-gaze")))


class SupplementCopyTests(unittest.TestCase):
    def test_all_codes_all_conditions_are_clean(self):
        prosody = analyze_prosody(SPOKEN_WAV)
        self.assertIsNotNone(prosody)
        evaluation = evaluate_against_corpus(prosody, WEAK_SCRIPT)
        cases = []
        for script in (WEAK_SCRIPT, STRONG_SCRIPT):
            evaluation = evaluate_against_corpus(prosody, script)
            for asr_verified in (False, True):
                for evaluation_value in (evaluation, None):
                    cases.append((script, asr_verified, evaluation_value))
        for script, asr_verified, evaluation_value in cases:
            for code in DIMENSION_ORDER:
                items = scope_items(
                    [],
                    [code],
                    reference_text=script,
                    evaluation=evaluation_value,
                    asr_verified=asr_verified,
                    duration_sec=7.0,
                    heard_words=42 if asr_verified else None,
                )
                self.assertEqual(len(items), 1, code)
                item = items[0]
                self.assertEqual(item.sub_skill, code)
                self.assertEqual(item.dimension, CODE_DIMENSION[code])
                self.assertEqual(validate_ois_item(item), [], code)
                label = f"{code} asr={asr_verified} eval={evaluation_value is not None}"
                for field in ("observation", "impact", "suggestion"):
                    text = getattr(item, field)
                    self.assertTrue(text.strip(), label)
                    self.assertEqual(
                        find_forbidden_phrases(text), [], f"{label} {field}: {text}"
                    )
                self.assertNotIn(TEMPLATE_MARKER, item.observation, label)

    def test_supplement_reads_measurement_when_available(self):
        prosody = analyze_prosody(SPOKEN_WAV)
        evaluation = evaluate_against_corpus(prosody, STRONG_SCRIPT)
        item = scope_items(
            [],
            ["B5"],
            reference_text=STRONG_SCRIPT,
            evaluation=evaluation,
            duration_sec=7.0,
        )[0]
        self.assertIn("词/分", item.observation)
        self.assertIn("参考库", item.observation)

    def test_weak_opener_is_reported(self):
        item = scope_items([], ["A2"], reference_text=WEAK_SCRIPT, duration_sec=7.0)[0]
        self.assertIn("套话开头", item.observation)
        self.assertEqual(item.severity, "medium")
        strong = scope_items([], ["A2"], reference_text=STRONG_SCRIPT, duration_sec=7.0)[0]
        self.assertEqual(strong.severity, "low")


class ScopeItemsTests(unittest.TestCase):
    def _items(self, codes: list[str]):
        from app.schemas import DiagnosisItem

        return [
            DiagnosisItem(
                id=f"diag-{index:04d}",
                dimension="content",
                sub_skill=code,
                time_range=[0.0, 7.0],
                observation=f"观察 {code}",
                impact="影响说明。",
                suggestion="把这一句再读 1 遍。",
                evidence_ref=f"audio-ref-{index:04d}",
                severity="medium",
                scaffold_level_required="L2",
            )
            for index, code in enumerate(codes, start=1)
        ]

    def test_no_focus_returns_items_untouched(self):
        items = self._items(["B3", "C5", "skill-visual-gaze"])
        self.assertEqual(scope_items(items, [], reference_text=REFERENCE), items)
        self.assertEqual(scope_items(items, None, reference_text=REFERENCE), items)

    def test_filters_and_fills_in_picker_order(self):
        items = self._items(["B3", "B5", "C5", "skill-visual-gaze", "skill-evidence-0001"])
        scoped = scope_items(
            items,
            ["C2", "B3", "A2"],
            reference_text=REFERENCE,
            duration_sec=7.0,
        )
        codes = [item.sub_skill for item in scoped]
        self.assertEqual(codes[:3], ["A2", "B3", "C2"])
        self.assertIn("skill-visual-gaze", codes)
        self.assertIn("skill-evidence-0001", codes)
        self.assertNotIn("B5", codes)
        self.assertNotIn("C5", codes)
        self.assertEqual(len({item.id for item in scoped}), len(scoped))

    def test_legacy_filler_alias_maps_to_b4(self):
        items = self._items(["skill-0002"])
        kept = scope_items(items, ["B4"], reference_text=REFERENCE, duration_sec=7.0)
        self.assertEqual([item.sub_skill for item in kept], ["skill-0002"])
        dropped = scope_items(items, ["C1"], reference_text=REFERENCE, duration_sec=7.0)
        self.assertEqual([item.sub_skill for item in dropped], ["C1"])


class FocusHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from fastapi.testclient import TestClient
        from app.main import app

        cls.client = TestClient(app)

    def _post(self, focus, session_id: str, audio: bytes = SPOKEN_WAV):
        data = {
            "session_id": session_id,
            "reference_text": REFERENCE,
            "visual_metrics": json.dumps({"face_visible_ratio": 1.0}),
        }
        if focus is not None:
            data["focus_sub_skills"] = (
                focus if isinstance(focus, str) else json.dumps(focus)
            )
        return self.client.post(
            "/diagnose",
            files={"file": ("audio-ref.wav", audio, "audio/wav")},
            data=data,
        )

    def test_focus_limits_report_items(self):
        focus = ["A2", "B3", "B6", "B4", "C1", "C2"]
        response = self._post(focus, "sess-focus-01")
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(
            set(body),
            {"session_meta", "transcript", "items", "skill_states", "overall_scaffold_level"},
        )
        speech_codes = [
            item["sub_skill"]
            for item in body["items"]
            if not item["sub_skill"].startswith("skill-visual-")
        ]
        self.assertEqual(speech_codes, normalize_focus(focus))
        for item in body["items"]:
            self.assertEqual(find_forbidden_phrases(item["suggestion"]), [])
            self.assertNotIn(TEMPLATE_MARKER, item["observation"])

    def test_all_twelve_codes(self):
        response = self._post(DIMENSION_ORDER, "sess-focus-02")
        self.assertEqual(response.status_code, 200)
        codes = [
            item["sub_skill"]
            for item in response.json()["items"]
            if not item["sub_skill"].startswith("skill-visual-")
        ]
        self.assertEqual(codes, list(DIMENSION_ORDER))

    def test_without_focus_unchanged(self):
        response = self._post(None, "sess-focus-03")
        self.assertEqual(response.status_code, 200)
        codes = [item["sub_skill"] for item in response.json()["items"] if item["sub_skill"] != "skill-visual-gaze"]
        self.assertNotEqual(codes, [])
        self.assertNotEqual(codes, list(DIMENSION_ORDER))

    def test_malformed_focus_is_rejected(self):
        response = self._post("[oops", "sess-focus-04")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "INVALID_REQUEST")

    def test_silent_still_only_prompts_even_with_focus(self):
        response = self._post(["B3", "C2"], "sess-focus-05", audio=SILENT_WAV)
        self.assertEqual(response.status_code, 200)
        codes = [item["sub_skill"] for item in response.json()["items"]]
        self.assertIn("skill-evidence-0001", codes)
        self.assertNotIn("B3", codes)
        self.assertNotIn("C2", codes)


class ScriptStatsSanityTests(unittest.TestCase):
    def test_reference_sentences(self):
        self.assertEqual(len(split_script_sentences(WEAK_SCRIPT)), 2)
        self.assertEqual(len(split_script_sentences(REFERENCE)), 5)


if __name__ == "__main__":
    unittest.main(verbosity=2)
