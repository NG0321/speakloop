"""Prompt items built from measured speech evidence, not from the script.

When a take contains no usable voice (or only a tiny amount), the diagnosis
must say so plainly instead of scoring a reference echo. Items stay inside
the contract DiagnosisItem shape and route text through ``build_rule_ois_item``.
"""

from __future__ import annotations

from ..schemas import DiagnosisItem
from .ois_generator import build_rule_ois_item
from .prosody import EvidenceAssessment, PROMPT_RETRY, PROMPT_SILENT, PROMPT_SPARSE

EVIDENCE_SUBSKILL = "skill-evidence-0001"
FACE_SUBSKILL = "skill-visual-face"

_PROMPTS = {
    "silent": PROMPT_SILENT,
    "sparse": PROMPT_SPARSE,
}


def build_audio_evidence_item(
    assessment: EvidenceAssessment,
    duration_sec: float,
    *,
    index: int = 1,
) -> DiagnosisItem:
    """Build one clear prompt item for a silent / sparse / unknown take."""
    end = round(max(0.0, float(duration_sec)), 3)
    speech = max(0.0, assessment.speech_sec)
    ratio = max(0.0, min(1.0, assessment.voiced_ratio))
    if assessment.activity == "silent":
        observation = (
            f"本次录音 {end:.1f} 秒，实测有效发声 {speech:.1f} 秒（占 {ratio:.0%}），"
            "没有检测到可分析的朗读声音。"
        )
        impact = "没有足够的实测声音，系统无法判断语速、语调和朗读内容，本次不计分，也不判定过关。"
        suggestion = (
            "请开始朗诵：点「开始录音」后对着稿子读出第一句，确认声音进入麦克风后继续读到结尾，"
            "再点停止；如果是从相册导入，请确认选中的视频或音频里有朗读声音。"
        )
        severity = "high"
    elif assessment.activity == "sparse":
        observation = (
            f"本次录音 {end:.1f} 秒，实测有效发声 {speech:.1f} 秒（占 {ratio:.0%}），"
            f"只检测到少量发音；按参考稿长度，读完一次大约需要 {assessment.expected_sec:.0f} 秒。"
        )
        impact = "只读了开头时，语速、音高和停顿的统计都会被开头几秒带偏，本次不计分，也不判定过关。"
        suggestion = (
            "请继续发音：这次只读了开头，请把整段稿子读到结尾再点停止；"
            "遇到卡住的词先跳过，读完一遍再回看下面的建议。"
        )
        severity = "medium"
    else:
        observation = (
            f"本次上传的音频（{end:.1f} 秒）无法解析出可测量的波形，且没有语音转写可用于核验实际发声。"
        )
        impact = "缺少实测声音时，系统无法给出语速、语调或内容判定，本次不计分。"
        suggestion = (
            "请重新录制：用软件内的「开始录音」直接录，或在首页用「从相册导入」选择一段语音/视频，"
            "系统会先转成可测量的音频，再按实际发声给出评分。"
        )
        severity = "high"

    prompt = assessment.prompt if assessment.prompt else PROMPT_RETRY
    if assessment.activity == "unknown":
        prompt = PROMPT_RETRY

    item = build_rule_ois_item(
        diagnosis_id=f"diag-{index:04d}",
        dimension="fluency",
        sub_skill=EVIDENCE_SUBSKILL,
        time_range=[0.0, end],
        observation=observation,
        impact=impact,
        suggestion=suggestion,
        evidence_ref=f"audio-ref-{index:04d}",
        severity=severity,  # type: ignore[arg-type]
        scaffold_level_required="L4",
        fallback_original_text="本次录音实测",
        fallback_replacement_text="完整朗读一遍",
        fallback_pass_criterion="整段稿子读完并再次提交",
    )
    _ = prompt
    return item


__all__ = [
    "EVIDENCE_SUBSKILL",
    "FACE_SUBSKILL",
    "build_audio_evidence_item",
]
