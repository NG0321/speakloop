import { useEffect, useRef, useState } from 'react';
import VisualPanel from '../visual/VisualPanel.jsx';
import { MicIcon, TrashIcon } from '../components/icons.jsx';
import { DURATION_OPTIONS, countWords, estimateSpeechSeconds } from './duration.js';
import { SCENARIO_PRESETS, matchPreset, scenarioSummary } from './scenarios.js';

/**
 * 演讲测试首页：参考稿 + 紧张自评 + 场景参数 + 摄像头辅助 + 录音状态。
 *
 * UI-only component: it never generates or rewrites any contract field.
 * Reference text and anxiety values are passed to App, which sends them
 * unchanged to POST /diagnose.
 */

const ANXIETY_LABEL = Object.freeze({
  1: '很放松',
  2: '比较放松',
  3: '一般',
  4: '有点紧张',
  5: '很紧张',
});

function formatEstimate(seconds) {
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes} 分钟` : `${minutes} 分 ${rest} 秒`;
}

function formatClock(seconds) {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(1).padStart(4, '0')}`;
}

export default function RecordPage({
  referenceText,
  onReferenceChange,
  anxietyBefore,
  onAnxietyChange,
  scenarioParams,
  onScenarioChange,
  onScenarioPreset,
  onOpenSettings,
  visual,
  cameraFraming = 'half',
  onFramingChange,
  limitSec,
  recommendedLimitSec,
  onLimitChange,
  phase,
  paused,
  elapsedSec,
  message,
  consentOpen,
  canRetry,
  latestReportId,
  onRequestStart,
  onConsentFullscreen,
  onConsentDirect,
  onConsentCancel,
  onStartNow,
  onCancelReady,
  onStop,
  onDeleteRecording,
  onRestartEngine,
  onPauseToggle,
  onEnterTeleprompter,
  onRetry,
  onRestart,
  onViewLatest,
}) {
  const textareaRef = useRef(null);
  const [refError, setRefError] = useState(false);
  // Clicking the 「自定义」 card switches the highlight to custom without
  // touching the five contract values; choosing a preset clears it.
  const [forceCustom, setForceCustom] = useState(false);
  const activePreset = forceCustom ? 'custom' : matchPreset(scenarioParams);
  const wordCount = countWords(referenceText);
  const estimateSec = estimateSpeechSeconds(referenceText);
  const recommendedSec = recommendedLimitSec || DURATION_OPTIONS[0];
  const neededSec = estimateSec > 0 ? Math.ceil(estimateSec * 1.15) : 0;
  const scriptTooLong = estimateSec > 0 && neededSec > 120;
  const capShorterThanEstimate = !scriptTooLong && estimateSec > 0 && limitSec < neededSec;

  useEffect(() => {
    if (refError && referenceText.trim()) setRefError(false);
  }, [refError, referenceText]);

  const handleStartClick = () => {
    if (!referenceText.trim()) {
      setRefError(true);
      const el = textareaRef.current;
      if (el) {
        el.focus();
        if (typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
      return;
    }
    setRefError(false);
    onRequestStart();
  };

  const showSession =
    phase === 'ready' ||
    phase === 'recording' ||
    phase === 'requesting' ||
    phase === 'uploading' ||
    phase === 'interrupted' ||
    (phase === 'failed' && canRetry);

  const isBusy = phase === 'requesting' || phase === 'uploading';

  return (
    <main className="rec-page">
      <header className="rec-hero">
        <span className="rec-logo" aria-hidden="true">
          <MicIcon />
        </span>
        <div className="rec-hero-text">
          <h1>SpeakLoop</h1>
          <p>AI 英语演讲陪练 · 先开口，再变好</p>
        </div>
      </header>

      {phase === 'done' && latestReportId && onViewLatest ? (
        <section className="rec-done-card">
          <div className="rec-done-text">
            <strong>上一次诊断已完成</strong>
            <span>报告已生成，可随时回看建议与培养方案。</span>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onViewLatest}>
            查看报告
          </button>
        </section>
      ) : null}

      {showSession ? (
        <section className="rec-card rec-session">
          {phase === 'ready' ? (
            <>
              <div className="rec-ready">
                <strong>准备就绪，还未开始录音</strong>
                <span>找好位置、调整好姿势和音量，准备好后点下方「开始录音」才会真正计时。</span>
              </div>
              <div className="rec-actions">
                <button type="button" className="btn btn-secondary" onClick={onCancelReady}>
                  取消
                </button>
                <button type="button" className="btn btn-primary" onClick={onStartNow}>
                  开始录音
                </button>
              </div>
            </>
          ) : null}

          {phase === 'recording' ? (
            <>
              <div className="rec-live">
                <span className={`rec-live-dot${paused ? ' is-paused' : ''}`} aria-hidden="true" />
                <div className="rec-live-text">
                  <strong>{paused ? '录音已暂停' : '正在录音'}</strong>
                  <span>{paused ? '点「继续」恢复录音' : '保持自然语速，结束后自动生成报告'}</span>
                </div>
              </div>
              <div className="rec-clock" aria-label="录音计时">
                <strong>{formatClock(elapsedSec)}</strong>
                <span> / {limitSec} 秒</span>
              </div>
              <div className="rec-script-preview" aria-label="当前参考稿">
                {referenceText}
              </div>
              <div className="rec-actions rec-actions-three">
                <button type="button" className="btn btn-secondary" onClick={onPauseToggle}>
                  {paused ? '继续' : '暂停'}
                </button>
                <button type="button" className="btn btn-danger" onClick={onDeleteRecording}>
                  <TrashIcon />
                  删除本次
                </button>
                <button type="button" className="btn btn-primary" onClick={onStop}>
                  停止并提交
                </button>
              </div>
              <button type="button" className="btn btn-ghost btn-block" onClick={onEnterTeleprompter}>
                全屏提词看稿
              </button>
              {visual && visual.enabled ? (
                <p className="rec-cam-hint" role="status">
                  {visual.status === 'running'
                    ? `摄像头辅助：正在本机采样（${cameraFraming === 'head' ? '只拍头，不评手势' : '半身 / 全身，评手势'}），结束时会留下最多 6 段约 1 秒的小视频（画面不上传）`
                    : visual.status === 'degraded'
                      ? `摄像头辅助未采集：${visual.message || '已降级，不影响录音'}`
                      : `摄像头辅助：${visual.statusLabel}`}
                </p>
              ) : null}
            </>
          ) : null}

          {phase === 'requesting' ? (
            <div className="rec-state">
              <span className="spinner" aria-hidden="true" />
              <strong>正在准备录音设备…</strong>
              <span>如果弹出麦克风或摄像头授权提示，请选择「允许」</span>
            </div>
          ) : null}

          {phase === 'uploading' ? (
            <div className="rec-state">
              <span className="spinner" aria-hidden="true" />
              <strong>正在上传录音并生成诊断报告…</strong>
              <span>稍等片刻，完成后会自动打开报告</span>
            </div>
          ) : null}

          {phase === 'interrupted' ? (
            <div className="rec-state">
              <strong className="rec-state-warn">录音被中断</strong>
              <span>{message || '已中断，可重新录一次。'}</span>
              <button type="button" className="btn btn-primary btn-block" onClick={onRestart}>
                重新开始
              </button>
            </div>
          ) : null}

          {phase === 'failed' && canRetry ? (
            <div className="rec-state">
              <strong className="rec-state-error">上传失败</strong>
              <span>{message || '网络不稳定，本地录音已保留，可直接重试。'}</span>
              <div className="rec-actions">
                <button type="button" className="btn btn-secondary" onClick={onRestart}>
                  重新录制
                </button>
                <button type="button" className="btn btn-primary" onClick={onRetry}>
                  重试上传
                </button>
              </div>
              <div className="rec-actions">
                {onRestartEngine ? (
                  <button type="button" className="btn btn-secondary" onClick={onRestartEngine}>
                    重启引擎
                  </button>
                ) : null}
                <button type="button" className="btn btn-danger" onClick={onDeleteRecording}>
                  <TrashIcon />
                  删除本次录音
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : (
        <>
          {(phase === 'idle' || phase === 'stopped') && message && !consentOpen ? (
            <p className="rec-alert" role="alert">{message}</p>
          ) : null}

          <section className="rec-card">
            <div className="rec-card-head">
              <h2>英文参考稿</h2>
              <span className="rec-required">必填</span>
            </div>
            <textarea
              ref={textareaRef}
              className={`rec-textarea${refError ? ' has-error' : ''}`}
              rows={5}
              placeholder="粘贴或输入你准备朗读的英文演讲稿…"
              value={referenceText}
              aria-invalid={refError}
              aria-label="英文参考稿（必填）"
              onChange={(event) => onReferenceChange(event.target.value)}
            />
            {refError ? (
              <p className="rec-error" role="alert">请先填写英文参考稿，再开始测试。</p>
            ) : (
              <p className="rec-hint">系统会对照这份稿件，检查本次朗读是否偏离文本。</p>
            )}
          </section>

          <section className="rec-card">
            <h2>练习前紧张度</h2>
            <p className="rec-hint">1 很放松 · 5 很紧张，记录你开口前的状态。</p>
            <div className="anxiety-row" role="radiogroup" aria-label="练习前紧张自评">
              {[1, 2, 3, 4, 5].map((value) => {
                const active = anxietyBefore === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`anxiety-chip${active ? ' is-active' : ''}`}
                    onClick={() => onAnxietyChange(value)}
                  >
                    <strong>{value}</strong>
                    <span>{ANXIETY_LABEL[value]}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="rec-card">
            <div className="rec-card-head">
              <h2>这次大概读多久</h2>
              <span className="rec-optional">按稿估算 · 可修改</span>
            </div>
            {wordCount > 0 ? (
              <p className="rec-hint">
                参考稿共 {wordCount} 个词，按正常朗读语速估算约 {formatEstimate(estimateSec)}；推荐上限 {recommendedSec} 秒。到上限会自动停止并直接生成报告。
              </p>
            ) : (
              <p className="rec-hint">
                填好参考稿后会自动估算朗读时长；也可以先选一个录音上限，到点自动停止并生成报告。
              </p>
            )}
            <div className="rec-duration-row" role="radiogroup" aria-label="录音时长上限">
              {DURATION_OPTIONS.map((sec) => {
                const active = limitSec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`rec-dur-chip${active ? ' is-active' : ''}`}
                    onClick={() => onLimitChange(sec)}
                  >
                    <strong>{sec} 秒</strong>
                    {wordCount > 0 && sec === recommendedSec ? (
                      <span className="rec-dur-badge">推荐</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            {scriptTooLong ? (
              <p className="rec-dur-warn" role="alert">
                按当前稿件估算约 {formatEstimate(estimateSec)}，超过了单次录音 120 秒的上限：建议先把稿子精简到 120 秒以内。本次最多录到 120 秒会自动停止并生成报告。
              </p>
            ) : null}
            {capShorterThanEstimate ? (
              <p className="rec-dur-warn" role="status">
                你选了 {limitSec} 秒，比按稿件估算的 {formatEstimate(estimateSec)} 短：读到 {limitSec} 秒会自动停止并生成报告，可能读不完稿子。
              </p>
            ) : null}
          </section>

          <section className="rec-card rec-scene">
            <div className="rec-card-head">
              <h2>演讲场景模拟</h2>
              <span className="rec-optional">按真实场合评估</span>
            </div>
            <p className="rec-hint">
              选一个最接近你真实上台的场合，系统会按这个场合的限时、观众人数、环境噪声和提问压力来评估你的表现。
            </p>
            <div className="rec-scene-grid" role="radiogroup" aria-label="演讲场景">
              {SCENARIO_PRESETS.map((preset) => {
                const active = activePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`rec-scene-opt${active ? ' is-active' : ''}`}
                    onClick={() => {
                      setForceCustom(false);
                      if (onScenarioPreset) onScenarioPreset(preset.id);
                    }}
                  >
                    <span className="rec-scene-ic" aria-hidden="true">
                      {preset.icon}
                    </span>
                    <span className="rec-scene-text">
                      <strong>{preset.title}</strong>
                      <span>{preset.desc}</span>
                    </span>
                    {active ? (
                      <span className="rec-scene-check" aria-hidden="true">
                        ✓
                      </span>
                    ) : null}
                  </button>
                );
              })}
              <button
                type="button"
                role="radio"
                aria-checked={activePreset === 'custom'}
                className={`rec-scene-opt rec-scene-opt-custom${activePreset === 'custom' ? ' is-active' : ''}`}
                onClick={() => setForceCustom(true)}
              >
                <span className="rec-scene-ic" aria-hidden="true">
                  ⚙️
                </span>
                <span className="rec-scene-text">
                  <strong>自定义</strong>
                  <span>自己调整限时、观众人数等参数</span>
                </span>
                {activePreset === 'custom' ? (
                  <span className="rec-scene-check" aria-hidden="true">
                    ✓
                  </span>
                ) : null}
              </button>
            </div>
            <p className="rec-scene-summary">
              当前场景参数：{scenarioSummary(scenarioParams)}
            </p>

            <details className="rec-scene-advanced" open={activePreset === 'custom'}>
              <summary>微调场景参数</summary>
              <div className="rec-scenario">
                <label>
                  限时秒数（0 表示不限时）
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={scenarioParams.time_pressure}
                    onChange={(event) => {
                      setForceCustom(true);
                      onScenarioChange('time_pressure', Math.max(0, Number(event.target.value) || 0));
                    }}
                  />
                </label>
                <label>
                  观众人数
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={scenarioParams.audience_size}
                    onChange={(event) => {
                      setForceCustom(true);
                      onScenarioChange(
                        'audience_size',
                        Math.max(0, Math.floor(Number(event.target.value) || 0)),
                      );
                    }}
                  />
                </label>
                <label>
                  环境噪声
                  <select
                    value={scenarioParams.noise_level}
                    onChange={(event) => {
                      setForceCustom(true);
                      onScenarioChange('noise_level', event.target.value);
                    }}
                  >
                    <option value="quiet">安静</option>
                    <option value="moderate">有点嘈杂</option>
                    <option value="noisy">很嘈杂</option>
                  </select>
                </label>
                <label className="inline">
                  <input
                    type="checkbox"
                    checked={scenarioParams.interruption}
                    onChange={(event) => {
                      setForceCustom(true);
                      onScenarioChange('interruption', event.target.checked);
                    }}
                  />
                  演讲可能被打断
                </label>
                <label className="inline">
                  <input
                    type="checkbox"
                    checked={scenarioParams.qa_pressure}
                    onChange={(event) => {
                      setForceCustom(true);
                      onScenarioChange('qa_pressure', event.target.checked);
                    }}
                  />
                  现场可能有提问
                </label>
              </div>
            </details>

            <div className="rec-devices">
              <div className="rec-device">
                <span className="rec-device-ic" aria-hidden="true">
                  🎙
                </span>
                <div className="rec-device-text">
                  <strong>麦克风</strong>
                  <span>每次测试默认开启</span>
                </div>
              </div>
              <div className="rec-device">
                <span className="rec-device-ic" aria-hidden="true">
                  📷
                </span>
                <div className="rec-device-text">
                  <strong>
                    摄像头
                    <span className={`rec-device-tag${visual.enabled ? ' is-on' : ''}`}>
                      {visual.enabled ? '已开启' : '已关闭'}
                    </span>
                  </strong>
                  <span>
                    {visual.enabled
                      ? `录音时自动抓拍并分析眼神、${cameraFraming === 'head' ? '表情（当前只拍头，不评手势）' : '手势和表情'}`
                      : '只录音，报告里不会出现镜头表现'}
                  </span>
                </div>
                <button type="button" className="rec-device-btn" onClick={onOpenSettings}>
                  去设置
                </button>
              </div>
            </div>

            <details className="rec-cam-advanced">
              <summary>摄像头状态与调试（开启时自动采集，画面不上传）</summary>
              <div className="rec-visual-wrap">
                <VisualPanel
                  enabled={visual.enabled}
                  status={visual.status}
                  statusLabel={visual.statusLabel}
                  message={visual.message}
                  metrics={visual.metrics}
                  devInjected={visual.devInjected}
                  onToggle={visual.toggle}
                  onRetry={visual.retry}
                  onInjectDev={visual.injectDevMetrics}
                />
              </div>
            </details>
          </section>

          <button
            type="button"
            className="btn btn-primary btn-hero rec-start-btn"
            onClick={handleStartClick}
            disabled={isBusy}
          >
            <MicIcon />
            开始演讲测试
          </button>
          <p className="rec-footnote">录音上限 {limitSec} 秒（可在上方调整）；结束后自动上传并生成诊断报告。</p>
        </>
      )}

      {consentOpen ? (
        <div
          className="sheet-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) onConsentCancel();
          }}
        >
          <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="consent-title">
            <h3 id="consent-title">准备开始了，先确认两件事</h3>
            {visual && visual.enabled ? (
              <div className="sheet-framing">
                <p className="sheet-framing-title">① 摄像头这次拍到哪里？（决定要不要评手势）</p>
                <div className="framing-options" role="radiogroup" aria-label="摄像头取景范围">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={cameraFraming !== 'head'}
                    className={`framing-option${cameraFraming !== 'head' ? ' is-active' : ''}`}
                    onClick={() => onFramingChange && onFramingChange('half')}
                  >
                    <strong>半身 / 全身</strong>
                    <span>能拍到上半身和手：会评价眼神、手势、表情</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={cameraFraming === 'head'}
                    className={`framing-option${cameraFraming === 'head' ? ' is-active' : ''}`}
                    onClick={() => onFramingChange && onFramingChange('head')}
                  >
                    <strong>只拍头部</strong>
                    <span>只拍到大头：只看眼神、低头和表情，不评价手势</span>
                  </button>
                </div>
                <p className="sheet-framing-note">
                  系统还会自动识别画面里实际拍到了什么：如果只拍到头部，就不会给手势打分。场景也会影响侧重——竞赛演讲更看重眼神对视，做报告更看重肢体语言。
                </p>
              </div>
            ) : null}
            <p className="sheet-framing-title">
              {visual && visual.enabled ? '② 要用全屏提词吗？' : '要用全屏提词吗？'}
            </p>
            <p>
              现在只是进入准备状态，不会马上开始录音：下一步还要再点一次「开始录音」才会计时和抓拍。全屏提词时参考稿字号更大、更好读，屏幕底部有「暂停 / 提交」按钮。
            </p>
            <div className="sheet-actions">
              <button type="button" className="btn btn-primary btn-block" onClick={onConsentFullscreen}>
                全屏提词（推荐）
              </button>
              <button type="button" className="btn btn-secondary btn-block" onClick={onConsentDirect}>
                普通录音页面
              </button>
              <button type="button" className="btn btn-ghost btn-block" onClick={onConsentCancel}>
                取消
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
