/**
 * DEV-ONLY static fixtures for the training page.
 *
 * These are development fixtures only, injected through an explicit "demo"
 * entry in App.jsx and always labelled on screen. Real runs read the four
 * endpoints via src/api/training.js. No OIS text is generated here, no status
 * is inferred, no contract field is renamed or added. Field names are copied
 * verbatim from PROJECT_CONTRACT.md 4.4/4.4.1 and api.md 3-6.
 * DrillUnit values mirror data/micro_drills.json (Member C, read-only config).
 */

const ISO = '2026-01-01T00:00:00Z';

// api.md section 4: DrillUnit has exactly six fields.
const DRILL_UNITS = [
  {
    id: 'drill-0001',
    name: '填充词拦截单句版',
    duration_sec: 60,
    pass_criteria: '重录后该句填充词数为 0，且每条命中都带 time_range。',
    related_sub_skill: 'B4',
    scaffold_level: 'L2',
  },
  {
    id: 'drill-0002',
    name: '最小对立对跟读',
    duration_sec: 45,
    pass_criteria: '完成不少于 5 次跟读尝试，系统记录每次时间戳。',
    related_sub_skill: 'B1',
    scaffold_level: 'L1',
  },
  {
    id: 'drill-0003',
    name: '单句重音标记',
    duration_sec: 60,
    pass_criteria: '选中的重音词与参考重音词一致，且完成 3 遍跟读。',
    related_sub_skill: 'B2',
    scaffold_level: 'L2',
  },
  {
    id: 'drill-0004',
    name: '单句停顿插入',
    duration_sec: 45,
    pass_criteria: '标记处静默时长在 0.3 至 0.8 秒之间，且全句停顿标记不超过 1 处。',
    related_sub_skill: 'B3',
    scaffold_level: 'L2',
  },
  {
    id: 'drill-0005',
    name: '语速稳态单句版',
    duration_sec: 90,
    pass_criteria: '落在目标上下 20% 内的窗口占比不低于 80%。',
    related_sub_skill: 'B5',
    scaffold_level: 'L3',
  },
  {
    id: 'drill-0006',
    name: '钩子填空',
    duration_sec: 30,
    pass_criteria: '空位恰好 1 处，填完后首句总词数不超过 15，完成 2 遍朗读。',
    related_sub_skill: 'A2',
    scaffold_level: 'L2',
  },
];

const DRILL_BY_ID = Object.fromEntries(DRILL_UNITS.map((unit) => [unit.id, unit]));

// api.md section 3: { items: SkillState[] }. Seven fields per item, four statuses.
export const MOCK_SKILLS = {
  items: [
    {
      skill_id: 'B1',
      mastered: false,
      attempts: 0,
      last_practiced: ISO,
      next_review: '2026-01-03T00:00:00Z',
      status: 'not_started',
      last_score: null,
    },
    {
      skill_id: 'B4',
      mastered: false,
      attempts: 3,
      last_practiced: ISO,
      next_review: '2026-01-02T00:00:00Z',
      status: 'practicing',
      last_score: 0.62,
    },
    {
      skill_id: 'B2',
      mastered: true,
      attempts: 5,
      last_practiced: ISO,
      next_review: '2026-01-05T00:00:00Z',
      status: 'mastered',
      last_score: 0.91,
    },
    {
      skill_id: 'B3',
      mastered: false,
      attempts: 4,
      last_practiced: ISO,
      next_review: '2026-01-02T00:00:00Z',
      status: 'needs_review',
      last_score: 0.55,
    },
  ],
};

// Explicit second-read fixture for the D4 before/after comparison. Written out
// as literals: only numeric values differ, status and mastered stay untouched,
// so the client never imitates the backend state machine.
export const MOCK_SKILLS_AFTER = {
  items: [
    {
      skill_id: 'B1',
      mastered: false,
      attempts: 1,
      last_practiced: ISO,
      next_review: '2026-01-03T00:00:00Z',
      status: 'not_started',
      last_score: null,
    },
    {
      skill_id: 'B4',
      mastered: false,
      attempts: 4,
      last_practiced: ISO,
      next_review: '2026-01-02T00:00:00Z',
      status: 'practicing',
      last_score: 0.74,
    },
    {
      skill_id: 'B2',
      mastered: true,
      attempts: 6,
      last_practiced: ISO,
      next_review: '2026-01-05T00:00:00Z',
      status: 'mastered',
      last_score: 0.93,
    },
    {
      skill_id: 'B3',
      mastered: false,
      attempts: 5,
      last_practiced: ISO,
      next_review: '2026-01-02T00:00:00Z',
      status: 'needs_review',
      last_score: 0.58,
    },
  ],
};

// api.md section 4: { items: DrillUnit[] }.
export const MOCK_DRILLS = { items: DRILL_UNITS };

// api.md section 6: exactly four response fields.
// High anxiety (5): integration_task is null, so no full speech task is rendered.
const MOCK_TODAY_HIGH = {
  session_id: 'sess-0001',
  drills: [DRILL_BY_ID['drill-0001'], DRILL_BY_ID['drill-0002'], DRILL_BY_ID['drill-0006']],
  integration_task: null,
  reason: '练习前自评 5 分，今日不安排完整演讲任务，只保留 3 个短微练习。',
};

// Low anxiety comparison fixture: the integration task is present.
const MOCK_TODAY_LOW = {
  session_id: 'sess-0001',
  drills: [DRILL_BY_ID['drill-0003'], DRILL_BY_ID['drill-0004']],
  integration_task: DRILL_BY_ID['drill-0005'],
  reason: '练习前自评 2 分，按复习队列安排 2 个微练习与 1 个整合任务。',
};

// api.md section 5: submit response has exactly five fields.
export const MOCK_SUBMIT_PASSED = {
  session_id: 'sess-0001',
  drill_id: 'drill-0001',
  skill_state: {
    skill_id: 'B4',
    mastered: true,
    attempts: 4,
    last_practiced: ISO,
    next_review: '2026-01-05T00:00:00Z',
    status: 'mastered',
    last_score: 0.86,
  },
  degraded: false,
  reason: '通过本次微练习，技能状态已更新。',
};

export const MOCK_SUBMIT_DEGRADED = {
  session_id: 'sess-0001',
  drill_id: 'drill-0004',
  skill_state: {
    skill_id: 'B3',
    mastered: false,
    attempts: 5,
    last_practiced: ISO,
    next_review: '2026-01-02T00:00:00Z',
    status: 'needs_review',
    last_score: 0.48,
  },
  degraded: true,
  reason: '连续两次未通过，已降一级并安排复习。',
};

// Default demo bundle: high anxiety path, matching the api.md section 6 example.
export const MOCK_TRAINING_DATA = {
  skills: MOCK_SKILLS,
  drills: MOCK_DRILLS,
  today: MOCK_TODAY_HIGH,
};

// Explicit comparison bundle; never selected by guessing anxiety from the UI.
export const MOCK_TRAINING_DATA_LOW = {
  skills: MOCK_SKILLS,
  drills: MOCK_DRILLS,
  today: MOCK_TODAY_LOW,
};
