"""Evidence-driven diagnosis, speech corpus and script polish tests.

Run:
    python docs/test_evidence_prosody.py

Covers:
  * data/speech_corpus.json: 100 unique entries, 10 styles x 10, valid bands.
  * prosody.analyze_prosody / assess_evidence on synthetic WAV bytes.
  * speech_corpus.evaluate_against_corpus / build_prosody_items: five aspects,
    no banned phrase and no template fallback marker.
  * script_polish.polish_script: filler / wordy cleanup, long-sentence split,
    measured delivery notes.
  * visual_diagnosis face gate: face_visible_ratio < 0.25 -> 请正视摄像头.
  * auto_judge: silence scores 0 and never passes.
  * HTTP routes: silent /diagnose prompt, /drills submit gating, /polish/script.
"""
from __future__ import annotations

import dataclasses
import io
import json
import math
import struct
import sys
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.pipeline.auto_judge import (  # noqa: E402
    compute_metrics,
    judge,
    load_benchmarks,
    select_benchmark,
)
from app.pipeline.ois_generator import find_forbidden_phrases  # noqa: E402
from app.pipeline.prosody import (  # noqa: E402
    PROMPT_FACE,
    PROMPT_RETRY,
    PROMPT_SILENT,
    PROMPT_SPARSE,
    analyze_prosody,
    assess_evidence,
)
from app.pipeline.script_polish import polish_script  # noqa: E402
from app.pipeline.speech_corpus import (  # noqa: E402
    ASPECT_LABELS,
    build_prosody_items,
    corpus_band,
    evaluate_against_corpus,
    infer_style,
    load_corpus,
)
from app.pipeline.visual_diagnosis import diagnose_visual  # noqa: E402

SAMPLE_RATE = 16000
REFERENCE_TEXT = (
    "Good morning everyone. Today I will talk about three small steps that "
    "helped me speak with more confidence in front of a crowd."
)


def _make_wav(segments: list[tuple[float, float]], total_sec: float, freq: float = 180.0) -> bytes:
    """Build a 16 kHz mono 16-bit WAV with tone bursts at the given spans."""
    total = int(total_sec * SAMPLE_RATE)
    samples = [0.0] * total
    for start, end in segments:
        begin = max(0, int(start * SAMPLE_RATE))
        finish = min(total, int(end * SAMPLE_RATE))
        for i in range(begin, finish):
            t = i / SAMPLE_RATE
            # Gentle syllable-like amplitude modulation so peaks are detectable.
            env = 0.55 + 0.45 * math.sin(2 * math.pi * 4.2 * t) * 0.5
            samples[i] = 0.45 * env * math.sin(2 * math.pi * (freq + 18.0 * math.sin(2 * math.pi * 0.7 * t)) * t)
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(SAMPLE_RATE)
        handle.writeframes(b"".join(struct.pack("<h", int(max(-1.0, min(1.0, s)) * 32767)) for s in samples))
    return buffer.getvalue()


SILENT_WAV = _make_wav([], 6.0)
SHORT_WAV = _make_wav([(0.4, 1.6)], 6.5)
SPOKEN_WAV = _make_wav(
    [(0.3, 1.5), (1.85, 3.2), (3.5, 4.9), (5.2, 6.6)],
    7.0,
)


def _no_banned(item) -> bool:
    for text in (item.observation, item.impact, item.suggestion):
        if find_forbidden_phrases(text):
            return False
    return "（模板生成）" not in item.observation


