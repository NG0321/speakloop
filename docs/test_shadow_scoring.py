"""Shadowing scoring tests.

Run:
    python docs/test_shadow_scoring.py
"""

from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.pipeline.ois_generator import find_forbidden_phrases, validate_ois_item  # noqa: E402
from app.pipeline.shadow_scoring import (  # noqa: E402
    DIMENSION_ORDER,
    ShadowFeatures,
    ShadowResultEntry,
    ShadowRubric,
    ShadowScoreRequest,
    ShadowSummaryRequest,
    ShadowWeights,
    score_shadow_sentence,
    summarize_shadow,
)
from app.schemas import DiagnosisItem  # noqa: E402

CONTOUR_PITCH = [round(math.sin(i / 23 * math.pi * 2) * 2.2 - i * 0.08, 3) for i in range(24)]
CONTOUR_ENERGY = [round(math.cos(i / 23 * math.pi * 2) * 0.8, 3) for i in range(24)]
CONTOUR_PITCH_FLAT = [0.0] * 24
CONTOUR_ENERGY_FLAT = [0.0] * 24


def make_features(**overrides):
    base = {
        "duration_sec": 4.2,
        "speech_sec": 3.6,
        "active_sec": 3.4,
        "voiced_ratio": 0.72,
        "f0_median_hz": 165.0,
        "pitch_range_st": 7.5,
        "pitch_contour": CONTOUR_PITCH,
        "end_slope_st": -1.6,
        "energy_contour": CONTOUR_ENERGY,
        "energy_dynamics_db": 9.5,
        "hf_ratio": 0.11,
        "centroid_hz": 1750.0,
        "harmonicity": 0.82,
        "pause_ratio": 0.05,
        "max_pause_sec": 0.2,
        "pause_count": 0,
        "syllable_rate": 4.3,
        "word_count": 0,
    }
    base.update(overrides)
    return ShadowFeatures(**base)


