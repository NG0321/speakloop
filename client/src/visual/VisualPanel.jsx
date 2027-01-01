import { VISUAL_METRIC_KEYS } from './visualMetrics.js';

/**
 * Presentational panel for the optional local camera analysis. Read-only
 * display of aggregated numbers: no verdict, no OIS text, no inference.
 */

const METRIC_LABEL = Object.freeze({
  eye_contact_ratio: '看向镜头占比',
  head_down_ratio: '低头看稿占比',
  gesture_activity: '手势活跃度',
  expression_variety: '表情变化',
  frames_sampled: '采样帧数',
  duration_sec: '分析时长（秒）',
});

function displayValue(key, value) {
  if (key === 'frames_sampled') return String(value);
  if (key === 'duration_sec') return Number(value).toFixed(1);
  return Number(value).toFixed(2);
}

export default function VisualPanel({
  enabled,
  status,
  statusLabel,
  message,
  metrics,
  devInjected,
  onToggle,
  onRetry,
  onInjectDev,
}) {
  return (
    <div className="vp-panel">
      <label className="vp-switch">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => onToggle(event.target.checked)}
        />
        开启摄像头辅助分析
      </label>
      <span className={`vp-status vp-status-${status}`}>{statusLabel}</span>

      {enabled && status === 'running' ? (
        <p className="vp-privacy">画面只在本机处理、不上传；只把百分比数值和取景范围发给后端，小视频仅保存在本机报告里。</p>
      ) : null}

      {message ? <p className="vp-message" role="status">{message}</p> : null}

      {enabled && status === 'degraded' && onRetry ? (
        <button type="button" className="vp-retry" onClick={onRetry}>
          重新申请摄像头权限
        </button>
      ) : null}

      {metrics ? (
        <div className="vp-metrics">
          {VISUAL_METRIC_KEYS.map((key) => (
            <div className="vp-metric" key={key}>
              <span className="vp-metric-label">{METRIC_LABEL[key]}</span>
              <span className="vp-metric-value">
                {displayValue(key, metrics[key])}
              </span>
              <code className="vp-metric-key">{key}</code>
            </div>
          ))}
          <p className="vp-hint">
            以上为本地聚合数值，不代表诊断结论；开启时以 JSON 字符串写入可选字段 visual_metrics。
            {devInjected ? ' 当前为手动注入的演示指标（DEV-ONLY）。' : ''}
          </p>
        </div>
      ) : null}

      {import.meta.env.DEV ? (
      <details className="vp-dev">
        <summary>开发调试入口：手动注入视觉指标（DEV-ONLY）</summary>
        <button type="button" className="vp-dev-btn" disabled={!enabled} onClick={onInjectDev}>
          注入演示指标
        </button>
        <p className="vp-hint">需先打开上方开关；仅用于无摄像头环境演示上传字段，不代替真实本地抽样。</p>
      </details>
      ) : null}
    </div>
  );
}
