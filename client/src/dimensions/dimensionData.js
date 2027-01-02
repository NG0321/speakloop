/**
 * Dimension picker data ("评析维度选择").
 *
 * Option copy is NOT defined here: each entry reuses labels.js
 * SKILL_PLAIN_NAME verbatim and renders "CODE · name" (same text as before).
 * The codes themselves stay untouched (A2, B1-B7, C1-C4) so they can be passed
 * straight to POST /diagnose as focus_sub_skills and keep mapping to reports.
 */

import { SKILL_PLAIN_NAME } from '../labels.js';

export const DIMENSION_GROUPS = Object.freeze([
  Object.freeze({
    key: 'A',
    title: '开场设计',
    desc: '第一句话怎么抓住听众',
    codes: Object.freeze(['A2']),
  }),
  Object.freeze({
    key: 'B',
    title: '语音表达',
    desc: '发音、重音、停顿、语速、语调与语气',
    codes: Object.freeze(['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7']),
  }),
  Object.freeze({
    key: 'C',
    title: '内容组织',
    desc: '开场钩子、结构条理与观点支撑',
    codes: Object.freeze(['C1', 'C2', 'C3', 'C4']),
  }),
]);

export const DIMENSIONS = Object.freeze(
  DIMENSION_GROUPS.flatMap((group) =>
    group.codes.map((code) =>
      Object.freeze({
        code,
        group: group.key,
        name: SKILL_PLAIN_NAME[code],
        text: `${code} · ${SKILL_PLAIN_NAME[code]}`,
      }),
    ),
  ),
);

export const DIMENSION_CODES = Object.freeze(DIMENSIONS.map((item) => item.code));

// "推荐组合" only pre-checks these existing options; it never adds or edits
// an option. Used as the first-run default as well.
export const RECOMMENDED_CODES = Object.freeze(['A2', 'B3', 'B5', 'B6', 'C2']);

export const DIMENSION_STORAGE_KEY = 'speakloop.dimensions.v1';

/** Unique, valid codes in picker order (A -> B -> C). */
export function normalizeSelected(codes) {
  const wanted = new Set(
    (Array.isArray(codes) ? codes : [])
      .map((code) => String(code || '').trim().toUpperCase())
      .filter(Boolean),
  );
  return DIMENSION_CODES.filter((code) => wanted.has(code));
}

/** First-run default or the last confirmed selection; never returns empty. */
export function readDimensionSelection() {
  try {
    const raw = window.localStorage.getItem(DIMENSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const selected = normalizeSelected(parsed && parsed.selected);
      if (selected.length > 0) return selected;
    }
  } catch (_) {
    /* corrupted or unavailable storage: fall back to the recommended set */
  }
  return [...RECOMMENDED_CODES];
}

export function saveDimensionSelection(codes) {
  const selected = normalizeSelected(codes);
  if (selected.length === 0) return selected;
  try {
    window.localStorage.setItem(
      DIMENSION_STORAGE_KEY,
      JSON.stringify({ selected }),
    );
  } catch (_) {
    /* storage unavailable: the in-memory selection still applies */
  }
  return selected;
}
