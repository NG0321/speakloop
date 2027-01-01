import { useRef, useState } from 'react';
import { ArrowLeftIcon } from '../components/icons.jsx';
import {
  LEVEL_EXPLAINER,
  LEVEL_PLAIN,
  levelShort,
  levelText,
  skillPlainName,
  statusPlain,
} from '../labels.js';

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
 * from sub_skill containing "visual"; OIS text is never generated or changed.
 */
function getVisualTag(item) {
  const subSkill = item && typeof item.sub_skill === 'string' ? item.sub_skill : '';
  if (!subSkill.includes('visual')) return null;
  const icon = /gesture|pose|hand/i.test(subSkill) ? '✋' : '👀';
  return { icon, label: '视觉呈现建议' };
}

/**
 * Banner that summarises the backend's reading-consistency signal.
 * - content item C5 present -> backend flagged a large omission vs reference;
 * - real ASR words present but no C5 -> backend found the reading consistent;
 * - no transcript words -> ASR was unavailable, so content was not verified.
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
        <strong>本次未启用语音转写</strong>
        <p>没有生成逐字稿，朗读内容未与参考稿逐词核对；以下反馈基于音频特征与标准样例对比。</p>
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
      <p>可以继续完成下方的训练建议与培养方案。</p>
    </section>
  );
}

/** Backend-driven next-step training plan (GET /training/today). Read-only. */
function PlanSection({ plan, planError, onGoTraining }) {
  if (!plan && !planError) {
    return (
      <section className="rp-plan">
        <h2 className="rp-plan-title">下一步培养方案</h2>
        <p className="rp-plan-hint">
          <span className="spinner spinner-sm" aria-hidden="true" /> 正在根据本次诊断生成培养方案…
        </p>
      </section>
    );
  }
  if (planError) {
    return (
      <section className="rp-plan">
        <h2 className="rp-plan-title">下一步培养方案</h2>
        <p className="rp-plan-hint">培养方案暂未读取到：{planError} 可先到「专业培训」查看今日任务。</p>
        {onGoTraining ? (
          <button type="button" className="btn btn-primary btn-block" onClick={onGoTraining}>
            去专业培训
          </button>
        ) : null}
      </section>
    );
  }
  const drills = Array.isArray(plan.drills) ? plan.drills : [];
  const integration = plan.integration_task || null;
  return (
    <section className="rp-plan">
      <h2 className="rp-plan-title">下一步培养方案</h2>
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
    </section>
  );
}

function OisCard({ item, onReplay }) {
  const dimensionText = DIMENSION_LABEL[item.dimension] || '诊断';
  const severityText = SEVERITY_LABEL[item.severity] || '';
  const severityKey = ['low', 'medium', 'high'].includes(item.severity) ? item.severity : 'low';
  const visualTag = getVisualTag(item);
  const dimensionKey = ['pronunciation', 'fluency', 'prosody', 'content'].includes(item.dimension)
    ? item.dimension
    : 'other';

  return (
    <article className={`rp-card rp-card-${dimensionKey}`}>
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
        <span className={`rp-badge rp-badge-${severityKey}`} aria-label={`严重程度 ${item.severity}`}>
          {item.severity}
          {severityText ? ` · ${severityText}` : ''}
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
    </article>
  );
}

export default function ReportPage({
  data,
  onBack,
  isDemo = false,
  audioUrl = null,
  plan = null,
  planError = '',
  onGoTraining,
}) {
  const [replayMessage, setReplayMessage] = useState('');
  const [showTranscript, setShowTranscript] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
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
  const skillStates = data && Array.isArray(data.skill_states) ? data.skill_states : [];
  const durationSec = sessionMeta ? sessionMeta.duration_sec : null;
  const anxietyBefore = sessionMeta ? sessionMeta.anxiety_before : null;
  const overallLevel = data ? data.overall_scaffold_level : null;

  return (
    <main className="rp-page">
      <header className="rp-topbar">
        <button type="button" className="rp-back" onClick={onBack} aria-label="返回上一页">
          <ArrowLeftIcon />
          <span>返回</span>
        </button>
        <div className="rp-topbar-title">
          <h1>诊断报告</h1>
          <p>逐条可回源的 OIS 反馈</p>
        </div>
      </header>

      {isDemo ? (
        <p className="rp-banner">演示数据（DEV-ONLY）· 仅用于预览页面渲染，不代表真实诊断结果</p>
      ) : null}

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

      {transcript && transcript.full_text && !isDemo ? (
        <section className="rp-transcript">
          <button
            type="button"
            className="rp-link"
            onClick={() => setShowTranscript((value) => !value)}
          >
            {showTranscript ? '收起逐字稿' : '查看逐字稿（transcript.full_text）'}
          </button>
          {showTranscript ? <p className="rp-transcript-text">{transcript.full_text}</p> : null}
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

      {!isDemo ? (
        <PlanSection plan={plan} planError={planError} onGoTraining={onGoTraining} />
      ) : null}

      {skillStates.length > 0 ? (
        <section className="rp-skills">
          <h2 className="rp-skills-title">本次技能状态</h2>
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
        </section>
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

      <details className="rp-json">
        <summary>查看后端原始 JSON（调试）</summary>
        <pre className="rp-json-pre">{JSON.stringify(data, null, 2)}</pre>
      </details>

      <p className="rp-hint">
        卡片按后端返回顺序展示；OIS 三段与 evidence_ref 均为只读，页面不改写任何诊断文本。
        {audioUrl
          ? '「重听此处」从对应秒数播放你刚才的本地录音，音频不会上传。'
          : isDemo
            ? '当前为演示数据，没有真实录音；「重听此处」只显示秒数定位提示。'
            : '本次没有可回放的本地录音。'}
      </p>
    </main>
  );
}
