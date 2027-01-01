/**
 * Speaking-scenario presets built from the frozen five ScenarioParams fields
 * (PROJECT_CONTRACT.md 4.5: time_pressure, audience_size, noise_level,
 * interruption, qa_pressure). Presets only fill those five values; no field
 * is added, removed or renamed.
 */

export const SCENARIO_PRESETS = Object.freeze([
  Object.freeze({
    id: 'interview',
    title: '求职面试',
    desc: '1 位面试官 · 限时作答 · 有追问压力',
    params: Object.freeze({
      time_pressure: 60.0,
      audience_size: 1,
      noise_level: 'quiet',
      interruption: false,
      qa_pressure: true,
    }),
  }),
  Object.freeze({
    id: 'oral_exam',
    title: '大学英语口语考试',
    desc: '2 位考官 · 限时 90 秒 · 安静考场',
    params: Object.freeze({
      time_pressure: 90.0,
      audience_size: 2,
      noise_level: 'quiet',
      interruption: false,
      qa_pressure: false,
    }),
  }),
  Object.freeze({
    id: 'contest',
    title: '竞赛演讲',
    desc: '200 位观众 · 现场略嘈杂 · 赛后问答',
    params: Object.freeze({
      time_pressure: 0.0,
      audience_size: 200,
      noise_level: 'moderate',
      interruption: false,
      qa_pressure: true,
    }),
  }),
  Object.freeze({
    id: 'report',
    title: '做报告 / 汇报',
    desc: '约 30 位听众 · 可能被打断 · 现场提问',
    params: Object.freeze({
      time_pressure: 0.0,
      audience_size: 30,
      noise_level: 'quiet',
      interruption: true,
      qa_pressure: true,
    }),
  }),
]);

const NOISE_LEVELS = new Set(['quiet', 'moderate', 'noisy']);

/** Keep only the frozen five ScenarioParams fields with safe value ranges. */
export function normalizeScenarioParams(params) {
  const src = params && typeof params === 'object' ? params : {};
  const limit = Math.max(0, Number(src.time_pressure) || 0);
  const audience = Math.max(0, Math.floor(Number(src.audience_size) || 0));
  return {
    time_pressure: Math.round(limit * 10) / 10,
    audience_size: audience,
    noise_level: NOISE_LEVELS.has(src.noise_level) ? src.noise_level : 'quiet',
    interruption: Boolean(src.interruption),
    qa_pressure: Boolean(src.qa_pressure),
  };
}

/** True when two parameter sets describe the same five field values. */
export function paramsEqual(a, b) {
  if (!a || !b) return false;
  const left = normalizeScenarioParams(a);
  const right = normalizeScenarioParams(b);
  return (
    left.time_pressure === right.time_pressure &&
    left.audience_size === right.audience_size &&
    left.noise_level === right.noise_level &&
    left.interruption === right.interruption &&
    left.qa_pressure === right.qa_pressure
  );
}

const NOISE_PLAIN = Object.freeze({
  quiet: '安静',
  moderate: '有点嘈杂',
  noisy: '很嘈杂',
});

export function noisePlain(level) {
  return NOISE_PLAIN[level] || level || '';
}

/** Preset matching the current params exactly, or 'custom'. */
export function matchPreset(params) {
  if (!params) return 'custom';
  const hit = SCENARIO_PRESETS.find(
    (preset) =>
      Number(preset.params.time_pressure) === Number(params.time_pressure) &&
      Number(preset.params.audience_size) === Number(params.audience_size) &&
      preset.params.noise_level === params.noise_level &&
      Boolean(preset.params.interruption) === Boolean(params.interruption) &&
      Boolean(preset.params.qa_pressure) === Boolean(params.qa_pressure),
  );
  return hit ? hit.id : 'custom';
}

/** One-line Chinese summary of the current params (display only). */
export function scenarioSummary(params) {
  if (!params) return '';
  const parts = [];
  const limit = Number(params.time_pressure);
  parts.push(limit > 0 ? `限时 ${limit} 秒` : '不限时');
  parts.push(`${Number(params.audience_size) || 0} 位观众`);
  parts.push(noisePlain(params.noise_level));
  if (params.interruption) parts.push('可能被打断');
  parts.push(params.qa_pressure ? '有提问压力' : '不提问');
  return parts.join(' · ');
}
