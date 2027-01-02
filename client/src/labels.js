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
  B6: '语调起伏：别用一个调子从头读到尾',
  B7: '语气表达：结尾上扬或收沉要有意为之',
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
  'skill-visual-face': '正对镜头：让镜头拍到你的正脸',
  'skill-evidence-0001': '有效发声与完整朗读：先开口读完一遍',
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

// Severity enum (low / medium / high) -> plain-language priority meaning.
export const SEVERITY_PLAIN = Object.freeze({
  low: { short: '低', desc: '小问题，有空再改。' },
  medium: { short: '中', desc: '值得改，建议按建议练一练。' },
  high: { short: '高', desc: '优先改，对听众的影响最大。' },
});

/** One-line explainer shown near severity badges. */
export const SEVERITY_EXPLAINER =
  '颜色对应严重程度：红色 = 高（优先改，对听众影响最大）；橙色 = 中（值得改）；绿色 = 低（小问题，有空再改）。卡片左边的色条和右上角徽章用这套颜色；左上角问题类别标签用的是另一套类别颜色，不代表轻重。';

/** "中 · medium" style display text for a severity value. */
export function severityText(severity) {
  const info = SEVERITY_PLAIN[severity];
  return info ? `${info.short} · ${severity}` : severity || '';
}

/** Search keyword used by the example-video library shortcuts. */
export const SKILL_VIDEO_KEYWORD = Object.freeze({
  A2: '英语演讲 开场白 钩子 技巧',
  C1: '英语演讲 开场 吸引听众 技巧',
  C2: '英语演讲 结构 条理 连接词',
  C3: '英语演讲 举例 论证 技巧',
  C4: '英语演讲 简洁 表达 技巧',
  C5: '英语演讲稿 朗读 跟读 示范',
  B1: '英语 发音 最小对立对 think sink 示范',
  B2: '英语 句子重音 朗读 示范',
  B3: '英语 朗读 停顿 节奏 示范',
  B4: '英语口语 减少 um uh 填充词 技巧',
  B5: '英语 朗读 语速 稳定 示范',
  B6: '英语 朗读 语调 起伏 示范',
  B7: '英语 演讲 语气 表达 示范',
  'skill-evidence-0001': '英语 朗读 完整 读完 示范',
  'skill-visual-face': '英语演讲 面对镜头 正脸 示范',
  'skill-0002': '英语口语 减少 um uh 填充词 技巧',
  'skill-0004': '英语 演讲稿 要点 朗读 示范',
  'skill-content-0001': '英语 演讲稿 要点 朗读 示范',
  'skill-visual-gaze': '英语演讲 眼神交流 注视镜头 示范',
  'skill-visual-gesture': '英语演讲 手势 肢体语言 示范',
  'skill-visual-expression': '英语演讲 表情管理 微笑 示范',
});

export function skillVideoKeyword(code) {
  if (!code) return '英语演讲 示范';
  const key = String(code).trim();
  return SKILL_VIDEO_KEYWORD[key] || `英语演讲 ${skillPlainName(key) || key} 示范`;
}