class SpeechCorpusTest(unittest.TestCase):
    def test_corpus_has_100_unique_entries(self):
        entries = load_corpus()
        self.assertEqual(len(entries), 100)
        ids = {entry.id for entry in entries}
        self.assertEqual(len(ids), 100)
        styles = {}
        for entry in entries:
            styles[entry.style] = styles.get(entry.style, 0) + 1
            self.assertGreaterEqual(entry.word_count, 15)
            for key in (
                "target_wpm",
                "pitch_range_st",
                "pitch_std_st",
                "stress_contrast_db",
                "energy_range_db",
                "mean_phrase_sec",
                "pause_rate_per_min",
                "end_rise_ratio",
            ):
                self.assertIn(key, entry.metrics)
            self.assertTrue(entry.delivery_hint)
        self.assertEqual(len(styles), 10)
        self.assertTrue(all(count == 10 for count in styles.values()))

    def test_corpus_band_is_ordered(self):
        corpus = load_corpus()
        low, high, count = corpus_band(corpus, "opening", "target_wpm")
        self.assertGreater(count, 0)
        self.assertLess(low, high)

    def test_infer_style(self):
        self.assertEqual(
            infer_style("Last year I stood backstage with shaking hands and thought I would fail."),
            "story",
        )
        self.assertEqual(infer_style("Imagine standing on a stage with no notes."), "opening")


class ProsodyTest(unittest.TestCase):
    def test_silence_is_detected(self):
        report = analyze_prosody(SILENT_WAV)
        self.assertIsNotNone(report)
        self.assertLess(report.speech_sec, 0.6)
        assessment = assess_evidence(report, REFERENCE_TEXT, 6.0)
        self.assertEqual(assessment.activity, "silent")
        self.assertEqual(assessment.prompt, PROMPT_SILENT)

    def test_short_burst_is_sparse(self):
        report = analyze_prosody(SHORT_WAV)
        self.assertIsNotNone(report)
        assessment = assess_evidence(report, REFERENCE_TEXT, 6.5)
        self.assertEqual(assessment.activity, "sparse")
        self.assertEqual(assessment.prompt, PROMPT_SPARSE)

    def test_full_reading_is_ok_and_measured(self):
        report = analyze_prosody(SPOKEN_WAV)
        self.assertIsNotNone(report)
        self.assertGreater(report.speech_sec, 3.0)
        self.assertGreater(report.syllables, 5)
        self.assertGreater(report.articulation_wpm, 0)
        assessment = assess_evidence(report, REFERENCE_TEXT, 7.0)
        self.assertEqual(assessment.activity, "ok")
        self.assertEqual(assessment.prompt, "")

    def test_non_wav_is_unknown(self):
        self.assertIsNone(analyze_prosody(b"not a wav file"))
        assessment = assess_evidence(None, REFERENCE_TEXT, 5.0)
        self.assertEqual(assessment.activity, "unknown")
        # Unknown takes use the retry prompt at the route layer (or when no
        # WAV could be decoded at all).
        self.assertEqual(assessment.prompt, "")
        self.assertEqual(PROMPT_RETRY, "请重新录制")


class CorpusEvaluationTest(unittest.TestCase):
    def _evaluate(self, **overrides):
        report = analyze_prosody(SPOKEN_WAV)
        self.assertIsNotNone(report)
        return evaluate_against_corpus(
            dataclasses.replace(report, **overrides), REFERENCE_TEXT
        )

    def test_five_aspects_and_no_banned_text(self):
        evaluation = self._evaluate()
        self.assertEqual([a.key for a in evaluation.aspects], ["pace", "intonation", "stress", "tone", "phrasing"])
        for aspect in evaluation.aspects:
            self.assertEqual(aspect.label, ASPECT_LABELS[aspect.key])
            self.assertTrue(aspect.measured_text)
            self.assertTrue(aspect.target_text)
            self.assertTrue(aspect.status_label)
        items = build_prosody_items(evaluation, 7.0)
        self.assertGreater(len(items), 0)
        for item in items:
            self.assertTrue(_no_banned(item), item.observation)

    def test_fast_and_flat_reading_is_flagged(self):
        evaluation = self._evaluate(
            articulation_wpm=320.0,
            speech_rate_wpm=320.0,
            pitch_range_st=2.0,
            stress_contrast_db=2.0,
            end_rise_ratio=0.95,
        )
        items = build_prosody_items(evaluation, 7.0, max_problems=3)
        self.assertEqual(len(items), 3)
        self.assertTrue(all(item.severity in ("high", "medium", "low") for item in items))
        for item in items:
            self.assertTrue(_no_banned(item), item.observation)
            self.assertEqual(list(item.time_range), [0.0, 7.0])

    def test_unpitched_intonation_is_unknown(self):
        evaluation = self._evaluate(pitched=False, pitch_range_st=0.0)
        intonation = evaluation.aspect("intonation")
        self.assertIsNotNone(intonation)
        self.assertEqual(intonation.status, "unknown")


