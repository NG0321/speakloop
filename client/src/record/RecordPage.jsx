import { useEffect, useRef, useState } from 'react';
import VisualPanel from '../visual/VisualPanel.jsx';
import {
  BriefcaseIcon,
  ChartIcon,
  ExamIcon,
  FramingHalfIcon,
  FramingHeadIcon,
  MicIcon,
  SlidersIcon,
  TrashIcon,
  TrophyIcon,
} from '../components/icons.jsx';
import { DURATION_OPTIONS, countWords, estimateSpeechSeconds } from './duration.js';
import { SCENARIO_PRESETS, matchPreset, paramsEqual, scenarioSummary } from './scenarios.js';
import {
  CUSTOM_NAME_MAX,
  MAX_CUSTOM_SCENARIOS,
  listCustomScenarios,
  removeCustomScenario,
  saveCustomScenario,
} from './scenarioStore.js';
import { DEFAULT_SCENARIO_PARAMS } from '../api/diagnose.js';

/**
 * 演讲测试首页：参考稿 + 时长 + 紧张度 + 场景 + 镜头 + 录音状态。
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

const SCENE_ICON = Object.freeze({
  interview: BriefcaseIcon,
  oral_exam: ExamIcon,
  contest: TrophyIcon,
  report: ChartIcon,
});

const SCENE_SHORT = Object.freeze({
  interview: '求职面试',
  oral_exam: '口语考试',
  contest: '演讲比赛',
  report: '做报告',
});

const CAMERA_MODES = Object.freeze([
  { id: 'off', label: '关闭' },
  { id: 'head', label: '只拍头' },
  { id: 'half', label: '半身 / 全身' },
]);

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
  onScenarioApply,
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
  onConsentStart,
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
  onImportMedia,
}) {
  const textareaRef = useRef(null);
  const importInputRef = useRef(null);
  const sceneDetailsRef = useRef(null);
  const delTimerRef = useRef(null);
  const [refError, setRefError] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  // Scenario selection:
  // - forceCustom: the 「自定义」 tile (or a manual edit) is the active choice;
  // - sceneOpen: the detail panel is expanded (opened by tapping 自定义);
  // - savedScenarios: user-named scenarios read from this device's storage.
  const [forceCustom, setForceCustom] = useState(false);
  const [sceneOpen, setSceneOpen] = useState(false);
  const [savedScenarios, setSavedScenarios] = useState(() => listCustomScenarios());
  const [sceneName, setSceneName] = useState('');
  const [sceneMsg, setSceneMsg] = useState('');
  const [confirmDelId, setConfirmDelId] = useState('');
  // Preferred reading layout chosen in the pre-start sheet.
  const [viewMode, setViewMode] = useState('direct');
  const matchedPreset = matchPreset(scenarioParams);
  const matchedSaved =
    !forceCustom && matchedPreset === 'custom'
      ? savedScenarios.find((item) => paramsEqual(item.params, scenarioParams)) || null
      : null;
  const isDefaultParams = !forceCustom && matchedPreset === 'custom' && !matchedSaved
    && paramsEqual(scenarioParams, DEFAULT_SCENARIO_PARAMS);
  const activeKey = forceCustom
    ? 'custom'
    : matchedPreset !== 'custom'
      ? matchedPreset
      : matchedSaved
        ? matchedSaved.id
        : 'none';
  const sceneLabel =
    activeKey === 'custom'
      ? '自定义'
      : activeKey === 'none'
        ? '未选（默认）'
        : matchedSaved
          ? matchedSaved.name
          : SCENE_SHORT[activeKey] || '';
  const wordCount = countWords(referenceText);
  const estimateSec = estimateSpeechSeconds(referenceText);
  const recommendedSec = recommendedLimitSec || DURATION_OPTIONS[0];
  const neededSec = estimateSec > 0 ? Math.ceil(estimateSec * 1.15) : 0;
  const scriptTooLong = estimateSec > 0 && neededSec > 120;
  const capShorterThanEstimate = !scriptTooLong && estimateSec > 0 && limitSec < neededSec;

  const cameraMode = !visual || !visual.enabled ? 'off' : cameraFraming === 'head' ? 'head' : 'half';
  const cameraNote =
    cameraMode === 'off'
      ? '只录音，报告里不会出现镜头部分。'
      : cameraMode === 'head'
        ? '只看眼神、低头和表情，不评手势。画面只在本机处理。'
        : '看眼神、手势和表情。画面只在本机处理。';
  const cameraDegraded = visual && visual.enabled && visual.status === 'degraded';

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

  // 「从相册导入」: hand the picked gallery audio/video file to App, which
  // decodes it locally and runs the same diagnosis as a live recording.
  const handleImportClick = () => {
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
    if (importInputRef.current) importInputRef.current.click();
  };

  const handleImportPick = (event) => {
    const input = event && event.target;
    const file = input && input.files && input.files[0];
    if (input) input.value = '';
    if (!file || !onImportMedia) return;
    setImportBusy(true);
    Promise.resolve(onImportMedia(file)).finally(() => setImportBusy(false));
  };

  const handleCameraMode = (mode) => {
    if (!visual || !visual.setCameraPreference) return;
    if (mode === 'off') {
      visual.setCameraPreference(false);
      return;
    }
    if (!visual.enabled) visual.setCameraPreference(true);
    if (onFramingChange) onFramingChange(mode);
  };

  const applyScenarioParams = (params) => {
    if (onScenarioApply) onScenarioApply({ ...params });
  };

  const clearDelTimer = () => {
    if (delTimerRef.current) {
      window.clearTimeout(delTimerRef.current);
      delTimerRef.current = null;
    }
  };

  useEffect(() => () => clearDelTimer(), []);

  // Tapping 「自定义」 (tile or the right-hand label) selects custom mode AND
  // immediately opens the detail panel, so it never looks like a dead tap.
  const openCustomPanel = () => {
    setForceCustom(true);
    setSceneOpen(true);
    setSceneMsg('');
    window.setTimeout(() => {
      const el = sceneDetailsRef.current;
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, 60);
  };

  const handlePresetClick = (presetId) => {
    clearDelTimer();
    setConfirmDelId('');
    setSceneMsg('');
    // Tapping the active preset again cancels the selection.
    if (!forceCustom && activeKey === presetId) {
      setForceCustom(false);
      setSceneOpen(false);
      applyScenarioParams(DEFAULT_SCENARIO_PARAMS);
      return;
    }
    setForceCustom(false);
    setSceneOpen(false);
    if (onScenarioPreset) onScenarioPreset(presetId);
  };

  const handleSavedScenarioClick = (scenario) => {
    clearDelTimer();
    setConfirmDelId('');
    setSceneMsg('');
    setForceCustom(false);
    setSceneOpen(false);
    applyScenarioParams(scenario.params);
  };

  const handleClearScene = () => {
    clearDelTimer();
    setConfirmDelId('');
    setSceneMsg('');
    setForceCustom(false);
    setSceneOpen(false);
    applyScenarioParams(DEFAULT_SCENARIO_PARAMS);
  };

  const handleSaveScene = () => {
    const result = saveCustomScenario(sceneName, scenarioParams);
    if (!result.ok) {
      setSceneMsg(
        result.error === 'EMPTY_NAME'
          ? '先给这个场景起个名字，再点保存。'
          : result.error === 'FULL'
            ? `最多保存 ${MAX_CUSTOM_SCENARIOS} 个场景，请先删掉不用的。`
            : '保存失败：本机存储不可用。',
      );
      return;
    }
    setSavedScenarios(result.list);
    setSceneName('');
    setSceneMsg(
      result.updated
        ? `已更新「${result.scenario.name}」，下次直接点它就能用。`
        : `已保存「${result.scenario.name}」，下次点一下磁贴就能直接用。`,
    );
  };

  const handleRemoveSaved = (scenario) => {
    if (confirmDelId !== scenario.id) {
      clearDelTimer();
      setConfirmDelId(scenario.id);
      delTimerRef.current = window.setTimeout(() => {
        delTimerRef.current = null;
        setConfirmDelId('');
      }, 3500);
      return;
    }
    clearDelTimer();
    setConfirmDelId('');
    const result = removeCustomScenario(scenario.id);
    if (result.ok) {
      setSavedScenarios(result.list);
      setSceneMsg(`已删除场景「${scenario.name}」。`);
    } else {
      setSceneMsg('删除失败：本机存储不可用。');
    }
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
        <div className="rec-hero-text">
          <h1>SpeakLoop</h1>
          <p>把稿子读一遍，看看哪里会卡住。</p>
        </div>
        <span className="rec-hero-mark" aria-hidden="true">
          <MicIcon />
        </span>
      </header>

      {phase === 'done' && latestReportId && onViewLatest ? (
        <section className="rec-done-card">
          <div className="rec-done-text">
            <strong>上一次报告已生成</strong>
            <span>随时可以回看建议。</span>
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
                <strong>准备就绪，还没开始录音</strong>
                <span>点下方「开始录音」后才会计时和抓拍。</span>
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
                  <span>{paused ? '点「继续」接着读' : '保持自己的语速，读完自动出报告'}</span>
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
                    ? `镜头：${cameraFraming === 'head' ? '只拍头，不评手势' : '半身 / 全身，评手势'}，录像只存本机（最多保留 2 分钟）`
                    : visual.status === 'degraded'
                      ? `镜头未采集：${visual.message || '不影响录音'}`
                      : `镜头：${visual.statusLabel}`}
                </p>
              ) : null}
            </>
          ) : null}

          {phase === 'requesting' ? (
            <div className="rec-state">
              <span className="spinner" aria-hidden="true" />
              <strong>正在准备录音设备…</strong>
              <span>弹出麦克风或摄像头授权时，请选「允许」</span>
            </div>
          ) : null}

          {phase === 'uploading' ? (
            <div className="rec-state">
              <span className="spinner" aria-hidden="true" />
              <strong>正在生成报告…</strong>
              <span>完成后会自动打开报告</span>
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
              <span>{message || '本地录音已保留，可以直接重试。'}</span>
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

          <section className="rec-paper" data-tour="script">
            <label className="rec-paper-label" htmlFor="rec-script">
              英文稿子
            </label>
            <textarea
              id="rec-script"
              ref={textareaRef}
              className={`rec-textarea${refError ? ' has-error' : ''}`}
              rows={6}
              placeholder="把要读的英文稿贴在这里"
              value={referenceText}
              aria-invalid={refError}
              onChange={(event) => onReferenceChange(event.target.value)}
            />
            <div className="rec-paper-foot">
              {refError ? (
                <strong className="rec-paper-error" role="alert">先填稿子，再开始测试</strong>
              ) : (
                <span>
                  {wordCount > 0
                    ? `${wordCount} 个词 · 约 ${formatEstimate(estimateSec)} 读完`
                    : '输入后自动估算朗读时间'}
                </span>
              )}
            </div>
          </section>

          <section className="rec-field">
            <div className="rec-field-head">
              <h2>读多久</h2>
              <span className="rec-field-value">最多 {limitSec} 秒</span>
            </div>
            <div className="rec-duration-row" role="radiogroup" aria-label="录音时长上限">
              {DURATION_OPTIONS.map((sec) => {
                const active = limitSec === sec;
                const recommended = wordCount > 0 && sec === recommendedSec;
                return (
                  <button
                    key={sec}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={recommended ? `${sec} 秒（按稿推荐）` : `${sec} 秒`}
                    className={`rec-dur-chip${active ? ' is-active' : ''}${recommended ? ' is-recommended' : ''}`}
                    onClick={() => onLimitChange(sec)}
                  >
                    <strong>{sec}</strong>
                    <span>秒</span>
                  </button>
                );
              })}
            </div>
            {scriptTooLong ? (
              <p className="rec-dur-warn" role="alert">
                按稿估算约 {formatEstimate(estimateSec)}，超过单次 120 秒上限：建议精简稿子；到 120 秒会自动停止并出报告。
              </p>
            ) : null}
            {capShorterThanEstimate ? (
              <p className="rec-dur-warn" role="status">
                比按稿估算的 {formatEstimate(estimateSec)} 短：读到 {limitSec} 秒会自动停止，可能读不完。
              </p>
            ) : null}
          </section>

          <section className="rec-field">
            <div className="rec-field-head">
              <h2>开口前有多紧张</h2>
              <span className="rec-field-value">{ANXIETY_LABEL[anxietyBefore]}</span>
            </div>
            <div className="rec-scale" role="radiogroup" aria-label="练习前紧张自评">
              {[1, 2, 3, 4, 5].map((value) => {
                const active = anxietyBefore === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={`${value} ${ANXIETY_LABEL[value]}`}
                    className={`rec-scale-step${active ? ' is-active' : ''}`}
                    onClick={() => onAnxietyChange(value)}
                  >
                    {value}
                  </button>
                );
              })}
            </div>
            <div className="rec-scale-ends" aria-hidden="true">
              <span>很放松</span>
              <span>很紧张</span>
            </div>
          </section>

          <section className="rec-field" data-tour="scene">
            <div className="rec-field-head">
              <h2>当作什么场合</h2>
              <button
                type="button"
                className="rec-field-value rec-scene-jump"
                onClick={openCustomPanel}
                aria-label="自定义场景，打开场景细节"
              >
                {sceneLabel}
              </button>
            </div>
            <div className="rec-scene-grid" role="radiogroup" aria-label="演讲场景">
              {SCENARIO_PRESETS.map((preset) => {
                const Icon = SCENE_ICON[preset.id] || SlidersIcon;
                const active = activeKey === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`rec-scene-opt${active ? ' is-active' : ''}`}
                    onClick={() => handlePresetClick(preset.id)}
                  >
                    <span className="rec-scene-ic" aria-hidden="true">
                      <Icon />
                    </span>
                    <strong>{SCENE_SHORT[preset.id] || preset.title}</strong>
                  </button>
                );
              })}
              {savedScenarios.map((scenario) => {
                const active = activeKey === scenario.id;
                const armed = confirmDelId === scenario.id;
                return (
                  <div className="rec-scene-slot" key={scenario.id}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`rec-scene-opt is-saved${active ? ' is-active' : ''}`}
                      onClick={() => handleSavedScenarioClick(scenario)}
                    >
                      <span className="rec-scene-ic" aria-hidden="true">
                        <SlidersIcon />
                      </span>
                      <strong>{scenario.name}</strong>
                    </button>
                    <button
                      type="button"
                      className={`rec-scene-del${armed ? ' is-armed' : ''}`}
                      aria-label={armed ? `确认删除场景 ${scenario.name}` : `删除场景 ${scenario.name}`}
                      onClick={() => handleRemoveSaved(scenario)}
                    >
                      {armed ? '确认删?' : '×'}
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                role="radio"
                aria-checked={activeKey === 'custom'}
                className={`rec-scene-opt${activeKey === 'custom' ? ' is-active' : ''}`}
                onClick={openCustomPanel}
              >
                <span className="rec-scene-ic" aria-hidden="true">
                  <SlidersIcon />
                </span>
                <strong>自定义</strong>
              </button>
            </div>
            <div className="rec-scene-foot">
              <p className="rec-scene-summary">{scenarioSummary(scenarioParams)}</p>
              {activeKey !== 'none' || !isDefaultParams ? (
                <button type="button" className="rec-scene-clear" onClick={handleClearScene}>
                  取消选择
                </button>
              ) : null}
            </div>

            <details
              className="rec-scene-advanced"
              ref={sceneDetailsRef}
              open={sceneOpen}
              onToggle={(event) => setSceneOpen(event.currentTarget.open)}
            >
              <summary>调整场景细节</summary>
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
              <div className="rec-scene-save">
                <label htmlFor="rec-scene-name">保存为我的场景（起个名字，下次直接点）</label>
                <div className="rec-scene-save-row">
                  <input
                    id="rec-scene-name"
                    type="text"
                    maxLength={CUSTOM_NAME_MAX}
                    placeholder="例如：答辩开场 / 课堂展示"
                    value={sceneName}
                    onChange={(event) => {
                      setSceneName(event.target.value);
                      setSceneMsg('');
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleSaveScene}
                    disabled={!sceneName.trim()}
                  >
                    保存场景
                  </button>
                </div>
                {sceneMsg ? (
                  <p className="rec-scene-msg" role="status">{sceneMsg}</p>
                ) : (
                  <p className="rec-scene-save-hint">
                    保存后会出现在上面的场景磁贴里，下次打开软件点一下就能直接用。
                  </p>
                )}
              </div>
            </details>
          </section>

          <section className="rec-field" data-tour="camera">
            <div className="rec-field-head">
              <h2>镜头</h2>
              <span className="rec-field-value">
                {CAMERA_MODES.find((mode) => mode.id === cameraMode)?.label}
              </span>
            </div>
            <div className="rec-seg" role="radiogroup" aria-label="摄像头拍摄范围">
              {CAMERA_MODES.map((mode) => {
                const active = cameraMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`rec-seg-item${active ? ' is-active' : ''}`}
                    onClick={() => handleCameraMode(mode.id)}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>
            <p className={`rec-cam-state${cameraDegraded ? ' is-warn' : ''}`}>
              {cameraDegraded ? `镜头未就绪：${visual.message || '不影响录音'}` : cameraNote}
            </p>
            {import.meta.env.DEV ? (
              <details className="rec-cam-advanced">
                <summary>摄像头调试（DEV-ONLY）</summary>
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
            ) : null}
          </section>

          <button
            type="button"
            className="btn btn-primary btn-hero rec-start-btn"
            onClick={handleStartClick}
            disabled={isBusy}
            data-tour="start"
          >
            <MicIcon />
            开始演讲测试
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-block rec-import-btn"
            onClick={handleImportClick}
            disabled={isBusy || importBusy}
          >
            {importBusy || phase === 'uploading' ? '正在读取导入的文件…' : '从相册导入视频 / 音频'}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="audio/*,video/*"
            className="rec-import-input"
            onChange={handleImportPick}
            aria-label="从相册选择演讲视频或音频"
          />
          <p className="rec-import-note">
            从手机相册选一段演讲视频或录音，在本机转成音频后直接生成报告；视频会抽几帧检查是否拍到正脸。
          </p>
          <p className="rec-footnote">
            {referenceText.trim() ? `约 ${formatEstimate(estimateSec)} · ` : ''}
            最多录 {limitSec} 秒 · 全程在本机完成
          </p>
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
            <h3 id="consent-title">开始前确认</h3>
            {visual && visual.enabled ? (
              <div className="sheet-block">
                <p className="sheet-block-title">镜头拍到哪里</p>
                <div className="framing-options" role="radiogroup" aria-label="摄像头取景范围">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={cameraFraming === 'head'}
                    className={`framing-option${cameraFraming === 'head' ? ' is-active' : ''}`}
                    onClick={() => onFramingChange && onFramingChange('head')}
                  >
                    <span className="framing-figure" aria-hidden="true">
                      <FramingHeadIcon />
                    </span>
                    <strong>只拍头</strong>
                    <span>不评手势</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={cameraFraming !== 'head'}
                    className={`framing-option${cameraFraming !== 'head' ? ' is-active' : ''}`}
                    onClick={() => onFramingChange && onFramingChange('half')}
                  >
                    <span className="framing-figure" aria-hidden="true">
                      <FramingHalfIcon />
                    </span>
                    <strong>半身 / 全身</strong>
                    <span>评手势</span>
                  </button>
                </div>
              </div>
            ) : null}
            <div className="sheet-block">
              <p className="sheet-block-title">怎么看稿</p>
              <div className="sheet-choice-row" role="radiogroup" aria-label="看稿方式">
                <button
                  type="button"
                  role="radio"
                  aria-checked={viewMode === 'fullscreen'}
                  className={`sheet-choice${viewMode === 'fullscreen' ? ' is-active' : ''}`}
                  onClick={() => setViewMode('fullscreen')}
                >
                  <strong>全屏提词</strong>
                  <span>字大，好读</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={viewMode === 'direct'}
                  className={`sheet-choice${viewMode === 'direct' ? ' is-active' : ''}`}
                  onClick={() => setViewMode('direct')}
                >
                  <strong>普通页面</strong>
                  <span>边看边录</span>
                </button>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-hero btn-block sheet-start-btn"
              onClick={() => onConsentStart && onConsentStart(viewMode)}
              disabled={isBusy}
            >
              <MicIcon />
              开始录音
            </button>
            <button type="button" className="btn btn-ghost btn-block" onClick={onConsentCancel}>
              取消
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}
