import { useRef, useState } from 'react';

/**
 * Report page (Member A, module 2).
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
 * from sub_skill containing "visual"; OIS text is never generated or changed.
 */
function getVisualTag(item) {
  const subSkill = item && typeof item.sub_skill === 'string' ? item.sub_skill : '';
  if (!subSkill.includes('visual')) return null;
  const icon = /gesture|pose|hand/i.test(subSkill) ? '✋' : '👀';
  return { icon, label: '视觉呈现建议' };
}

function OisCard({ item, onReplay }) {
  const dimensionText = DIMENSION_LABEL[item.dimension] || '诊断';
  const severityText = SEVERITY_LABEL[item.severity] || '';
  const severityKey = ['low', 'medium', 'high'].includes(item.severity)
    ? item.severity
    : 'low';
  const visualTag = getVisualTag(item);

  return (
    <article className="rp-card">
      <div className="rp-card-head">
        <div className="rp-card-title">
          <span className="rp-dim">{dimensionText}</span>
          <code className="rp-dim-en">{item.dimension}</code>
          <span className="rp-time">{formatTimeRange(item.time_range)}</span>
          {visualTag ? (
            <span className="rp-visual-tag" aria-label={visualTag.label}>
              {visualTag.icon} {visualTag.label}
            </span>
          ) : null}
        </div>
        <span
          className={`rp-badge rp-badge-${severityKey}`}
          aria-label={`严重程度 ${item.severity}`}
        >
          {item.severity}{severityText ? ` · ${severityText}` : ''}
        </span>
      </div>

      <div className="rp-ois">
        <div className="rp-ois-row">
          <span className="rp-ois-label">观察 <b>O</b></span>
          <p className="rp-ois-text">{item.observation}</p>
        </div>
        <div className="rp-ois-row">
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
          <span className="rp-tag">技能 {item.sub_skill}</span>
          <span className="rp-tag">台阶 {item.scaffold_level_required}</span>
        </div>
        <button type="button" className="rp-replay" onClick={() => onReplay(item)}>
          重听此处
        </button>
      </div>
    </article>
  );
}

export default function ReportPage({ data, onBack, isDemo = false, audioUrl = null }) {
  const [replayMessage, setReplayMessage] = useState('');
  const [showTranscript, setShowTranscript] = useState(false);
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
  const durationSec = sessionMeta ? sessionMeta.duration_sec : null;
  const anxietyBefore = sessionMeta ? sessionMeta.anxiety_before : null;
  const overallLevel = data ? data.overall_scaffold_level : null;

  return (
    <main className="rp-page">
      <header className="rp-topbar">
        <div>
          <h1>诊断报告</h1>
          <p>SpeakLoop · 逐条可回源的 OIS 反馈</p>
        </div>
        <button type="button" className="rp-back" onClick={onBack}>
          返回录音
        </button>
      </header>

      {isDemo ? (
        <p className="rp-banner">演示数据 · 仅用于开发预览，不代表真实诊断结果</p>
      ) : null}

      <section className="rp-overview">
        <div className="rp-overview-item">
          <span className="rp-overview-label">录音时长 duration_sec</span>
          <strong className="rp-overview-value">{formatSeconds(durationSec)}</strong>
        </div>
        <div className="rp-overview-item">
          <span className="rp-overview-label">练习前紧张自评 anxiety_before</span>
          <strong className="rp-overview-value">
            {anxietyBefore === null || anxietyBefore === undefined
              ? '未填写'
              : `${anxietyBefore} / 5`}
          </strong>
        </div>
        <div className="rp-overview-item">
          <span className="rp-overview-label">建议总台阶 overall_scaffold_level</span>
          <strong className="rp-overview-value">{overallLevel || '未提供'}</strong>
        </div>
        <div className="rp-overview-item">
          <span className="rp-overview-label">本次诊断条数</span>
          <strong className="rp-overview-value">{items.length} 条</strong>
        </div>
      </section>

      {transcript && transcript.full_text ? (
        <section className="rp-transcript">
          <button
            type="button"
            className="rp-link"
            onClick={() => setShowTranscript((value) => !value)}
          >
            {showTranscript ? '收起逐字稿' : '查看逐字稿（transcript.full_text）'}
          </button>
          {showTranscript ? (
            <p className="rp-transcript-text">{transcript.full_text}</p>
          ) : null}
        </section>
      ) : null}

      <h2 className="rp-section-title">诊断反馈（{items.length}）</h2>

      {items.length === 0 ? (
        <section className="rp-empty" role="status">
          <span className="rp-empty-icon" aria-hidden="true" />
          <p>{EMPTY_ITEMS_HINT}</p>
        </section>
      ) : (
        <div className="rp-list">
          {items.map((item) => (
            <OisCard key={item.id} item={item} onReplay={handleReplay} />
          ))}
        </div>
      )}

      {audioUrl ? (
        <div className="rp-player">
          {/* Local object URL only; never uploaded. Kept small and silent until replay. */}
          <audio ref={audioRef} src={audioUrl} preload="metadata" onEnded={() => setIsPlaying(false)} onPause={() => setIsPlaying(false)} />
          <span className="rp-player-label">本地录音回放</span>
          {isPlaying ? (
            <button type="button" className="rp-player-stop" onClick={handlePause}>暂停</button>
          ) : null}
        </div>
      ) : null}

      {replayMessage ? (
        <p className="rp-replay-note" role="status">{replayMessage}</p>
      ) : null}

      <p className="rp-hint">
        卡片按后端返回顺序展示；OIS 三段与 evidence_ref 均为只读，页面不改写任何诊断文本。
        {audioUrl
          ? '「重听此处」从对应秒数播放你刚才的本地录音，音频不会上传。'
          : '当前为演示数据，没有真实录音；「重听此处」只显示秒数定位提示。'}
      </p>
    </main>
  );
}
