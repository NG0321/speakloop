/**
 * DEV-ONLY static fixtures for the P1 visual feature. Not part of the data
 * contract implementation.
 *
 * - Injected ONLY through explicit, labelled demo entries in App.jsx.
 * - Never merged into or used to rewrite a real backend response.
 * - All IDs are anonymous placeholders (sess-0001 / frame-ref-0001).
 * - The diagnosis item is a static literal compliant with contract 5.1/5.2:
 *   complete OIS, checkable impact, executable suggestion, no banned wording.
 * - Drill display fields (focus_description / recommend_reason / skill_label)
 *   are backend-provided read-only extras already rendered by TrainingPage;
 *   this fixture does not define or rename any contract field.
 */

export const DEV_VISUAL_METRICS = Object.freeze({
  eye_contact_ratio: 0.72,
  head_down_ratio: 0.18,
  gesture_activity: 0.41,
  expression_variety: 0.33,
  frames_sampled: 60,
  duration_sec: 12.6,
});

export const DEV_VISUAL_REPORT_RESULT = Object.freeze({
  session_meta: {
    session_id: 'sess-0001',
    created_at: '2026-01-01T00:00:00Z',
    duration_sec: 12.6,
    scenario: 'baseline',
    anonymized: true,
    anxiety_before: 3,
    anxiety_after: null,
  },
  transcript: {
    full_text: 'Good morning. Today I will talk about three small steps.',
    language: 'en',
    words: [],
  },
  items: [
    {
      id: 'diag-0001',
      dimension: 'content',
      sub_skill: 'skill-visual-gaze',
      time_range: [2.4, 3.1],
      observation: '在 2.4—3.1 秒，画面中心区域未检测到稳定的人脸朝向，视线落点偏离镜头。',
      impact: '这一段听众看不到稳定的目光落点，讲到关键句时更难确认你在对着谁说。',
      suggestion: '把视线固定在镜头中心，从 2.4 秒起保持 3 秒后再移开；录 2 遍并回看每遍的视线落点计数。',
      evidence_ref: 'frame-ref-0001',
      severity: 'medium',
      scaffold_level_required: 'L2',
    },
  ],
  skill_states: [],
  overall_scaffold_level: 'L2',
});

export const DEV_VISUAL_DRILLS = Object.freeze([
  {
    id: 'drill-0007',
    name: '镜头视线稳定单句版',
    duration_sec: 45,
    pass_criteria: '单句朗读全程视线落点在镜头中心区域的帧占比不低于 80%。',
    related_sub_skill: 'skill-visual-gaze',
    scaffold_level: 'L2',
    focus_description: '练什么：把视线固定在镜头中心，讲完一整句再移开。',
    recommend_reason: '最近一次视觉指标里 eye_contact_ratio 偏低，优先安排视线稳定练习。',
    skill_label: '视线与镜头',
  },
  {
    id: 'drill-0008',
    name: '手势幅度收敛单句版',
    duration_sec: 60,
    pass_criteria: '关键句内手部关键点位移幅度落在目标区间，且不遮挡画面中心。',
    related_sub_skill: 'skill-visual-gesture',
    scaffold_level: 'L2',
    focus_description: '练什么：只在关键词处抬手一次，其余时间把手收回画面下方。',
    recommend_reason: '历史推荐命中视觉动作维度，安排一次手势幅度收敛练习。',
    skill_label: '手势与姿态',
  },
]);