class ScriptPolishTest(unittest.TestCase):
    SCRIPT = (
        "Today I want to talk about public speaking. Basically, in order to make "
        "a good impression on the audience due to the fact that we all feel nervous, "
        "we need to prepare a lot of examples and practice in front of a mirror "
        "because practice helps us remember every key point clearly."
    )

    def test_fillers_wordy_and_split(self):
        result = polish_script(self.SCRIPT)
        stats = result["stats"]
        self.assertGreaterEqual(stats["changed_count"], 1)
        self.assertGreaterEqual(stats["split_count"], 1)
        self.assertGreaterEqual(stats["trim_count"], 3)
        self.assertTrue(stats["weak_opener"])
        first = result["sentences"][0]
        self.assertTrue(first["issues"])
        self.assertTrue(first["actions"])
        self.assertNotIn("Basically", result["full_rewrite"])
        self.assertIn("to make", result["full_rewrite"].lower())
        self.assertNotIn("in order to", result["full_rewrite"].lower())
        self.assertNotIn("a lot of", result["full_rewrite"].lower())
        self.assertTrue(result["summary"])
        self.assertTrue(result["delivery_notes"])
        for sentence in result["sentences"]:
            self.assertIn("original", sentence)
            self.assertIn("revised", sentence)
            self.assertTrue(sentence["stress_words"] or len(sentence["original"].split()) < 4)

    def test_measured_notes_use_real_numbers(self):
        measured = {
            "duration_sec": 9.5,
            "speech_sec": 7.2,
            "articulation_wpm": 310.0,
            "pitch_range_st": 4.2,
            "stress_contrast_db": 4.5,
            "end_rise_ratio": 0.8,
            "mean_phrase_sec": 1.4,
            "pause_rate_per_min": 14.0,
            "f0_median_hz": 180.0,
        }
        result = polish_script(self.SCRIPT, measured=measured)
        notes = "\n".join(result["delivery_notes"])
        self.assertIn("310", notes)
        self.assertIn("语速", notes)

    def test_empty_script_raises(self):
        with self.assertRaises(ValueError):
            polish_script("   ")


class VisualFaceGateTest(unittest.TestCase):
    def test_no_face_prompts_camera(self):
        items = diagnose_visual(
            {
                "face_visible_ratio": 0.0,
                "eye_contact_ratio": 1.0,
                "head_down_ratio": 0.0,
                "gesture_activity": 1.0,
                "expression_variety": 1.0,
                "frames_sampled": 10,
                "duration_sec": 5.0,
                "framing": "half",
            },
            5.0,
        )
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].sub_skill, "skill-visual-face")
        self.assertTrue(items[0].suggestion.startswith(PROMPT_FACE))

    def test_visible_face_keeps_normal_judgement(self):
        items = diagnose_visual(
            {
                "face_visible_ratio": 0.9,
                "eye_contact_ratio": 0.9,
                "head_down_ratio": 0.05,
                "gesture_activity": 0.5,
                "expression_variety": 0.6,
                "frames_sampled": 10,
                "duration_sec": 5.0,
                "framing": "half",
            },
            5.0,
        )
        self.assertEqual(items, [])


class JudgeSilenceTest(unittest.TestCase):
    def test_silence_scores_zero(self):
        prosody = analyze_prosody(SILENT_WAV)
        features = SimpleNamespace(
            duration_sec=6.0,
            words=[],
            asr_available=False,
            fallback_used=False,
            fillers=[],
            pauses=[],
            full_text="",
        )
        metrics = compute_metrics(
            features,
            REFERENCE_TEXT,
            prosody=prosody,
            speech_sec=0.0,
            content_verified=False,
        )
        self.assertEqual(metrics["wpm"], 0.0)
        benchmarks = load_benchmarks()
        verdict = judge(metrics, select_benchmark(benchmarks))
        self.assertFalse(verdict.passed)
        self.assertEqual(verdict.score, 0.0)


class RoutesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from fastapi.testclient import TestClient

        from app.main import app

        cls.client = TestClient(app)

    def _diagnose(self, wav_bytes: bytes, session_id: str, visual: dict | None = None):
        data = {
            "session_id": session_id,
            "reference_text": REFERENCE_TEXT,
            "scenario_params": json.dumps(
                {
                    "time_pressure": 0.0,
                    "audience_size": 0,
                    "noise_level": "quiet",
                    "interruption": False,
                    "qa_pressure": False,
                }
            ),
        }
        if visual is not None:
            data["visual_metrics"] = json.dumps(visual)
        return self.client.post(
            "/diagnose",
            data=data,
            files={"file": ("audio-ref.wav", wav_bytes, "audio/wav")},
        )

    def test_silent_diagnose_and_submit(self):
        session_id = "sess-9001"
        response = self._diagnose(SILENT_WAV, session_id)
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertEqual(payload["transcript"]["full_text"], "")
        self.assertEqual(payload["transcript"]["words"], [])
        self.assertEqual(len(payload["items"]), 1)
        item = payload["items"][0]
        self.assertEqual(item["sub_skill"], "skill-evidence-0001")
        self.assertIn(PROMPT_SILENT, item["suggestion"])
        self.assertEqual(payload["overall_scaffold_level"], "L4")

        submit = self.client.post(
            "/drills/drill-0001/submit",
            json={"session_id": session_id, "auto_judge": True},
        )
        self.assertEqual(submit.status_code, 200, submit.text)
        body = submit.json()
        self.assertFalse(body["passed"])
        self.assertEqual(body["score"], 0.0)
        self.assertEqual(body["prompt"], PROMPT_SILENT)
        self.assertEqual(body["evidence_state"], "silent")

    def test_sparse_diagnose_prompts_continue(self):
        session_id = "sess-9002"
        response = self._diagnose(SHORT_WAV, session_id)
        self.assertEqual(response.status_code, 200, response.text)
        item = response.json()["items"][0]
        self.assertIn(PROMPT_SPARSE, item["suggestion"])
        submit = self.client.post(
            "/drills/drill-0002/submit",
            json={"session_id": session_id, "auto_judge": True},
        )
        body = submit.json()
        self.assertEqual(body["prompt"], PROMPT_SPARSE)
        self.assertFalse(body["passed"])

    def test_spoken_diagnose_returns_prosody_items(self):
        session_id = "sess-9003"
        response = self._diagnose(SPOKEN_WAV, session_id)
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertGreater(len(payload["items"]), 0)
        self.assertTrue(all(item["sub_skill"] != "skill-evidence-0001" for item in payload["items"]))
        submit = self.client.post(
            "/drills/drill-0003/submit",
            json={"session_id": session_id, "auto_judge": True},
        )
        body = submit.json()
        self.assertEqual(body["evidence_state"], "ok")
        self.assertIsNotNone(body["prosody"])
        self.assertEqual(len(body["prosody"]["aspects"]), 5)

    def test_face_gate_through_diagnose(self):
        session_id = "sess-9004"
        response = self._diagnose(
            SPOKEN_WAV,
            session_id,
            visual={
                "face_visible_ratio": 0.0,
                "frames_sampled": 8,
                "duration_sec": 7.0,
                "framing": "half",
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        skills = [item["sub_skill"] for item in response.json()["items"]]
        self.assertIn("skill-visual-face", skills)

    def test_polish_route(self):
        response = self.client.post(
            "/polish/script",
            json={"script": ScriptPolishTest.SCRIPT},
        )
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()
        self.assertTrue(body["summary"])
        self.assertTrue(body["sentences"])
        self.assertTrue(body["full_rewrite"])
        empty = self.client.post("/polish/script", json={"script": ""})
        self.assertEqual(empty.status_code, 422)


if __name__ == "__main__":
    unittest.main(verbosity=2)
