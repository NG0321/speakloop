/**
 * DEV-ONLY static fixtures for the report page.
 *
 * These are development fixtures only, injected through an explicit "demo"
 * entry in App.jsx and always labelled on screen. Real runs pass the backend
 * DiagnosisResult verbatim. Field names are copied from PROJECT_CONTRACT.md
 * 4.1-4.7 and backend/app/schemas.py; no field is renamed, added or inferred.
 * OIS text follows contract 5.1/5.2 (three non-empty segments, suggestion
 * contains no forbidden phrase) and the qualified example in
 * docs/diagnosis_field_checklist.md.
 */

const ISO = '2026-01-01T00:00:00Z';

const WORDS = [
  { text: 'Good', start: 0.0, end: 0.4, confidence: 0.98, low_confidence: false },
  { text: 'morning', start: 0.4, end: 1.1, confidence: 0.97, low_confidence: false },
  { text: 'um', start: 1.4, end: 1.9, confidence: 0.62, low_confidence: true },
  { text: 'today', start: 2.4, end: 2.9, confidence: 0.96, low_confidence: false },
  { text: 'I', start: 2.9, end: 3.1, confidence: 0.99, low_confidence: false },
  { text: 'will', start: 3.1, end: 3.4, confidence: 0.97, low_confidence: false },
  { text: 'talk', start: 3.4, end: 3.8, confidence: 0.95, low_confidence: false },
  { text: 'about', start: 3.8, end: 4.1, confidence: 0.96, low_confidence: false },
  { text: 'three', start: 4.1, end: 4.5, confidence: 0.94, low_confidence: false },
  { text: 'steps', start: 4.5, end: 5.0, confidence: 0.93, low_confidence: false },
];

const ITEMS = [
  {
    id: 'diag-0001',
    dimension: 'fluency',
    sub_skill: 'skill-0002',
    time_range: [1.4, 1.9],
    observation: '1.4—1.9 秒出现 1 个填充词 um，主句在它之后继续。',
    impact: '听众要多等 0.5 秒才听到主句谓语，句子推进被切断。',
    suggestion:
      '只在 1.4 秒处停 0.5 秒，再完整说出后面的主句；连续录 2 遍，每遍保留停顿且不出现填充词。',
    evidence_ref: 'audio-ref-0001',
    severity: 'medium',
    scaffold_level_required: 'L2',
  },
  {
    id: 'diag-0002',
    dimension: 'pronunciation',
    sub_skill: 'skill-0001',
    time_range: [4.1, 5.0],
    observation: '4.1—5.0 秒的 three steps 中，steps 词尾辅音未录音，时长不足 0.1 秒。',
    impact: '词尾辅音缺失使 three steps 听起来接近 three step，影响复数信息传达。',
    suggestion:
      '把 steps 的尾音 /s/ 单独延长到 0.15 秒；对着录音逐句跟读 3 遍并回听确认尾音存在。',
    evidence_ref: 'audio-ref-0002',
    severity: 'low',
    scaffold_level_required: 'L1',
  },
  {
    id: 'diag-0003',
    dimension: 'prosody',
    sub_skill: 'skill-0003',
    time_range: [2.4, 5.0],
    observation: '（模板生成）2.4—5.0 秒整句重音落在每个单词上，未形成单一信息焦点。',
    impact: '重音分散，听众难以判断这句话要强调的重点。',
    suggestion:
      '在 today 一词上加一次明显重音，其余单词保持平稳音量；录 2 遍并回听确认只有一个重音峰值。',
    evidence_ref: 'audio-ref-0003',
    severity: 'high',
    scaffold_level_required: 'L4',
  },
];

const SKILL_STATES = [
  {
    skill_id: 'skill-0001',
    mastered: false,
    attempts: 3,
    last_practiced: ISO,
    next_review: '2026-01-03T00:00:00Z',
    status: 'practicing',
    last_score: 0.62,
  },
  {
    skill_id: 'skill-0002',
    mastered: false,
    attempts: 2,
    last_practiced: ISO,
    next_review: '2026-01-02T00:00:00Z',
    status: 'needs_review',
    last_score: 0.55,
  },
  {
    skill_id: 'skill-0003',
    mastered: true,
    attempts: 5,
    last_practiced: ISO,
    next_review: '2026-01-07T00:00:00Z',
    status: 'mastered',
    last_score: 0.91,
  },
];

export const MOCK_DIAGNOSIS_RESULT = {
  session_meta: {
    session_id: 'sess-0001',
    created_at: ISO,
    duration_sec: 5.0,
    scenario: '晨间简短自我介绍',
    anonymized: true,
    anxiety_before: 3,
    anxiety_after: null,
  },
  transcript: {
    full_text: 'Good morning um today I will talk about three steps.',
    words: WORDS,
    language: 'en',
  },
  items: ITEMS,
  skill_states: SKILL_STATES,
  overall_scaffold_level: 'L4',
};

export default MOCK_DIAGNOSIS_RESULT;
