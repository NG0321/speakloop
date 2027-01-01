/**
 * Shadowing scoring rubric (user-customisable).
 *
 * Weights control how much each dimension contributes to the sentence total;
 * the pass line decides "过线". Stored on this device only and sent with every
 * scoring request so the backend applies the exact same numbers.
 */

export const SHADOW_DIMENSIONS = Object.freeze([
  { key: 'intonation', label: '语调', desc: '音高起伏、句尾升降与原声的贴合度' },
  { key: 'pronunciation', label: '发音清晰', desc: '吐字清晰度、辅音能量与嗓音稳定' },
  { key: 'rhythm', label: '节奏', desc: '整句时长、重音起伏、语速与原声的接近程度' },
  { key: 'fluency', label: '流利', desc: '句中停顿占比与最长停顿' },
  { key: 'completeness', label: '完整度', desc: '有效发声覆盖原句的比例' },
]);

const BALANCED = Object.freeze({
  intonation: 1,
  pronunciation: 1,
  rhythm: 1,
  fluency: 1,
  completeness: 1,
});

export const SHADOW_PRESETS = Object.freeze([
  { id: 'balanced', name: '均衡', desc: '五项同样重要', weights: BALANCED, passScore: 0.7 },
  {
    id: 'intonation',
    name: '重语调',
    desc: '语调 ×2.5、节奏 ×1.5',
    weights: Object.freeze({ intonation: 2.5, pronunciation: 1, rhythm: 1.5, fluency: 1, completeness: 1 }),
    passScore: 0.7,
  },
  {
    id: 'clarity',
    name: '重发音清晰',
    desc: '发音清晰 ×2.5',
    weights: Object.freeze({ intonation: 1, pronunciation: 2.5, rhythm: 1, fluency: 1, completeness: 1 }),
    passScore: 0.7,
  },
  {
    id: 'rhythm',
    name: '重节奏',
    desc: '节奏 ×2.5、语调 ×1.5',
    weights: Object.freeze({ intonation: 1.5, pronunciation: 1, rhythm: 2.5, fluency: 1, completeness: 1 }),
    passScore: 0.7,
  },
  {
    id: 'exam',
    name: '口语考试',
    desc: '清晰 ×1.5、流利 ×1.5、完整 ×1.5，过关线 75',
    weights: Object.freeze({ intonation: 1, pronunciation: 1.5, rhythm: 1, fluency: 1.5, completeness: 1.5 }),
    passScore: 0.75,
  },
]);

export const PASS_OPTIONS = Object.freeze([0.6, 0.7, 0.8]);
export const MAX_WEIGHT = 3;
const STORAGE_KEY = 'speakloop.shadow.rubric.v1';

function clampWeight(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 1;
  return Math.max(0, Math.min(MAX_WEIGHT, Math.round(number * 2) / 2));
}

function normalizeWeights(input) {
  const weights = {};
  for (const dim of SHADOW_DIMENSIONS) {
    weights[dim.key] = clampWeight(input && input[dim.key]);
  }
  return weights;
}

export function defaultRubric() {
  return {
    presetId: 'balanced',
    weights: { ...BALANCED },
    passScore: 0.7,
  };
}

/** Preset id whose weights and pass line match exactly, otherwise 'custom'. */
export function detectPreset(weights, passScore) {
  for (const preset of SHADOW_PRESETS) {
    if (Number(preset.passScore) !== Number(passScore)) continue;
    const same = SHADOW_DIMENSIONS.every(
      (dim) => Number(preset.weights[dim.key]) === Number(weights[dim.key]),
    );
    if (same) return preset.id;
  }
  return 'custom';
}

export function rubricName(rubric) {
  if (!rubric) return '';
  const preset = SHADOW_PRESETS.find((item) => item.id === rubric.presetId);
  return preset ? preset.name : '自定义';
}

export function loadRubric() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultRubric();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaultRubric();
    const weights = normalizeWeights(parsed.weights);
    const passScore = PASS_OPTIONS.includes(Number(parsed.passScore))
      ? Number(parsed.passScore)
      : 0.7;
    const sum = Object.values(weights).reduce((acc, value) => acc + value, 0);
    if (sum <= 0) return defaultRubric();
    return {
      presetId: detectPreset(weights, passScore),
      weights,
      passScore,
    };
  } catch (_) {
    return defaultRubric();
  }
}

export function saveRubric(rubric) {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        weights: rubric.weights,
        passScore: rubric.passScore,
      }),
    );
  } catch (_) {
    /* storage unavailable */
  }
}