class ShadowScoringTests(unittest.TestCase):
    def test_identical_reading_scores_high_and_praises(self):
        features = make_features()
        req = ShadowScoreRequest(
            session_id="sess-0001",
            sentence_index=0,
            mode="audio",
            reference=features,
            user=make_features(),
        )
        res = score_shadow_sentence(req)
        self.assertGreaterEqual(res.total, 0.95)
        self.assertTrue(res.passed)
        self.assertEqual(len(res.items), 1)
        self.assertEqual(res.items[0].severity, "low")
        self.assertTrue(res.gaps == [])
        for dim in res.dimensions:
            self.assertTrue(dim.used)
            self.assertGreaterEqual(dim.score, 0.95)
        # OIS text through shared builder must stay contract-valid and clean.
        for item in res.items:
            self.assertEqual(validate_ois_item(item), [])
            self.assertEqual(find_forbidden_phrases(item.suggestion), [])

    def test_poor_reading_lowers_total_and_emits_gap_items(self):
        ref = make_features()
        user = make_features(
            active_sec=2.2,
            speech_sec=3.2,
            pitch_range_st=2.0,
            pitch_contour=CONTOUR_PITCH_FLAT,
            end_slope_st=0.9,
            energy_contour=CONTOUR_ENERGY_FLAT,
            hf_ratio=0.03,
            centroid_hz=800.0,
            harmonicity=0.42,
            pause_ratio=0.34,
            max_pause_sec=1.1,
            pause_count=3,
            syllable_rate=2.4,
        )
        res = score_shadow_sentence(
            ShadowScoreRequest(
                session_id="sess-0001",
                sentence_index=1,
                mode="audio",
                reference=ref,
                user=user,
            )
        )
        self.assertLess(res.total, 0.6)
        self.assertFalse(res.passed)
        self.assertGreaterEqual(len(res.gaps), 3)
        self.assertGreaterEqual(len(res.items), 1)
        self.assertLessEqual(len(res.items), 2)
        for item in res.items:
            parsed = DiagnosisItem.model_validate(item.model_dump())
            self.assertEqual(validate_ois_item(parsed), [])
            self.assertEqual(find_forbidden_phrases(item.suggestion), [])
            self.assertIn(item.dimension, {"pronunciation", "fluency", "prosody", "content"})

    def test_custom_weights_change_total(self):
        ref = make_features()
        user = make_features(
            active_sec=2.2,
            speech_sec=3.2,
            pitch_range_st=2.0,
            pitch_contour=CONTOUR_PITCH_FLAT,
            end_slope_st=0.9,
            energy_contour=CONTOUR_ENERGY_FLAT,
            hf_ratio=0.03,
            centroid_hz=800.0,
            harmonicity=0.42,
            pause_ratio=0.34,
            max_pause_sec=1.1,
            pause_count=3,
            syllable_rate=2.4,
        )
        base = score_shadow_sentence(
            ShadowScoreRequest(
                session_id="sess-0001",
                sentence_index=0,
                mode="audio",
                reference=ref,
                user=user,
            )
        )
        weakest = min(base.dimensions, key=lambda d: d.score)
        strongest = max(base.dimensions, key=lambda d: d.score)
        weights = {key: 1.0 for key in DIMENSION_ORDER}
        weights[weakest.key] = 5.0
        heavy_weak = score_shadow_sentence(
            ShadowScoreRequest(
                session_id="sess-0001",
                sentence_index=0,
                mode="audio",
                reference=ref,
                user=user,
                rubric=ShadowRubric(weights=ShadowWeights(**weights), pass_score=0.8),
            )
        )
        weights = {key: 1.0 for key in DIMENSION_ORDER}
        weights[strongest.key] = 5.0
        heavy_strong = score_shadow_sentence(
            ShadowScoreRequest(
                session_id="sess-0001",
                sentence_index=0,
                mode="audio",
                reference=ref,
                user=user,
                rubric=ShadowRubric(weights=ShadowWeights(**weights), pass_score=0.4),
            )
        )
        self.assertLess(heavy_weak.total, base.total)
        self.assertGreater(heavy_strong.total, base.total)
        self.assertEqual(heavy_weak.pass_score, 0.8)
        self.assertEqual(heavy_strong.pass_score, 0.4)
        self.assertFalse(heavy_weak.passed)
        self.assertTrue(heavy_strong.passed)

    def test_zero_weight_disables_dimension(self):
        ref = make_features()
        res = score_shadow_sentence(
            ShadowScoreRequest(
                session_id="sess-0001",
                sentence_index=0,
                mode="audio",
                reference=ref,
                user=make_features(),
                rubric=ShadowRubric(
                    weights=ShadowWeights(intonation=0.0), pass_score=0.7
                ),
            )
        )
        intonation = next(d for d in res.dimensions if d.key == "intonation")
        self.assertFalse(intonation.used)
        self.assertEqual(intonation.weight, 0.0)

    def test_text_mode_skips_intonation_and_uses_word_count(self):
        user = make_features(word_count=12, active_sec=5.2, pause_ratio=0.08, max_pause_sec=0.25)
        res = score_shadow_sentence(
            ShadowScoreRequest(
                session_id="sess-0001",
                sentence_index=0,
                mode="text",
                sentence_text="This is one shadowed sentence for testing.",
                user=user,
            )
        )
        intonation = next(d for d in res.dimensions if d.key == "intonation")
        self.assertFalse(intonation.used)
        self.assertEqual(res.mode, "text")
        self.assertGreaterEqual(res.total, 0.6)
        for item in res.items:
            self.assertEqual(find_forbidden_phrases(item.suggestion), [])
            self.assertEqual(validate_ois_item(item), [])

    def test_text_mode_only_weighting_intonation_falls_back(self):
        user = make_features(word_count=10, active_sec=4.5)
        res = score_shadow_sentence(
            ShadowScoreRequest(
                session_id="sess-0001",
                sentence_index=0,
                mode="text",
                user=user,
                rubric=ShadowRubric(
                    weights=ShadowWeights(
                        intonation=1.0, pronunciation=0.0, rhythm=0.0, fluency=0.0, completeness=0.0
                    )
                ),
            )
        )
        used = [d for d in res.dimensions if d.used]
        self.assertEqual(len(used), 4)
        self.assertGreater(res.total, 0.4)

    def test_summary_aggregates_and_stays_clean(self):
        summary = summarize_shadow(
            ShadowSummaryRequest(
                session_id="sess-0001",
                results=[
                    ShadowResultEntry(
                        sentence_index=0,
                        total=0.82,
                        passed=True,
                        dimensions={
                            "intonation": 0.62,
                            "pronunciation": 0.85,
                            "rhythm": 0.80,
                            "fluency": 0.92,
                            "completeness": 0.95,
                        },
                    ),
                    ShadowResultEntry(
                        sentence_index=1,
                        total=0.58,
                        passed=False,
                        dimensions={
                            "intonation": 0.45,
                            "pronunciation": 0.66,
                            "rhythm": 0.60,
                            "fluency": 0.70,
                            "completeness": 0.72,
                        },
                    ),
                    ShadowResultEntry(
                        sentence_index=2,
                        total=0.74,
                        passed=True,
                        mode="text",
                        dimensions={
                            "pronunciation": 0.78,
                            "rhythm": 0.70,
                            "fluency": 0.76,
                            "completeness": 0.75,
                        },
                    ),
                ],
            )
        )
        self.assertEqual(summary.sentences_practiced, 3)
        self.assertEqual(summary.sentences_passed, 2)
        self.assertAlmostEqual(summary.average_total, round((0.82 + 0.58 + 0.74) / 3, 4), places=4)
        self.assertEqual(summary.strongest, "completeness")
        self.assertEqual(summary.weakest, "intonation")
        self.assertIn("一共练了 3 句", summary.summary)
        self.assertIn("文稿模式", summary.summary)
        self.assertGreaterEqual(len(summary.next_steps), 2)
        self.assertEqual(len(summary.items), 1)
        for item in summary.items:
            self.assertEqual(validate_ois_item(item), [])
            self.assertEqual(find_forbidden_phrases(item.suggestion), [])
        self.assertEqual(find_forbidden_phrases(summary.summary), [])

    def test_every_generated_suggestion_is_clean_across_modes(self):
        ref = make_features()
        weak_users = {
            "intonation": make_features(pitch_contour=CONTOUR_PITCH_FLAT, pitch_range_st=1.0, end_slope_st=1.2),
            "pronunciation": make_features(hf_ratio=0.02, centroid_hz=700.0, harmonicity=0.35),
            "rhythm": make_features(active_sec=1.8, syllable_rate=2.0, energy_contour=CONTOUR_ENERGY_FLAT),
            "fluency": make_features(pause_ratio=0.4, max_pause_sec=1.5, pause_count=4),
            "completeness": make_features(active_sec=1.0),
        }
        for key, user in weak_users.items():
            for mode, reference in (("audio", ref), ("text", None)):
                if key == "intonation" and mode == "text":
                    continue
                res = score_shadow_sentence(
                    ShadowScoreRequest(
                        session_id="sess-0001",
                        sentence_index=2,
                        mode=mode,
                        reference=reference,
                        user=user,
                    )
                )
                for item in res.items:
                    self.assertEqual(validate_ois_item(item), [], f"{key}/{mode}")
                    self.assertEqual(
                        find_forbidden_phrases(item.suggestion), [], f"{key}/{mode}"
                    )
                for gap in res.gaps:
                    self.assertEqual(find_forbidden_phrases(gap), [], f"{key}/{mode}")

    def test_validation_rejects_bad_input(self):
        with self.assertRaises(Exception):
            ShadowWeights(
                intonation=0.0, pronunciation=0.0, rhythm=0.0, fluency=0.0, completeness=0.0
            )
        with self.assertRaises(Exception):
            make_features(pitch_contour=[0.1] * 4)  # shorter than 8 points
        with self.assertRaises(Exception):
            ShadowRubric(pass_score=1.2)
        with self.assertRaises(Exception):
            ShadowFeatures(**{**make_features().model_dump(), "pitch_contour": [float("nan")] * 24})


if __name__ == "__main__":
    unittest.main(verbosity=2)
