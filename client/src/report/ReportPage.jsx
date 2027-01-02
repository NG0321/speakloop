import { useEffect, useRef, useState } from 'react';
import { ArrowLeftIcon, ChevronIcon } from '../components/icons.jsx';
import ConfirmInline from '../components/ConfirmInline.jsx';
import MiniClip from '../visual/MiniClip.jsx';
import PolishPanel from '../components/PolishPanel.jsx';
import { FRAMING_LABEL } from '../visual/visualMetrics.js';
import {
  LEVEL_EXPLAINER,
  LEVEL_PLAIN,
  SEVERITY_PLAIN,
  levelShort,
  levelText,
  severityText,
  skillPlainName,
  statusPlain,
} from '../labels.js';
import { formatReportTimeFull, reportTone } from './reportCategories.js';
import { SCENARIO_PRESETS, matchPreset, scenarioSummary } from '../record/scenarios.js';
import { findCustomScenarioByParams } from '../record/scenarioStore.js';

/**
 * Report page.
 *
 * Pure presentational component: it only reads a DiagnosisResult passed in as
 * `data` and renders it. It never generates, completes, or rewrites any OIS
 * text, never defines the banned-word list, and never infers or reorders
 * contract fields. Items are rendered in the exact order returned by the
 * backend. Degraded items whose observation contains the template marker are
 * shown verbatim (never hidden), together with their L4 scaffold level.
 *
 * Contract: PROJECT_CONTRACT.md 4.3 / 4.7; docs/client_field_map.md section 4.
 */

// Display-only labels; the original enum values are rendered alongside them.
const DIMENSION_LABEL = Object.freeze({
  pronunciation: '发音',
  fluency: '流利度',
  prosody: '韵律',
  content: '内容',
});

const SEVERITY_LABEL = Object.freeze({
  low: '低',
  medium: '中',
  high: '高',
});

const EMPTY_ITEMS_HINT = '未检测到明显的发音或流利度问题，请继续保持！';

/** Build the replay hint. UI text only - never an OIS field. */
export function formatReplayMessage(item) {
  const range = item && Array.isArray(item.time_range) ? item.time_range : [0, 0];
  const start = Number(range[0]);
  const safeStart = Number.isFinite(start) ? start : 0;
  const ref = item && item.evidence_ref ? item.evidence_ref : 'audio-ref-0001';
  return `已定位到 ${safeStart.toFixed(1)} 秒（${ref}），可重听此处。`;
}

function formatSeconds(value) {
  const seconds = Number(value);
  return Number.isFinite(seconds) ? `${seconds.toFixed(1)} 秒` : '未提供';
}

function formatTimeRange(range) {
  if (!Array.isArray(range) || range.length !== 2) return '未提供';
  return `${Number(range[0]).toFixed(1)}—${Number(range[1]).toFixed(1)} 秒`;
}

/**
 * Display-only marker for backend visual items. The tag is derived strictly
 * from sub_skill; OIS text is never generated or changed.
 */
function isVisualItem(item) {
  return Boolean(
    item && typeof item.sub_skill === 'string' && item.sub_skill.startsWith('skill-visual-'),
  );
}

// Reference thresholds mirror data/visual_benchmarks.json for the bar marker
// only; pass/fail is decided by the backend, never by this page.
const VISUAL_METRIC_META = Object.freeze([
  {
    key: 'face_visible_ratio',
    label: '人脸在画面内',
    threshold: 0.25,
    hint: '镜头拍到正脸的时间占比（低于参考线会提示正视摄像头）',
  },
  {
    key: 'eye_contact_ratio',
    label: '看向镜头',
    threshold: 0.6,
    hint: '看向镜头的时间占比',
  },
  {
    key: 'head_down_ratio',
    label: '低头看稿',
    threshold: 0.3,
    hint: '低头看稿的时间占比',
  },
  {
    key: 'gesture_activity',
    label: '手势活跃度',
    threshold: 0.2,
    hint: '手势配合表达的活跃程度',
  },
  {
    key: 'expression_variety',
    label: '表情变化',
    threshold: 0.25,
    hint: '面部表情的起伏程度',
  },
]);

const FRAMING_NOTE_PLAIN = Object.freeze({
  head: '本次画面只拍到头：只评眼神、低头和表情，不评手势。',
  half: '本次画面拍到半身：能看手势，因此手势也计入评价。',
  full: '本次画面拍到全身：能看手势和身体动作，因此手势也计入评价。',
});

/**
 * Collapsible report block. The header row stays visible so the reader sees
 * what is inside at a glance (title + one-line summary) without every section
 * being expanded on first paint.
 */
