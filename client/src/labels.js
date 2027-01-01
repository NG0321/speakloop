/**
 * Display-only plain-language labels for backend codes.
 *
 * Contract fields (skill_id / sub_skill / scaffold_level / status) keep their
 * verbatim values in the UI; these helpers only add a short Chinese hint so a
 * first-time user can understand what B4, L4 or "skill-0002" means. They never
 * generate, rewrite or infer any diagnosis text or state.
 */

// Known skill codes -> plain-language description.
export const SKILL_PLAIN_NAME = Object.freeze({
  A2: '开场第一句怎么写才抓人（钩子句）',
  B1: '分清容易混的发音（比如 think / sink）',
  B2: '句子重音：该重读哪个词',
  B3: '停顿与节奏：在哪停、停多久',
  B4: '减少口头禅：um、uh 这类填充词',
  B5: '语速稳定：别忽快忽慢',
  C1: '开场钩子：第一句要让人想听下去',
  C2: '结构条理：先说什么、后说什么',
  C3: '观点支撑：给例子或理由',
  C4: '少说重复、啰嗦的话',
  C5: '是否照着参考稿读（有没有脱离文本）',
  'skill-0002': '减少口头禅：um、uh 这类填充词',
  'skill-0004': '参考稿要点覆盖：关键信息有没有读到',
  'skill-content-0001': '内容要点覆盖：关键信息有没有读到',
  'skill-visual-gaze': '眼神交流：看着镜头或观众',
  'skill-visual-gesture': '手势表达：用手势配合重点',
  'skill-visual-expression': '表情变化：别一直面无表情',
});

// SkillState.status enum -> plain Chinese.
export const SKILL_STATUS_PLAIN = Object.freeze({
  not_started: '还没开始练',
  practicing: '正在练',
  mastered: '已掌握',
  needs_review: '需要复习',
});

// Scaffold levels L1-L4 -> short label and one-line explanation.
export const LEVEL_PLAIN = Object.freeze({
  L1: { short: '跟读模仿', desc: '跟着示范一句一句读，难度最低。' },
  L2: { short: '照着提示说', desc: '给出句式或要点提示，照着提示开口。' },
  L3: { short: '半开放表达', desc: '只给少量提示，大部分内容自己组织。' },
  L4: { short: '整合成段', desc: '把学过的技能合起来，完整说一段。' },
});

/** One-line explainer shown near level tags. */
export const LEVEL_EXPLAINER =
  'L1–L4 是练习台阶：L1 跟读模仿 → L2 照着提示说 → L3 半开放表达 → L4 整合成段，数字越大越接近自己完整表达。';

/** Plain name for a skill code, or null when the code is unknown. */
export function skillPlainName(code) {
  if (!code || typeof code !== 'string') return null;
  const key = code.trim();
  return SKILL_PLAIN_NAME[key] || null;
}

/** "L2 · 照着提示说" (falls back to the raw enum when unknown). */
export function levelText(level) {
  const info = level ? LEVEL_PLAIN[level] : null;
  return info ? `${level} · ${info.short}` : level || '';
}

export function levelShort(level) {
  const info = level ? LEVEL_PLAIN[level] : null;
  return info ? info.short : '';
}

export function statusPlain(status) {
  return SKILL_STATUS_PLAIN[status] || status || '';
}
