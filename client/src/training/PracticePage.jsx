import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeftIcon, TrashIcon } from '../components/icons.jsx';
import {
  DEFAULT_SCENARIO_PARAMS,
  describeError,
  postDiagnose,
} from '../api/diagnose.js';
import { describeTrainingError, submitDrill } from '../api/training.js';
import { MIN_RECORD_SECONDS, WavRecorder } from '../audio/wavRecorder.js';
import { levelText, skillPlainName } from '../labels.js';
import { readSettings } from '../settings.js';
import MiniClip from '../visual/MiniClip.jsx';
import { FRAMING_LABEL } from '../visual/visualMetrics.js';
import { scriptForDrill } from './drillScripts.js';
import ContextTip from '../onboarding/ContextTip.jsx';
import PolishPanel from '../components/PolishPanel.jsx';
import './practice.css';

/**
 * Dedicated drill practice page with a reading script and plain-language
 * analysis dialog.
 *
 * The user reads the on-screen English script while recording. The exact
 * edited text is sent as `reference_text` to POST /diagnose; the backend
 * generates the DiagnosisResult, and POST /drills/{id}/submit decides pass/fail
 * from cached numeric features. This page only displays backend-returned OIS
 * strings verbatim, grouped by severity into praise and improvement blocks
 * with display-only colours. No OIS text or skill status is generated here.
 */

const SEGMENT_META = Object.freeze([
  { key: 'eye_contact_ratio', label: '看向镜头', threshold: 0.6 },
  { key: 'head_down_ratio', label: '低头看稿', threshold: 0.3 },
  { key: 'gesture_activity', label: '手势', threshold: 0.2 },
  { key: 'expression_variety', label: '表情变化', threshold: 0.25 },
]);

const PHASE_LABEL = Object.freeze({
  ready: '开始练习录音',
  requesting: '正在申请麦克风…',
  recording: '停止并提交分析',
  analyzing: '正在生成分析…',
  failed: '重新录音',
});

function formatScore(value) {
  return typeof value === 'number' ? value.toFixed(2) : '—';
}

function formatTimeRange(range) {
  if (!Array.isArray(range) || range.length !== 2) return '';
  const start = Number(range[0]);
  const end = Number(range[1]);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '';
  return `${start.toFixed(1)}—${end.toFixed(1)} 秒`;
}

