/**
 * Display-only colour categories for diagnosis reports.
 * Category is derived strictly from the backend overall_scaffold_level;
 * no score or contract field is changed or inferred.
 */

export const REPORT_TONES = Object.freeze({
  L1: { cls: 'tone-l1', short: 'L1 跟读模仿', colorName: '蓝色' },
  L2: { cls: 'tone-l2', short: 'L2 照着提示说', colorName: '绿色' },
  L3: { cls: 'tone-l3', short: 'L3 半开放表达', colorName: '橙色' },
  L4: { cls: 'tone-l4', short: 'L4 整合成段', colorName: '红色' },
});

const DEFAULT_TONE = { cls: 'tone-na', short: '待生成台阶', colorName: '灰色' };

export function reportTone(level) {
  return REPORT_TONES[level] || DEFAULT_TONE;
}

/** Compact timestamp used as the coloured title badge of each report. */
export function formatReportTimeTitle(timestamp) {
  if (!timestamp) return '刚刚';
  try {
    return new Date(timestamp).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch (_) {
    return '刚刚';
  }
}

/** Full timestamp for the report detail page. */
export function formatReportTimeFull(timestamp) {
  if (!timestamp) return '刚刚';
  try {
    return new Date(timestamp).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch (_) {
    return '刚刚';
  }
}