function FoldSection({ title, summary = '', defaultOpen = false, className = '', children }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`rp-fold${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}>
      <button
        type="button"
        className="rp-fold-head"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="rp-fold-title">{title}</span>
        <span className="rp-fold-summary">{summary}</span>
        <ChevronIcon className="rp-fold-arrow" />
      </button>
      {open ? <div className="rp-fold-body">{children}</div> : null}
    </section>
  );
}

function formatBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** One locally recorded camera clip (Blob -> temporary object URL). */
function RecordedVideo({ video, index }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!video || !video.blob) {
      setUrl('');
      return undefined;
    }
    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(video.blob);
      setUrl(objectUrl);
    } catch (_) {
      setUrl('');
    }
    return () => {
      if (objectUrl) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch (_) {
          /* already revoked */
        }
      }
    };
  }, [video]);
  if (!url) return null;
  const duration = Number(video.durationSec) || 0;
  const sizeText = formatBytes(video.size);
  return (
    <div className="rp-video-item">
      <video className="rp-video" src={url} controls playsInline preload="metadata" />
      <p className="rp-video-meta">
        第 {index + 1} 段录像{duration > 0 ? ` · 约 ${duration.toFixed(1)} 秒` : ''}
        {sizeText ? ` · ${sizeText}` : ''} · 只保存在本机
      </p>
    </div>
  );
}

/**
 * Camera-assisted block body: local camera video clips, local mini clips
 * captured while reading, the local aggregate numbers that were sent to the
 * backend, and the backend's visual-skill OIS cards. Media never leaves the
 * device.
 */
function VisualBody({ metrics, frames, videos = [], error, items, onReplay, onDeleteVideo = null }) {
  const hasMetrics = Boolean(metrics && typeof metrics === 'object');
  const frameList = Array.isArray(frames) ? frames : [];
  const hasFrames = frameList.length > 0;
  const videoList = Array.isArray(videos) ? videos.filter((item) => item && item.blob) : [];
  const hasVideos = videoList.length > 0;
  const hasItems = items.length > 0;
  const framing = hasMetrics && FRAMING_NOTE_PLAIN[metrics.framing] ? metrics.framing : '';
  const framingDetected =
    hasMetrics && metrics.framing_detected && FRAMING_LABEL[metrics.framing_detected]
      ? metrics.framing_detected
      : '';
  // Older saved reports may not carry every metric key; only show the ones
  // that actually exist in the stored numbers.
  const metricMeta = hasMetrics
    ? VISUAL_METRIC_META.filter((meta) => metrics[meta.key] !== undefined)
    : [];

  return (
    <>
      {error ? (
        <p className="rp-visual-error" role="status">
          摄像头本次未能采集到画面：{error}
        </p>
      ) : null}

      {framing ? (
        <div className="rp-framing" role="note">
          <strong>摄像头取景：{FRAMING_LABEL[framing] || '半身'}</strong>
          <p>{FRAMING_NOTE_PLAIN[framing]}</p>
          {framingDetected && framingDetected !== framing && framing !== 'head' ? (
            <p className="rp-framing-sub">
              自动识别到画面约为「{FRAMING_LABEL[framingDetected]}」，已按更保守的范围评价。
            </p>
          ) : null}
          {framing === 'head' && framingDetected && framingDetected !== 'head' ? (
            <p className="rp-framing-sub">
              本次按你选的「只拍头部」评价（自动识别画面约为「{FRAMING_LABEL[framingDetected]}」）。
            </p>
          ) : null}
        </div>
      ) : null}

      {hasVideos ? (
        <div className="rp-video-block">
          <p className="rp-visual-sub">朗读录像（最多保留 2 分钟，只存在本机）</p>
          {videoList.map((video, index) => (
            <RecordedVideo key={video.id || `video-${index}`} video={video} index={index} />
          ))}
          <p className="rp-video-note">
            录像只保存在这台手机上，不会上传。如果觉得太占内存，可以删除它；删除录像不会影响上面的镜头指标和后面的文字建议。
          </p>
          {onDeleteVideo ? (
            <ConfirmInline
              label="删除这段录像"
              confirmText="确认删除录像？删除后无法恢复，可以释放本机空间。"
              confirmLabel="确认删除"
              onConfirm={onDeleteVideo}
            />
          ) : null}
        </div>
      ) : null}

      {hasFrames ? (
        <>
          <p className="rp-visual-sub">抓拍到的朗读瞬间</p>
          <div className="rp-frames rp-frames-grid" role="list" aria-label="朗读时的镜头小视频与分段对比">
            {frameList.map((frame, index) => {
              const at = Number(frame && frame.atSec);
              const label = Number.isFinite(at) ? Math.round(at) : index;
              const segment = frame && frame.segment;
              const clipFrames = Array.isArray(frame && frame.frames) ? frame.frames : [];
              return (
                <figure className="rp-frame rp-frame-compare" role="listitem" key={`${label}-${index}`}>
                  <MiniClip
                    frames={clipFrames}
                    fallback={frame && frame.dataUrl ? frame.dataUrl : ''}
                    alt={`朗读第 ${label} 秒的镜头小视频`}
                  />
                  <figcaption>
                    <span>第 {label} 秒 · {clipFrames.length > 1 ? `${clipFrames.length} 帧小视频` : '抓拍'}</span>
                    <span className="rp-frame-index">#{index + 1}</span>
                  </figcaption>
                  {segment ? (
                    <div className="rp-frame-seg">
                      {VISUAL_METRIC_META.filter((meta) => segment[meta.key] !== undefined).map((meta) => {
                        const raw = Number(segment[meta.key]);
                        const valid = Number.isFinite(raw);
                        const pct = valid ? Math.round(Math.max(0, Math.min(1, raw)) * 100) : 0;
                        const line = Math.round(meta.threshold * 100);
                        const good = meta.key === 'head_down_ratio' ? pct <= line : pct >= line;
                        return (
                          <div className="rp-seg-row" key={meta.key}>
                            <span className="rp-seg-label">{meta.label}</span>
                            <span className="rp-seg-track" aria-hidden="true">
                              <span
                                className={`rp-seg-fill ${good ? 'is-good' : 'is-warn'}`}
                                style={{ width: `${pct}%` }}
                              />
                            </span>
                            <strong className={good ? 'is-good' : 'is-warn'}>
                              {valid ? `${pct}%` : '—'}
                            </strong>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </figure>
              );
            })}
          </div>
        </>
      ) : null}

      {hasMetrics ? (
        <div className="rp-metrics">
          {metricMeta.map((meta) => {
            const raw = Number(metrics[meta.key]);
            const valid = Number.isFinite(raw);
            const pct = valid ? Math.round(Math.max(0, Math.min(1, raw)) * 100) : 0;
            return (
              <div className="rp-metric" key={meta.key}>
                <div className="rp-metric-head">
                  <span className="rp-metric-label">{meta.label}</span>
                  <strong className="rp-metric-value">{valid ? `${pct}%` : '—'}</strong>
                </div>
                <div className="rp-metric-track" aria-hidden="true">
                  <span className="rp-metric-fill" style={{ width: `${pct}%` }} />
                  <span
                    className="rp-metric-line"
                    style={{ left: `${Math.round(meta.threshold * 100)}%` }}
                  />
                </div>
                <span className="rp-metric-hint">
                  {meta.hint} · 参考线 {Math.round(meta.threshold * 100)}%
                </span>
              </div>
            );
          })}
          <p className="rp-visual-note">
            本机采样 {metrics.frames_sampled === undefined ? '—' : metrics.frames_sampled} 帧 · 分析时长{' '}
            {Number(metrics.duration_sec || 0).toFixed(1)} 秒 · 画面与抓拍只留在本机
          </p>
        </div>
      ) : null}

      {hasItems ? (
        <div className="rp-list">
          {items.map((item, index) => (
            <OisCard key={item.id} item={item} onReplay={onReplay} defaultOpen={index === 0} />
          ))}
        </div>
      ) : hasMetrics ? (
        <p className="rp-visual-ok" role="status">
          本次镜头指标都在参考线以内，没有新增镜头建议。
        </p>
      ) : null}
    </>
  );
}

/**
 * Banner that summarises the backend's reading-consistency signal.
 * - content item C5 present -> backend flagged a large omission vs reference;
 * - real ASR words present but no C5 -> backend found the reading consistent;
 * - no transcript words -> ASR was unavailable, so content was not verified.
 * It never rewrites OIS text and never invents contract fields.
 */
const PROMPT_WORDS = Object.freeze(['请开始朗诵', '请继续发音', '请重新录制', '请正视摄像头']);

function promptFromText(text) {
  const raw = String(text || '');
  for (const word of PROMPT_WORDS) {
    if (raw.startsWith(word)) return word;
  }
  return '';
}

function detailWithoutPrompt(text, prompt) {
  const raw = String(text || '');
  if (!prompt || !raw.startsWith(prompt)) return raw;
  return raw
    .slice(prompt.length)
    .replace(/^[：:，,。.\s]+/, '')
    .trim();
}

/**
 * Evidence prompt banner: shows the backend's plain prompt (请开始朗诵 /
 * 请继续发音 / 请重新录制 / 请正视摄像头) for the evidence and face items, so a
 * silent or face-less take is never shown as a normal score. All text comes
 * verbatim from the backend item fields.
 */
function EvidencePromptBanner({ items }) {
  const list = items.filter(
    (item) =>
      item &&
      (item.sub_skill === 'skill-evidence-0001' || item.sub_skill === 'skill-visual-face'),
  );
  if (list.length === 0) return null;
  return (
    <section className="rp-prompt-banner" role="alert">
      {list.map((item) => {
        const fallback = item.sub_skill === 'skill-visual-face' ? '请正视摄像头' : '请重新录制';
        const prompt = promptFromText(item.suggestion) || fallback;
        const detail = detailWithoutPrompt(item.suggestion, prompt);
        return (
          <div className="rp-prompt-item" key={item.id}>
            <strong>{prompt}</strong>
            <p>{item.observation}</p>
            {detail ? <p className="rp-prompt-act">{detail}</p> : null}
          </div>
        );
      })}
    </section>
  );
}

/**
 * Banner that summarises the backend's reading-consistency signal.
 * - content item C5 present -> backend flagged a large omission vs reference;
 * - real ASR words present but no C5 -> backend found the reading consistent;
 * - no transcript words -> no word-level transcript was produced, so the
 *   analysis below rests on measured prosody (speech time, rate, pitch,
 *   stress, pauses) compared with the local speech corpus bands.
 * It never rewrites OIS text and never invents contract fields.
 */
function ConsistencyBanner({ isDemo, transcript, items, onBack }) {
  if (isDemo) return null;
  const words = transcript && Array.isArray(transcript.words) ? transcript.words : [];
  const hasRealTranscript = words.length > 0;
  const offTextItem = items.find((item) => item && item.sub_skill === 'C5');

  if (!hasRealTranscript) {
    return (
      <section className="rp-consistency rp-consistency-neutral" role="note">
        <strong>按实测数据分析（本次没有逐字稿）</strong>
        <p>
          这次没有生成逐字稿，朗读内容未与参考稿逐词核对；以下评析基于实测的有效发声时长、语速、音高、轻重音、语气与停顿，并和本地演讲参考库的对应区间逐项对照。
        </p>
      </section>
    );
  }
  if (offTextItem) {
    return (
      <section className="rp-consistency rp-consistency-warn" role="alert">
        <strong>检测到脱离文本</strong>
        <p>系统发现本次朗读与参考稿差异较大，建议对照稿件重读后再测一次。</p>
        {onBack ? (
          <button type="button" className="rp-consistency-btn" onClick={onBack}>
            重新测试
          </button>
        ) : null}
      </section>
    );
  }
  return (
    <section className="rp-consistency rp-consistency-ok" role="status">
      <strong>朗读内容与参考稿基本一致</strong>
    </section>
  );
}

/** Backend-driven next-step training plan (GET /training/today). Read-only. */
function PlanSection({ plan, planError, onGoTraining }) {
  if (!plan && !planError) {
    return (
      <FoldSection title="下一步培养方案" summary="生成中…" className="rp-fold-plan">
        <p className="rp-plan-hint">
          <span className="spinner spinner-sm" aria-hidden="true" /> 正在根据本次诊断生成…
        </p>
      </FoldSection>
    );
  }
  if (planError) {
    return (
      <FoldSection title="下一步培养方案" summary="读取失败" className="rp-fold-plan">
        <p className="rp-plan-hint">培养方案暂未读取到：{planError} 可先到「专业培训」查看今日任务。</p>
        {onGoTraining ? (
          <button type="button" className="btn btn-primary btn-block" onClick={onGoTraining}>
            去专业培训
          </button>
        ) : null}
      </FoldSection>
    );
  }
  const drills = Array.isArray(plan.drills) ? plan.drills : [];
  const integration = plan.integration_task || null;
  return (
    <FoldSection
      title="下一步培养方案"
      summary={drills.length > 0 ? `${drills.length} 个练习` : '暂无练习'}
      className="rp-fold-plan"
    >
      {plan.reason ? <p className="rp-plan-reason">{plan.reason}</p> : null}
      {drills.length === 0 ? (
        <p className="rp-plan-hint">今日暂无推荐的微练习。</p>
      ) : (
        <ul className="rp-plan-list">
          {drills.map((drill) => (
            <li key={drill.id} className="rp-plan-item">
              <div className="rp-plan-item-head">
                <strong>{drill.name}</strong>
                <span
                  className="rp-plan-level"
                  title={LEVEL_PLAIN[drill.scaffold_level] ? LEVEL_PLAIN[drill.scaffold_level].desc : ''}
                >
                  {levelText(drill.scaffold_level)}
                </span>
              </div>
              <p className="rp-plan-meta">
                预计 {drill.duration_sec} 秒 · 训练技能{' '}
                {skillPlainName(drill.related_sub_skill)
                  ? `${skillPlainName(drill.related_sub_skill)}（`
                  : ''}
                <code>{drill.related_sub_skill}</code>
                {skillPlainName(drill.related_sub_skill) ? '）' : ''}
              </p>
              {drill.skill_label ? <p className="rp-plan-label">{drill.skill_label}</p> : null}
              {drill.focus_description ? <p className="rp-plan-focus">{drill.focus_description}</p> : null}
              {drill.recommend_reason ? (
                <p className="rp-plan-why">
                  <span className="rp-plan-why-badge">为你推荐</span>
                  {drill.recommend_reason}
                </p>
              ) : null}
              {drill.pass_criteria ? (
                <p className="rp-plan-criteria">通过标准：{drill.pass_criteria}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {integration ? (
        <div className="rp-plan-integration">
          <strong>{integration.scaffold_level === 'L4' ? '整合练习（可选）' : '可选进阶任务'}</strong>
          <span>
            {integration.name} · 预计 {integration.duration_sec} 秒 ·{' '}
            {levelText(integration.scaffold_level)}
          </span>
        </div>
      ) : null}
      {onGoTraining ? (
        <button type="button" className="btn btn-primary btn-block" onClick={onGoTraining}>
          去专业培训开始练习
        </button>
      ) : null}
    </FoldSection>
  );
}

// Severity enum values are kept verbatim; the plain-language meaning is added
// next to them. Colour blocks help users tell categories apart at a glance.
const DIMENSION_CATEGORY = Object.freeze([
  { key: 'pronunciation', label: '发音', color: '#7c3aed' },
  { key: 'fluency', label: '流利度', color: '#2563eb' },
  { key: 'prosody', label: '韵律', color: '#0d9488' },
  { key: 'content', label: '内容', color: '#d97706' },
  { key: 'visual', label: '镜头表现', color: '#16a34a' },
]);

function DimensionLegend({ items }) {
  const counts = {};
  const severityCounts = { high: 0, medium: 0, low: 0 };
  for (const item of items) {
    const key = isVisualItem(item)
      ? 'visual'
      : ['pronunciation', 'fluency', 'prosody', 'content'].includes(item.dimension)
        ? item.dimension
        : 'other';
    counts[key] = (counts[key] || 0) + 1;
    if (severityCounts[item.severity] !== undefined) {
      severityCounts[item.severity] += 1;
    }
  }
  const active = DIMENSION_CATEGORY.filter((cat) => (counts[cat.key] || 0) > 0);
  if (active.length === 0) return null;
  const severities = ['high', 'medium', 'low'];
  return (
    <div className="rp-legend" aria-label="诊断类别与严重程度图例">
      {active.map((cat) => (
        <span
          className={`rp-legend-chip rp-legend-${cat.key}`}
          key={cat.key}
          title={`${cat.label}类问题`}
        >
          <i aria-hidden="true" />
          {cat.label} {counts[cat.key]}
        </span>
      ))}
      <span className="rp-legend-gap" aria-hidden="true" />
      {severities.map((key) => (
        <span
          className={`rp-sev-chip rp-sev-${key}`}
          key={key}
          title={`${SEVERITY_PLAIN[key].short}：${SEVERITY_PLAIN[key].desc}`}
        >
          <i aria-hidden="true" />
          {SEVERITY_PLAIN[key].short} {severityCounts[key]}
        </span>
      ))}
    </div>
  );
}

function severityKey(value) {
  return ['low', 'medium', 'high'].includes(value) ? value : 'low';
}

function OisCard({ item, onReplay, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const visualItem = isVisualItem(item);
  const dimensionText = visualItem ? '镜头表现' : DIMENSION_LABEL[item.dimension] || '诊断';
  const dimensionKey = visualItem
    ? 'visual'
    : ['pronunciation', 'fluency', 'prosody', 'content'].includes(item.dimension)
      ? item.dimension
      : 'other';
  const severityInfo = SEVERITY_PLAIN[item.severity];
  const severityTitle = severityInfo ? severityInfo.desc : '';

  return (
    <article
      className={`rp-card rp-card-${dimensionKey} rp-card-sev-${severityKey(item.severity)}${open ? ' is-open' : ''}`}
    >
      <button
        type="button"
        className="rp-card-head rp-card-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="rp-card-title">
          <span className={`rp-dim rp-dim-${dimensionKey}`}>{dimensionText}</span>
          <code className="rp-dim-en">{item.dimension}</code>
          <span className="rp-time">{formatTimeRange(item.time_range)}</span>
        </span>
        <span
          className={`rp-badge rp-badge-${severityKey(item.severity)}`}
          aria-label={`严重程度 ${item.severity}${severityInfo ? `，${severityInfo.desc}` : ''}`}
          title={severityTitle}
        >
          {severityText(item.severity)}
        </span>
        <ChevronIcon className="rp-card-arrow" />
      </button>

      {open ? (
        <>
          <div className="rp-ois">
            <div className="rp-ois-row rp-ois-row-o">
              <span className="rp-ois-label">观察 <b>O</b></span>
              <p className="rp-ois-text">{item.observation}</p>
            </div>
            <div className="rp-ois-row rp-ois-row-i">
              <span className="rp-ois-label">影响 <b>I</b></span>
              <p className="rp-ois-text">{item.impact}</p>
            </div>
            <div className="rp-ois-row rp-ois-row-s">
              <span className="rp-ois-label">建议 <b>S</b></span>
              <p className="rp-ois-text">{item.suggestion}</p>
            </div>
          </div>

          <div className="rp-foot">
            <div className="rp-tags">
              <span className="rp-tag rp-tag-ref">证据 {item.evidence_ref}</span>
              <span className="rp-tag">
                {skillPlainName(item.sub_skill)
                  ? `技能：${skillPlainName(item.sub_skill)}（${item.sub_skill}）`
                  : `技能 ${item.sub_skill}`}
              </span>
              <span className="rp-tag" title={LEVEL_PLAIN[item.scaffold_level_required] ? LEVEL_PLAIN[item.scaffold_level_required].desc : ''}>
                {LEVEL_PLAIN[item.scaffold_level_required]
                  ? `建议台阶：${item.scaffold_level_required} · ${levelShort(item.scaffold_level_required)}`
                  : `台阶 ${item.scaffold_level_required}`}
              </span>
            </div>
            <button type="button" className="rp-replay" onClick={() => onReplay(item)}>
              重听此处
            </button>
          </div>
        </>
      ) : (
        <p className="rp-card-peek">{item.observation}</p>
      )}
    </article>
  );
}

// Default visual reference lines (mirror of data/visual_benchmarks.json) used
// only to explain how the scenario shifts them. The backend still decides
// every diagnosis; nothing on this page computes a pass/fail.
const VISUAL_RULE_BASE = Object.freeze({
  eye: 0.6,
  headDown: 0.3,
  gesture: 0.2,
  expression: 0.25,
});

function parseScenarioParams(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

/**
 * Display-only mirror of visual_diagnosis._resolve_scenario_profile: only
 * audience_size selects a weighting tier. Kept in sync with the backend so the
 * report can explain why two scenarios produce different camera feedback.
 */
function visualProfileFor(audienceSize) {
  const size = Number(audienceSize);
  if (!Number.isFinite(size)) return null;
  if (size >= 100) {
    return {
      label: '竞赛演讲',
      note: '更重视眼神对视，手势要求放轻',
      eye: 1.08,
      gesture: 0.7,
      expression: 1.0,
      gestureCap: 'low',
    };
  }
  if (size >= 10) {
    return {
      label: '做报告 / 汇报',
      note: '更重视手势和表情变化',
      eye: 1.0,
      gesture: 1.25,
      expression: 1.1,
      gestureCap: null,
    };
  }
  if (size >= 1) {
    return {
      label: '面试 / 口语考试',
      note: '更重视眼神交流，手势要求放轻',
      eye: 1.05,
      gesture: 0.85,
      expression: 1.0,
      gestureCap: 'low',
    };
  }
  return null;
}

function pctLabel(ratio) {
  const value = Number((ratio * 100).toFixed(1));
  return `${value}%`;
}

function boolLabel(value) {
  return value ? '是' : '否';
}

/**
 * Explains, for this exact report, where the scenario and pre-practice anxiety
 * settings actually change judgment and where they never do. Purely
 * explanatory: it prints session_meta and the backend plan verbatim and never
 * alters any diagnosis field.
 */
function ScenarioRulesSection({ data, plan, planError, visualMetrics, visualError, visualItems }) {
  const sessionMeta = data && data.session_meta ? data.session_meta : null;
  const rawAnxiety = sessionMeta ? sessionMeta.anxiety_before : null;
  const anxietyNum = rawAnxiety === null || rawAnxiety === undefined ? NaN : Number(rawAnxiety);
  const hasAnxiety = Number.isFinite(anxietyNum);
  const highAnxiety = hasAnxiety && anxietyNum >= 4;

  const params = parseScenarioParams(sessionMeta ? sessionMeta.scenario : null);
  const presetId = params ? matchPreset(params) : 'custom';
  const preset = SCENARIO_PRESETS.find((item) => item.id === presetId) || null;
  const savedScenario = params && !preset ? findCustomScenarioByParams(params) : null;
  const scenarioTitle = params
    ? preset
      ? preset.title
      : savedScenario
        ? savedScenario.name
        : '自定义场合'
    : '未记录场合参数';

  const audience = params ? Number(params.audience_size) : NaN;
  const profile = params && Number.isFinite(audience) ? visualProfileFor(audience) : null;
  const hasMetrics = Boolean(visualMetrics && typeof visualMetrics === 'object');
  const framing =
    hasMetrics && FRAMING_NOTE_PLAIN[visualMetrics.framing] ? visualMetrics.framing : '';
  const visualCount = Array.isArray(visualItems) ? visualItems.length : 0;
  const limit = params ? Number(params.time_pressure) : 0;
  const hasLimit = Number.isFinite(limit) && limit > 0;

  const drills = plan && Array.isArray(plan.drills) ? plan.drills : [];
  const integration = plan && plan.integration_task ? plan.integration_task : null;
  const planLoaded = Boolean(plan);

  const profileSummary = profile
    ? `按「${profile.label}」档调整`
    : params
      ? '观众为 0，不做调整'
      : '未记录场合参数';
  const anxietySummary = hasAnxiety
    ? `紧张 ${anxietyNum}/5${highAnxiety ? ' · 高紧张' : ' · 常规'}`
    : '紧张度未填';

  const ruleRows = [
    {
      key: 'eye',
      label: '看向镜头',
      base: VISUAL_RULE_BASE.eye,
      ratio: profile ? profile.eye : 1,
      note: profile && profile.eye !== 1 ? '参考线抬高，更看重眼神' : '参考线不变',
    },
    {
      key: 'headDown',
      label: '低头看稿',
      base: VISUAL_RULE_BASE.headDown,
      ratio: 1,
      note: '参考线不变',
    },
    {
      key: 'gesture',
      label: '手势活跃度',
      base: VISUAL_RULE_BASE.gesture,
      ratio: profile ? profile.gesture : 1,
      note: !profile
        ? '参考线不变'
        : framing === 'head'
          ? '本次不评价（画面只拍头部）'
          : profile.gesture < 1
            ? '参考线降低，且建议最高只到「低」'
            : profile.gesture > 1
              ? '参考线抬高，手势更受重视'
              : '参考线不变',
    },
    {
      key: 'expression',
      label: '表情变化',
      base: VISUAL_RULE_BASE.expression,
      ratio: profile ? profile.expression : 1,
      note:
        profile && profile.expression > 1 ? '参考线抬高，表情更受重视' : '参考线不变',
    },
  ];

  let visualEffectText = '';
  if (!params) {
    visualEffectText = '本次报告没有记录场合参数，镜头评价按默认参考线进行。';
  } else if (!profile) {
    visualEffectText = '观众人数为 0，镜头评价按默认参考线进行，不做加权。';
  } else if (!hasMetrics) {
    visualEffectText = visualError
      ? `本次摄像头未采集到画面（${visualError}），场合的镜头加权没有参与本次报告。`
      : '本次没有开启摄像头，场合的镜头加权没有参与本次报告。';
  } else if (framing === 'head') {
    visualEffectText = '本次取景只拍头部，手势项不参与评价；眼神和表情按本场参考线判定。';
  } else {
    visualEffectText =
      visualCount > 0
        ? `本次已上传镜头指标，参考线已按本场场合调整；本报告「镜头表现」里共有 ${visualCount} 条建议。`
        : '本次已上传镜头指标，参考线已按本场场合调整；各项都在参考线以内，没有新增镜头建议。';
  }

  return (
    <FoldSection
      title="本场设定：场合与紧张度怎么影响判定"
      summary={`${scenarioTitle} · ${anxietySummary}`}
      className="rp-fold-scenario"
    >
      <div className="rp-rules-block">
        <h3 className="rp-rules-sub">场合：只改变「镜头表现」的参考线</h3>
        {params ? (
          <>
            <p className="rp-rules-lead">
              本场场合：<strong>{scenarioTitle}</strong>
              <span className="rp-rules-sum">{scenarioSummary(params)}</span>
            </p>
            <div className="rp-rules-params">
              <span className={`rp-rules-pill${hasLimit ? ' is-on' : ''}`}>
                限时：{hasLimit ? `${limit} 秒` : '不限时'}
              </span>
              <span className={`rp-rules-pill${Number(audience) > 0 ? ' is-on' : ''}`}>
                观众：{Number.isFinite(audience) ? `${audience} 人` : '—'}
              </span>
              <span className={`rp-rules-pill${params.noise_level && params.noise_level !== 'quiet' ? ' is-on' : ''}`}>
                噪声：{noiseLabel(params.noise_level)}
              </span>
              <span className={`rp-rules-pill${params.interruption ? ' is-on' : ''}`}>
                可能被打断：{boolLabel(params.interruption)}
              </span>
              <span className={`rp-rules-pill${params.qa_pressure ? ' is-on' : ''}`}>
                提问压力：{boolLabel(params.qa_pressure)}
              </span>
            </div>
            <p className="rp-rules-note">
              五个参数里，目前只有<strong>观众人数</strong>会改变判定：它决定镜头参考线按哪一档调整。
              限时、噪声、是否被打断、提问压力只随记录保存，不参与任何打分。
            </p>
            <p className="rp-rules-lead rp-rules-lead-sm">
              镜头参考线对照（{profileSummary}）：
            </p>
            <div className="rp-rules-table" role="table" aria-label="镜头参考线对照">
              <div className="rp-rules-row rp-rules-row-head" role="row">
                <span role="columnheader">镜头指标</span>
                <span role="columnheader">默认参考线</span>
                <span role="columnheader">本场参考线</span>
                <span role="columnheader">说明</span>
              </div>
              {ruleRows.map((row) => {
                const adjusted = row.base * row.ratio;
                const changed = Math.abs(adjusted - row.base) > 1e-6;
                return (
                  <div className="rp-rules-row" role="row" key={row.key}>
                    <span role="cell">{row.label}</span>
                    <span role="cell">{pctLabel(row.base)}</span>
                    <span role="cell" className={changed ? 'is-changed' : ''}>
                      {pctLabel(adjusted)}
                    </span>
                    <span role="cell" className="rp-rules-cell-note">{row.note}</span>
                  </div>
                );
              })}
            </div>
            <p className="rp-rules-effect">{visualEffectText}</p>
          </>
        ) : (
          <p className="rp-rules-effect">
            这份报告没有记录场合参数（例如较早的演示数据），镜头评价按默认参考线进行。
          </p>
        )}
        <p className="rp-rules-note">
          不受场合影响的部分：语音（发音、流利度、韵律）、内容、与标准样例对比的评分和建议总台阶。
          换一个场合重录同一段话，这几项按同一套标准判定，只有「镜头表现」的门槛会变。
        </p>
      </div>

      <div className="rp-rules-block">
        <h3 className="rp-rules-sub">紧张度：只改变下一步训练安排</h3>
        <p className="rp-rules-lead">
          练习前紧张自评：
          <strong>{hasAnxiety ? `${anxietyNum} / 5` : '未填写'}</strong>
          {hasAnxiety ? (
            <span className={`rp-rules-tag ${highAnxiety ? 'is-high' : 'is-calm'}`}>
              {highAnxiety ? '高紧张（≥4）' : '常规（<4）'}
            </span>
          ) : null}
        </p>
        <ul className="rp-rules-list">
          <li>
            <strong>自评 4—5 分（高紧张）：</strong>
            今日培养方案只安排 L1/L2 微练习，并移除完整演讲的整合任务。
          </li>
          <li>
            <strong>自评 1—3 分或未填（常规）：</strong>
            今日培养方案安排 2 个微练习，并附 1 个可选的整合任务。
          </li>
        </ul>
        <p className="rp-rules-effect">
          {planLoaded
            ? `本次已生成 ${drills.length} 个微练习${integration ? '，另有 1 个可选整合任务' : '，没有整合任务'}${
                highAnxiety && !integration ? '，与高紧张规则一致' : ''
              }。${plan.reason ? `后端说明：${plan.reason}` : ''}`
            : planError
              ? `本次培养方案读取失败（${planError}），暂时无法核对实际安排。`
              : '本次培养方案还在生成中，稍后可在上方「下一步培养方案」核对实际安排。'}
        </p>
        <p className="rp-rules-note">
          不受紧张度影响的部分：本报告的诊断条数、严重程度、OIS 建议、镜头评价和建议总台阶。
          同一段录音，练习前自评填 1 或填 5，这份报告的内容完全相同；它只改变练完之后给你排什么练习。
        </p>
      </div>
    </FoldSection>
  );
}

function noiseLabel(level) {
  if (level === 'quiet') return '安静';
  if (level === 'moderate') return '有点嘈杂';
  if (level === 'noisy') return '很嘈杂';
  return level || '—';
}

export default function ReportPage({
  data,
  referenceText = '',
  onBack,
  isDemo = false,
  audioUrl = null,
  plan = null,
  planError = '',
  visualMetrics = null,
  visualFrames = null,
  visualVideos = null,
  visualError = '',
  savedToAccount = false,
  loggedIn = false,
  createdAt = null,
  onOpenLogin,
  onOpenStorage,
  onGoTraining,
  onDeleteVideo = null,
  onDeleteReport = null,
}) {
  const [replayMessage, setReplayMessage] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef(null);

  const handleReplay = (item) => {
    const message = formatReplayMessage(item);
    const range = Array.isArray(item.time_range) ? item.time_range : [0, 0];
    const rawSeek = Number(range[0]);
    const seekSec = Number.isFinite(rawSeek) ? Math.max(0, rawSeek) : 0;
    console.log(
      '[SpeakLoop] 重听此处:',
      message,
      '| id=' + item.id,
      '| seek_to_sec=' + seekSec,
      '| evidence_ref=' + item.evidence_ref,
    );
    // With a real local recording, seek into it and play; otherwise keep the
    // original text-only hint. No audio URL is ever sent to the backend.
    if (audioUrl && audioRef.current) {
      const audio = audioRef.current;
      try {
        audio.pause();
        audio.currentTime = seekSec;
        const played = audio.play();
        if (played && typeof played.catch === 'function') {
          played
            .then(() => setIsPlaying(true))
            .catch(() => setIsPlaying(false));
        } else {
          setIsPlaying(true);
        }
        setReplayMessage(`${message} 正在播放本地录音。`);
      } catch (error) {
        setIsPlaying(false);
        setReplayMessage(`${message}（本地录音播放失败，请检查浏览器音频权限。）`);
      }
    } else {
      setIsPlaying(false);
      setReplayMessage(message);
    }
  };

  const handlePause = () => {
    if (audioRef.current) audioRef.current.pause();
    setIsPlaying(false);
  };

  const sessionMeta = data && data.session_meta ? data.session_meta : null;
  const transcript = data && data.transcript ? data.transcript : null;
  const items = data && Array.isArray(data.items) ? data.items : [];
  const visualItems = items.filter(isVisualItem);
  const evidenceItems = items.filter(
    (item) => item && item.sub_skill === 'skill-evidence-0001',
  );
  const otherItems = items.filter(
    (item) => !isVisualItem(item) && !(item && item.sub_skill === 'skill-evidence-0001'),
  );
  const skillStates = data && Array.isArray(data.skill_states) ? data.skill_states : [];
  const frameList = Array.isArray(visualFrames) ? visualFrames : [];
  const videoList = Array.isArray(visualVideos)
    ? visualVideos.filter((item) => item && item.blob)
    : [];
  const hasVisualData =
    Boolean(visualMetrics) ||
    frameList.length > 0 ||
    videoList.length > 0 ||
    visualItems.length > 0 ||
    Boolean(visualError);
  const visualSummary = [
    videoList.length > 0 ? `录像 ${videoList.length} 段` : '',
    frameList.length > 0 ? `抓拍 ${frameList.length} 段` : '',
    visualItems.length > 0 ? `${visualItems.length} 条建议` : '',
    visualError && !frameList.length && !visualItems.length ? '未采集到画面' : '',
    !visualError && visualMetrics && !visualItems.length && !frameList.length ? '指标正常' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const durationSec = sessionMeta ? sessionMeta.duration_sec : null;
  const anxietyBefore = sessionMeta ? sessionMeta.anxiety_before : null;
  const overallLevel = data ? data.overall_scaffold_level : null;
  const tone = reportTone(overallLevel);

  return (
    <main className="rp-page">
      <header className="rp-topbar">
        <button type="button" className="rp-back" onClick={onBack} aria-label="返回上一页">
          <ArrowLeftIcon />
          <span>返回</span>
        </button>
        <div className="rp-topbar-title">
          <h1>诊断报告</h1>
          {createdAt ? (
            <span className={`rp-time-title ${tone.cls}`}>
              {formatReportTimeFull(createdAt)}<em>{tone.short}</em>
            </span>
          ) : (
            <p>每条建议都能回听原声。</p>
          )}
        </div>
      </header>

      {isDemo ? (
        <p className="rp-banner">演示数据（DEV-ONLY）· 仅用于预览页面渲染，不代表真实诊断结果</p>
      ) : null}

      {!isDemo && !savedToAccount ? (
        <div className="rp-save-note" role="note">
          <span>这份报告还没有保存到本机。</span>
        </div>
      ) : null}
      {!isDemo && savedToAccount ? (
        <p className="rp-save-ok">已保存在本机</p>
      ) : null}

      {!isDemo && onOpenStorage ? (
        <button type="button" className="rp-storage-link" onClick={onOpenStorage}>
          录音和抓拍存在哪？看本机数据 →
        </button>
      ) : null}

      {!isDemo ? <EvidencePromptBanner items={items} /> : null}

      <ConsistencyBanner isDemo={isDemo} transcript={transcript} items={items} onBack={onBack} />

      <section className="rp-overview">
        <div className="rp-overview-item">
          <span className="rp-overview-label">录音时长</span>
          <strong className="rp-overview-value">{formatSeconds(durationSec)}</strong>
        </div>
        <div className="rp-overview-item">
          <span className="rp-overview-label">练习前紧张自评</span>
          <strong className="rp-overview-value">
            {anxietyBefore === null || anxietyBefore === undefined ? '未填写' : `${anxietyBefore} / 5`}
          </strong>
        </div>
        <div className="rp-overview-item">
          <span className="rp-overview-label">建议总台阶</span>
          <strong
            className="rp-overview-value"
            title={LEVEL_PLAIN[overallLevel] ? LEVEL_PLAIN[overallLevel].desc : ''}
          >
            {overallLevel ? levelText(overallLevel) : '未提供'}
          </strong>
        </div>
        <div className="rp-overview-item">
          <span className="rp-overview-label">本次诊断条数</span>
          <strong className="rp-overview-value">{items.length} 条</strong>
        </div>
        <p className="rp-overview-note">{LEVEL_EXPLAINER}</p>
      </section>

      {items.length > 0 ? (
        <section className="rp-categories" aria-label="诊断类别与严重程度图例">
          <DimensionLegend items={items} />
        </section>
      ) : null}

      {transcript && transcript.full_text && !isDemo ? (
        <FoldSection title="逐字稿" summary={`${transcript.full_text.length} 字`} className="rp-fold-transcript">
          <p className="rp-transcript-text">{transcript.full_text}</p>
        </FoldSection>
      ) : null}

      {hasVisualData ? (
        <FoldSection title="镜头表现" summary={visualSummary} className="rp-fold-visual">
          <VisualBody
            metrics={visualMetrics}
            frames={frameList}
            videos={videoList}
            error={visualError || ''}
            items={visualItems}
            onReplay={handleReplay}
            onDeleteVideo={onDeleteVideo}
          />
        </FoldSection>
      ) : !isDemo ? (
        <section className="rp-visual-off">
          <h2 className="rp-section-title">镜头表现</h2>
          <p className="rp-visual-off-note">
            本次没有开启摄像头。到「我的 → 软件设置」打开「测试时默认开启摄像头」后再测一次即可。
          </p>
        </section>
      ) : null}

      {otherItems.length > 0 || (visualItems.length === 0 && evidenceItems.length === 0) ? (
        <>
          <h2 className="rp-section-title">
            {visualItems.length > 0 ? '语音与内容反馈' : '诊断反馈'}（{otherItems.length}）
          </h2>

          {otherItems.length === 0 ? (
            <section className="rp-empty" role="status">
              <span className="rp-empty-icon" aria-hidden="true" />
              <p>{EMPTY_ITEMS_HINT}</p>
            </section>
          ) : (
            <div className="rp-list">
              {otherItems.map((item, index) => (
                <OisCard key={item.id} item={item} onReplay={handleReplay} defaultOpen={index === 0} />
              ))}
            </div>
          )}
        </>
      ) : null}

      {!isDemo && referenceText.trim() ? (
        <div className="rp-polish">
          <PolishPanel
            script={referenceText}
            measured={null}
            title="演讲稿润色"
            lead="开启后按你这份参考稿逐句给出针对性修改：删套话和冗词、拆太长句、标出重读词和断句位置。"
          />
        </div>
      ) : null}

      {!isDemo ? (
        <PlanSection plan={plan} planError={planError} onGoTraining={onGoTraining} />
      ) : null}

      {!isDemo ? (
        <ScenarioRulesSection
          data={data}
          plan={plan}
          planError={planError}
          visualMetrics={visualMetrics}
          visualError={visualError}
          visualItems={visualItems}
        />
      ) : null}

      {skillStates.length > 0 ? (
        <FoldSection title="本次技能状态" summary={`${skillStates.length} 项`} className="rp-fold-skills">
          <div className="rp-skill-list">
            {skillStates.map((state) => {
              const plainName = skillPlainName(state.skill_id);
              return (
                <div className="rp-skill-item" key={state.skill_id}>
                  <div className="rp-skill-head">
                    <strong>{plainName || state.skill_id}</strong>
                    <span className="rp-skill-status">{statusPlain(state.status)}</span>
                  </div>
                  {plainName ? <span className="rp-skill-code">{state.skill_id}</span> : null}
                  <span className="rp-skill-meta">
                    上次得分 {typeof state.last_score === 'number' ? state.last_score.toFixed(2) : '—'} · 累计练了{' '}
                    {state.attempts} 次
                  </span>
                </div>
              );
            })}
          </div>
        </FoldSection>
      ) : null}

      {audioUrl ? (
        <div className="rp-player">
          {/* Local object URL only; never uploaded. Kept small and silent until replay. */}
          <audio
            ref={audioRef}
            src={audioUrl}
            preload="metadata"
            onEnded={() => setIsPlaying(false)}
            onPause={() => setIsPlaying(false)}
          />
          <span className="rp-player-label">本地录音回放</span>
          {isPlaying ? (
            <button type="button" className="rp-player-stop" onClick={handlePause}>
              暂停
            </button>
          ) : null}
        </div>
      ) : null}

      {replayMessage ? (
        <p className="rp-replay-note" role="status">{replayMessage}</p>
      ) : null}

      {!isDemo && onDeleteReport ? (
        <section className="rp-delete-zone">
          <h2 className="rp-section-title">删除这份报告</h2>
          <p className="rp-delete-note">
            这份报告、本机录音和录像都只保存在这台手机上（历史记录不会自动清理）。如果觉得占内存或者不再需要，可以删除；删除后无法恢复。
          </p>
          <ConfirmInline
            label="删除这份报告"
            confirmText="确认删除？报告、录音和录像会一起从本机移除。"
            confirmLabel="确认删除"
            onConfirm={onDeleteReport}
          />
        </section>
      ) : null}

      {import.meta.env.DEV ? (
        <details className="rp-json">
          <summary>查看原始 JSON（调试）</summary>
          <pre className="rp-json-pre">{JSON.stringify(data, null, 2)}</pre>
        </details>
      ) : null}
    </main>
  );
}