function FrameCompare({ frames }) {
  if (!Array.isArray(frames) || frames.length === 0) return null;
  return (
    <div className="pc-frame-grid">
      {frames.map((frame, index) => {
        const at = Number(frame && frame.atSec);
        const label = Number.isFinite(at) ? Math.round(at) : index;
        const segment = frame && frame.segment;
        const clipFrames = Array.isArray(frame && frame.frames) ? frame.frames : [];
        return (
          <figure className="pc-frame" key={`${label}-${index}`}>
            <MiniClip
              frames={clipFrames}
              fallback={frame && frame.dataUrl ? frame.dataUrl : ''}
              alt={`第 ${label} 秒的镜头小视频`}
            />
            <figcaption>
              <span>第 {label} 秒{clipFrames.length > 1 ? ` · ${clipFrames.length} 帧小视频` : ''}</span>
              <span className="pc-frame-num">#{index + 1}</span>
            </figcaption>
            {segment ? (
              <div className="pc-frame-seg">
                {SEGMENT_META.map((meta) => {
                  const raw = Number(segment[meta.key]);
                  const valid = Number.isFinite(raw);
                  const pct = valid ? Math.round(Math.max(0, Math.min(1, raw)) * 100) : 0;
                  const line = Math.round(meta.threshold * 100);
                  const good = meta.key === 'head_down_ratio' ? pct <= line : pct >= line;
                  return (
                    <div className="pc-seg-row" key={meta.key}>
                      <span className="pc-seg-label">{meta.label}</span>
                      <span className="pc-seg-track" aria-hidden="true">
                        <span
                          className={`pc-seg-fill ${good ? 'is-good' : 'is-warn'}`}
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
  );
}

const SEVERITY_LABEL = Object.freeze({
  high: '高 · 优先改（红）',
  medium: '中 · 值得改（橙）',
  low: '低 · 有空再改（绿）',
});

function OisBlock({ item, praise = false }) {
  const sev = ['high', 'medium', 'low'].includes(item.severity) ? item.severity : 'low';
  return (
    <article className={`pc-ois ${praise ? 'is-praise' : `is-improve sev-${sev}`}`}>
      <div className="pc-ois-head">
        <span className="pc-ois-tone">{praise ? '做得好' : SEVERITY_LABEL[sev]}</span>
        <span className="pc-ois-time">{formatTimeRange(item.time_range)}</span>
      </div>
      <div className="pc-ois-row">
        <span className="pc-ois-label">我听到 / 看到</span>
        <p>{item.observation}</p>
      </div>
      <div className="pc-ois-row">
        <span className="pc-ois-label">这会带来的影响</span>
        <p>{item.impact}</p>
      </div>
      <div className="pc-ois-row pc-ois-row-action">
        <span className="pc-ois-label">下一步这样做</span>
        <p>{item.suggestion}</p>
      </div>
    </article>
  );
}

const EVIDENCE_SUBSKILL = 'skill-evidence-0001';
const FACE_SUBSKILL = 'skill-visual-face';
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

function formatSecondsValue(sec) {
  return Number.isFinite(sec) ? `${sec.toFixed(1)} 秒` : '—';
}

function AspectCard({ aspect }) {
  const sev = ['high', 'medium', 'low'].includes(aspect.severity) ? aspect.severity : 'low';
  return (
    <div className={`pc-aspect sev-${sev}`}>
      <div className="pc-aspect-head">
        <span className="pc-aspect-label">{aspect.label}</span>
        <span className={`pc-aspect-status sev-${sev}`}>{aspect.status_label}</span>
      </div>
      <div className="pc-aspect-main">
        <strong>{aspect.measured_text}</strong>
        <span>参考区间 {aspect.target_text}</span>
      </div>
      <p className="pc-aspect-obs">{aspect.observation}</p>
    </div>
  );
}

function AnalysisDialog({ drill, analysis, onRetry, onBack, onOpenLibrary }) {
  const { diagnosis, submission, frames, visualMetrics } = analysis;
  const scriptText = analysis.scriptText || '';
  const items = Array.isArray(diagnosis && diagnosis.items) ? diagnosis.items : [];
  const evidenceItem = items.find((item) => item && item.sub_skill === EVIDENCE_SUBSKILL) || null;
  const faceItem = items.find((item) => item && item.sub_skill === FACE_SUBSKILL) || null;
  const audioPrompt =
    (submission && typeof submission.prompt === 'string' && submission.prompt) ||
    (evidenceItem ? promptFromText(evidenceItem.suggestion) : '');
  const facePrompt = faceItem ? promptFromText(faceItem.suggestion) || '请正视摄像头' : '';
  const evidenceState =
    submission && submission.evidence_state
      ? submission.evidence_state
      : evidenceItem
        ? 'blocked'
        : 'ok';
  const blocked = Boolean(audioPrompt) || ['silent', 'sparse', 'unknown'].includes(evidenceState);
  // Evidence / face-prompt items are shown in the top banner, not repeated as
  // ordinary OIS cards below.
  const shownItems = items.filter(
    (item) => item && item.sub_skill !== EVIDENCE_SUBSKILL && item.sub_skill !== FACE_SUBSKILL,
  );
  const praiseItems = shownItems.filter((item) => item.severity === 'low');
  const improveItems = shownItems.filter((item) => item.severity !== 'low');
  const passed = Boolean(submission && submission.passed === true);
  const reasons = Array.isArray(submission && submission.reasons)
    ? submission.reasons
    : [];
  const prosody =
    submission && submission.prosody && typeof submission.prosody === 'object'
      ? submission.prosody
      : null;
  const aspects = prosody && Array.isArray(prosody.aspects) ? prosody.aspects : [];
  const measured =
    prosody && prosody.measured && typeof prosody.measured === 'object' ? prosody.measured : null;
  const speechSec =
    measured && Number.isFinite(Number(measured.speech_sec))
      ? Number(measured.speech_sec)
      : evidenceState === 'silent'
        ? 0
        : null;
  const styleLabel = prosody && prosody.style_label ? prosody.style_label : '';
  const fullText = diagnosis && diagnosis.transcript
    ? diagnosis.transcript.full_text
    : '';
  const framing = visualMetrics && FRAMING_LABEL[visualMetrics.framing]
    ? visualMetrics.framing
    : '';
  const verdictClass = blocked ? 'is-block' : passed ? 'is-pass' : 'is-try';
  const verdictText = blocked ? '未计分' : passed ? '过关了' : '再练一次更稳';

  return (
    <div className="pc-dialog-backdrop" role="dialog" aria-modal="true" aria-label="本次练习分析">
      <div className="pc-dialog">
        <div className="pc-dialog-head">
          <div>
            <h2>{blocked ? '这一遍还没有可评的朗读' : '这次练得怎么样？'}</h2>
            <p>{drill.name} · {skillPlainName(drill.related_sub_skill) || drill.skill_label}</p>
          </div>
          <span className={`pc-verdict ${verdictClass}`}>{verdictText}</span>
        </div>

        {audioPrompt || facePrompt ? (
          <section className="pc-prompt-banner" role="alert">
            {audioPrompt ? (
              <div className="pc-prompt-item">
                <strong>{audioPrompt}</strong>
                {evidenceItem ? <p>{evidenceItem.observation}</p> : null}
                {evidenceItem ? (
                  <p className="pc-prompt-act">
                    {detailWithoutPrompt(evidenceItem.suggestion, audioPrompt) ||
                      evidenceItem.suggestion}
                  </p>
                ) : null}
              </div>
            ) : null}
            {facePrompt ? (
              <div className="pc-prompt-item">
                <strong>{facePrompt}</strong>
                {faceItem ? <p>{faceItem.observation}</p> : null}
                {faceItem ? (
                  <p className="pc-prompt-act">
                    {detailWithoutPrompt(faceItem.suggestion, facePrompt) || faceItem.suggestion}
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        <div className="pc-summary">
          <div className="pc-summary-item">
            <span>本次得分</span>
            <strong>{blocked ? '未计分' : formatScore(submission && submission.score)}</strong>
          </div>
          <div className="pc-summary-item">
            <span>实测有效发声</span>
            <strong>{formatSecondsValue(speechSec)}</strong>
          </div>
          <div className="pc-summary-item">
            <span>镜头小视频</span>
            <strong>{frames.length} 段</strong>
          </div>
          <div className="pc-summary-item">
            <span>系统诊断条目</span>
            <strong>{items.length} 条</strong>
          </div>
        </div>

        {aspects.length > 0 ? (
          <section className="pc-block pc-block-aspects">
            <h3>五维实测对照</h3>
            <p className="pc-block-lead">
              下面是本次录音的实测数值，和本地演讲参考库{styleLabel ? `（${styleLabel}）` : ''}
              的区间逐项对照；评析和建议都由这些实测数据得出。
            </p>
            <div className="pc-aspect-grid">
              {aspects.map((aspect) => (
                <AspectCard aspect={aspect} key={aspect.key} />
              ))}
            </div>
          </section>
        ) : null}

        <section className="pc-block pc-block-praise">
          <h3>夸奖与亮点</h3>
          <p className="pc-block-lead">
            {blocked
              ? '这一遍没有产生可计分的评价；按上面的提示重录一遍，再看这里。'
              : passed
                ? '这次过关了。下面是这次读得稳、可以保留的做法。'
                : '先看这次做得好的地方。'}
          </p>
          {praiseItems.length > 0 ? (
            praiseItems.map((item) => <OisBlock item={item} praise key={item.id} />)
          ) : (
            <p className="pc-block-empty">
              {blocked ? '还没有可夸奖的内容。' : '这次没有单独列出夸奖条目，往下看可以提升的地方。'}
            </p>
          )}
        </section>

        {!blocked || improveItems.length > 0 ? (
          <section className="pc-block pc-block-improve">
            <h3>可以提升的点</h3>
            {!blocked ? (
              <>
                <p className="pc-block-lead">
                  <b className="pc-sev-red">红色 = 优先改</b>　<b className="pc-sev-orange">橙色 = 值得改</b>　<b className="pc-sev-green">绿色 = 有空再改</b>
                </p>
                {reasons.length > 0 ? (
                  <div className="pc-reason-list">
                    {reasons.map((text, index) => (
                      <p className="pc-reason-line" key={`reason-${index}`}>{text}</p>
                    ))}
                  </div>
                ) : null}
              </>
            ) : null}
            {improveItems.length > 0 ? (
              improveItems.map((item) => <OisBlock item={item} key={item.id} />)
            ) : !blocked && reasons.length === 0 ? (
              <p className="pc-block-empty">这次没有需要重点修正的条目。</p>
            ) : null}
          </section>
        ) : null}

        {scriptText ? <PolishPanel script={scriptText} measured={measured} /> : null}

        {frames.length > 0 ? (
          <section className="pc-block pc-block-frames">
            <h3>抓拍小视频（{frames.length} 段对比）</h3>
            <p className="pc-block-lead">
              每段约 1 秒，自动循环播放；绿色达到参考线，橙色可以再照顾一下。只存在本机。
            </p>
            {framing ? (
              <p className="pc-frame-framing">
                摄像头取景：{FRAMING_LABEL[framing]}
                {framing === 'head'
                  ? ' · 只评眼神、低头和表情，不评手势'
                  : ' · 手势计入评价'}
              </p>
            ) : null}
            <FrameCompare frames={frames} />
          </section>
        ) : null}

        {fullText ? (
          <section className="pc-block pc-block-transcript">
            <h3>识别到的朗读内容</h3>
            <p>{fullText}</p>
          </section>
        ) : null}

        <div className="pc-dialog-actions">
          <button type="button" className="btn btn-primary" onClick={onRetry}>
            再练一次
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => onOpenLibrary(drill.related_sub_skill)}>
            看示范视频
          </button>
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            返回专业培训
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PracticePage({
  drill,
  sessionId,
  visual,
  onBack,
  onResult,
  onOpenLibrary,
}) {
  const [script, setScript] = useState(() => scriptForDrill(drill.id));
  const [phase, setPhase] = useState('ready');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const recorderRef = useRef(null);
  const timerRef = useRef(null);
  const visualRef = useRef(visual);
  visualRef.current = visual;

  const limitSec = Math.max(8, Math.min(120, Number(drill.duration_sec) || 30));
  const skillName = skillPlainName(drill.related_sub_skill);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopVisualSafely = useCallback(() => {
    const vs = visualRef.current;
    if (!vs || !vs.enabled) return { metrics: null, frames: [] };
    try {
      const metrics = vs.stop();
      const frames = vs.getUploadSnapshots ? vs.getUploadSnapshots() : [];
      return { metrics: metrics || null, frames: Array.isArray(frames) ? frames : [] };
    } catch (_) {
      return { metrics: null, frames: [] };
    }
  }, []);

  const stopAndAnalyze = useCallback(
    async (recorder) => {
      clearTimer();
      setPhase('analyzing');
      if (recorderRef.current === recorder) recorderRef.current = null;
      const { blob, durationSec, reason: stopReason } = await recorder.stop({ allowSilent: true });
      const visualInfo = stopVisualSafely();
      if (!blob || durationSec < MIN_RECORD_SECONDS) {
        setPhase('failed');
        setError(
          stopReason === 'silent' || stopReason === 'empty' || stopReason === 'decode'
            ? '没有录到声音，请检查麦克风是否被其他应用占用或静音，然后再录一遍。'
            : '录音太短（需至少 0.5 秒），请重新录一遍。',
        );
        return;
      }
      const readingText = script.trim();
      if (!readingText) {
        setPhase('failed');
        setError('参考稿不能为空，请填写英文稿子后再录。');
        return;
      }
      try {
        const diagnosis = await postDiagnose({
          blob,
          sessionId,
          referenceText: readingText,
          scenarioParams: DEFAULT_SCENARIO_PARAMS,
          visualMetrics: visualInfo.metrics || undefined,
        });
        const submission = await submitDrill({
          drillId: drill.id,
          sessionId,
          autoJudge: true,
        });
        setAnalysis({
          diagnosis,
          submission,
          frames: visualInfo.frames,
          visualMetrics: visualInfo.metrics,
          scriptText: readingText,
        });
        setPhase('done');
        setError('');
        setFullscreen(false);
        if (onResult) {
          try {
            await onResult(submission);
          } catch (_) {
            /* matrix refresh is non-fatal */
          }
        }
      } catch (err) {
        setPhase('failed');
        const hint = describeTrainingError(err);
        setError(hint && hint !== '请求失败，请稍后重试。' ? hint : describeError(err));
      }
    },
    [clearTimer, drill.id, onResult, script, sessionId, stopVisualSafely],
  );

  const handleDelete = useCallback(() => {
    clearTimer();
    if (recorderRef.current) {
      recorderRef.current.cancel();
      recorderRef.current = null;
    }
    stopVisualSafely();
    setElapsedSec(0);
    setPhase('ready');
    setError('');
    setNotice('已删除本次录音，可以重新录制。');
  }, [clearTimer, stopVisualSafely]);

  const handleToggle = useCallback(async () => {
    setError('');
    setNotice('');
    if (phase === 'requesting' || phase === 'analyzing') return;
    if (recorderRef.current) {
      await stopAndAnalyze(recorderRef.current);
      return;
    }
    if (!script.trim()) {
      setError('请先填好要朗读的英文稿子，再开始录音。');
      return;
    }
    setPhase('requesting');
    const recorder = new WavRecorder();
    try {
      // Open the camera first so the recording clock starts when the user can
      // actually see the recording state, matching the main recording flow.
      const vs = visualRef.current;
      if (vs && vs.enabled && vs.start) {
        const framing = readSettings().cameraFraming === 'head' ? 'head' : 'half';
        try {
          await vs.start({ durationHintSec: limitSec, framing, captureVideo: false });
        } catch (_) {
          /* camera failure degrades inside the hook and never blocks audio */
        }
      }
      await recorder.start({
        maxSeconds: limitSec,
        onLimitReached: () => {
          if (recorderRef.current === recorder) stopAndAnalyze(recorder);
        },
      });
      recorderRef.current = recorder;
      clearTimer();
      timerRef.current = window.setInterval(() => {
        if (recorderRef.current) setElapsedSec(recorderRef.current.elapsedSec);
      }, 100);
      setElapsedSec(0);
      setPhase('recording');
    } catch (err) {
      recorder.cancel();
      stopVisualSafely();
      setPhase('failed');
      const name = err && err.name ? err.name : '';
      setError(
        name === 'NotAllowedError'
          ? '麦克风权限被拒绝，请允许后再试。'
          : '无法开始录音，请检查麦克风权限后重试。',
      );
    }
  }, [clearTimer, limitSec, phase, script, stopAndAnalyze, stopVisualSafely]);

  const handleCopy = useCallback(async () => {
    const text = script.trim();
    if (!text) {
      setError('稿子是空的，先写一句英文再复制。');
      return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const input = document.createElement('textarea');
        input.value = text;
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setCopied(true);
      setError('');
      window.setTimeout(() => setCopied(false), 2200);
    } catch (_) {
      setError('复制失败，可以长按稿子手动复制。');
    }
  }, [script]);

  useEffect(
    () => () => {
      clearTimer();
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
      const vs = visualRef.current;
      if (vs && vs.enabled && vs.stop) {
        try {
          vs.stop();
        } catch (_) {
          /* ignore cleanup failure */
        }
      }
    },
    [clearTimer],
  );

  return (
    <main className="pc-page">
      <header className="pc-head">
        <button type="button" className="pc-back" onClick={onBack} aria-label="返回专业培训">
          <ArrowLeftIcon /> 返回
        </button>
        <div className="pc-head-title">
          <h1>{drill.name}</h1>
          <p>
            <span className={`pc-level pc-level-${drill.scaffold_level}`}>
              {levelText(drill.scaffold_level)}
            </span>
            {skillName ? `${skillName} · ` : ''}
            预计 {drill.duration_sec} 秒
          </p>
        </div>
      </header>

      {notice ? <p className="pc-notice" role="status">{notice}</p> : null}
      {error ? <p className="pc-error" role="alert">{error}</p> : null}

      <section className="pc-goal">
        <h2>这次练什么</h2>
        {drill.focus_description ? <p>{drill.focus_description}</p> : null}
        <p className="pc-criteria">通过标准：{drill.pass_criteria}</p>
      </section>

      <section className="pc-script-card">
        <div className="pc-script-head">
          <h2>朗读稿</h2>
          <div className="pc-script-actions">
            <button type="button" className="pc-mini-btn" onClick={handleCopy}>
              {copied ? '已复制' : '复制稿子'}
            </button>
            <button type="button" className="pc-mini-btn" onClick={() => setFullscreen(true)}>
              大字全屏看稿
            </button>
          </div>
        </div>
        <textarea
          className="pc-script-input"
          rows={3}
          value={script}
          disabled={phase === 'recording' || phase === 'analyzing'}
          onChange={(event) => setScript(event.target.value)}
          placeholder="输入或粘贴一段英文稿子…"
          aria-label="朗读稿子"
        />
        <p className="pc-script-hint">
          可以改成自己的句子；录完会按这份稿子检查有没有读全。
        </p>
      </section>

      <section className="pc-control">
        <div className="pc-timer">
          <strong>{elapsedSec.toFixed(1)} 秒</strong>
          <span>/ 最多 {limitSec} 秒</span>
          {phase === 'recording' && visual && visual.enabled ? (
            <span className="pc-cam-tag">镜头采样中（最多 6 段小视频）</span>
          ) : null}
        </div>
        <div className="pc-buttons">
          <button
            type="button"
            className={`pc-main-btn ${phase === 'recording' ? 'is-stop' : ''}`}
            disabled={phase === 'requesting' || phase === 'analyzing'}
            onClick={handleToggle}
            {...(phase === 'ready' ? { 'data-tip': 'practice-start' } : {})}
          >
            {PHASE_LABEL[phase] || PHASE_LABEL.ready}
          </button>
          {phase === 'recording' ? (
            <button type="button" className="pc-del-btn" onClick={handleDelete}>
              <TrashIcon /> 删除本次
            </button>
          ) : null}
        </div>
        <p className="pc-control-note">
          点「开始练习录音」再读，读完点「停止并提交分析」。
        </p>
      </section>

      {fullscreen ? (
        <div className="pc-fullscreen" role="dialog" aria-modal="true" aria-label="大字提词">
          <div className="pc-fullscreen-bar">
            <span>大字看稿 · {elapsedSec.toFixed(1)} 秒</span>
            <button type="button" className="pc-mini-btn" onClick={() => setFullscreen(false)}>
              收起大字
            </button>
          </div>
          <div className="pc-fullscreen-text">{script.trim() || '（稿子为空）'}</div>
          <div className="pc-fullscreen-actions">
            <button
              type="button"
              className={`pc-main-btn ${phase === 'recording' ? 'is-stop' : ''}`}
              disabled={phase === 'requesting' || phase === 'analyzing'}
              onClick={handleToggle}
            >
              {PHASE_LABEL[phase] || PHASE_LABEL.ready}
            </button>
            {phase === 'recording' ? (
              <button type="button" className="pc-del-btn" onClick={handleDelete}>
                <TrashIcon /> 删除本次
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {analysis ? (
        <AnalysisDialog
          drill={drill}
          analysis={analysis}
          onRetry={() => {
            setAnalysis(null);
            setPhase('ready');
            setElapsedSec(0);
            setError('');
            setNotice('');
          }}
          onBack={onBack}
          onOpenLibrary={(skill) => onOpenLibrary && onOpenLibrary(skill)}
        />
      ) : null}

      <ContextTip
        tipKey="practice-start"
        target='[data-tip="practice-start"]'
        text="点这里开始录音。照着稿子读，读完自动出分析。"
        ready={phase === 'ready' && !fullscreen}
        placement="above"
      />
    </main>
  );
}
