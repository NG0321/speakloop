import { useCallback, useEffect, useRef, useState } from 'react';
import { postDiagnose, DEFAULT_SCENARIO_PARAMS } from '../api/diagnose.js';
import { WavRecorder, MIN_RECORD_SECONDS } from '../audio/wavRecorder.js';
import { submitDrill } from '../api/training.js';
import SkillVideoLibrary from './SkillVideoLibrary.jsx';
import {
  LEVEL_EXPLAINER,
  LEVEL_PLAIN,
  levelText,
  skillPlainName,
  statusPlain,
} from '../labels.js';

/**
 * Training page: micro drill list, four-colour mastery matrix, today aggregate.
 *
 * Pure rendering of the api.md endpoint responses. Every contract field is
 * shown verbatim; statuses and scores are never inferred or recomputed here.
 * The auto-practice recorder uploads WAV audio to POST /diagnose, then submits
 * an auto_judge request so the backend decides pass/fail from cached numeric
 * features. No raw audio or video is stored locally after the request.
 */

// docs/client_field_map.md section 5.5: only two colours are frozen by the
// checklist. The other two stay neutral placeholders with no semantic name,
// pending Captain's interface freeze. Status values themselves are contract
// fields shown read-only, not client-side classifications.
const STATUS_CELL_CLASS = Object.freeze({
  mastered: 'tp-cell-mastered',
  needs_review: 'tp-cell-needs-review',
  not_started: 'tp-cell-neutral-a',
  practicing: 'tp-cell-neutral-b',
});

const RECORD_PHASE_LABEL = Object.freeze({
  idle: '开始练习录音',
  requesting: '申请麦克风…',
  recording: '停止并自动测评',
  uploading: '自动测评中…',
  done: '再录一次',
  failed: '重试录音',
});

const SESSION_ID = 'sess-0001';
const REFERENCE_TEXT = 'Good morning. Today I will talk about three small steps.';

function cellClass(status) {
  return STATUS_CELL_CLASS[status] || 'tp-cell-neutral-a';
}

function readSkills(data) {
  return data && data.skills && Array.isArray(data.skills.items)
    ? data.skills.items
    : [];
}

function formatScore(score) {
  return typeof score === 'number' ? score.toFixed(2) : '—';
}

function upsertLocal(items, updated) {
  if (!updated) return items;
  const index = items.findIndex((item) => item.skill_id === updated.skill_id);
  return index === -1
    ? [...items, updated]
    : items.map((item) => (item.skill_id === updated.skill_id ? updated : item));
}

/**
 * One drill's auto-practice recorder. Owns its WavRecorder instance so two
 * cards never share a microphone stream. Recording stays in memory only.
 */
function useAutoPractice({ drillId, onResult, onError }) {
  const recorderRef = useRef(null);
  const [phase, setPhase] = useState('idle');

  const stopAndSubmit = useCallback(
    async (recorder) => {
      setPhase('uploading');
      const { blob, durationSec } = recorder.stop();
      recorderRef.current = null;
      if (!blob || durationSec < MIN_RECORD_SECONDS) {
        setPhase('failed');
        onError('录音太短（需至少 0.5 秒），请重录。');
        return;
      }
      try {
        // Step 1: upload audio once; the backend caches numeric features only.
        await postDiagnose({
          blob,
          sessionId: SESSION_ID,
          referenceText: REFERENCE_TEXT,
          scenarioParams: DEFAULT_SCENARIO_PARAMS,
        });
        // Step 2: backend auto judge decides passed/score from the cached features.
        const response = await submitDrill({
          drillId,
          sessionId: SESSION_ID,
          autoJudge: true,
        });
        setPhase('done');
        onResult(response);
      } catch (error) {
        setPhase('failed');
        onError(error && error.message ? error.message : '自动测评失败，请重试。');
      }
    },
    [drillId, onError, onResult],
  );

  const toggle = useCallback(async () => {
    if (phase === 'uploading' || phase === 'requesting') return;
    if (recorderRef.current) {
      await stopAndSubmit(recorderRef.current);
      return;
    }
    setPhase('requesting');
    const recorder = new WavRecorder();
    try {
      await recorder.start({
        onLimitReached: () => {
          if (recorderRef.current) stopAndSubmit(recorderRef.current);
        },
      });
      recorderRef.current = recorder;
      setPhase('recording');
    } catch (error) {
      recorder.cancel();
      setPhase('failed');
      const name = error && error.name ? error.name : '';
      onError(
        name === 'NotAllowedError'
          ? '麦克风权限被拒绝，请在地址栏允许后重试。'
          : '无法开始录音，请检查麦克风权限后重试。',
      );
    }
  }, [phase, onError, stopAndSubmit]);

  useEffect(
    () => () => {
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
    },
    [],
  );

  return { phase, toggle };
}

function DrillCard({
  drill,
  busy,
  onSubmit,
  onAutoResult,
  onAutoError,
  isDemo,
  highlighted = false,
  cardRef = null,
  onOpenLibrary,
}) {
  const { phase, toggle } = useAutoPractice({
    drillId: drill.id,
    onResult: onAutoResult,
    onError: onAutoError,
  });

  const skillName = skillPlainName(drill.related_sub_skill);
  return (
    <article
      ref={cardRef}
      className={`tp-drill${highlighted ? ' is-highlight' : ''}`}
      aria-current={highlighted ? 'true' : undefined}
    >
      <div className="tp-drill-head">
        <h3>{drill.name}</h3>
        <span
          className="tp-level"
          title={LEVEL_PLAIN[drill.scaffold_level] ? LEVEL_PLAIN[drill.scaffold_level].desc : ''}
        >
          {levelText(drill.scaffold_level)}
        </span>
      </div>
      {drill.recommend_reason ? (
        <div className="tp-recommend">
          <span className="tp-recommend-badge">为你推荐</span>
          <span className="tp-recommend-reason">{drill.recommend_reason}</span>
        </div>
      ) : null}
      <p className="tp-meta">
        预计 {drill.duration_sec} 秒 · 关联技能{' '}
        {skillName ? `${skillName}（` : ''}
        <code>{drill.related_sub_skill}</code>
        {skillName ? '）' : ''}
      </p>
      {drill.skill_label ? (
        <p className="tp-skill-label">{drill.skill_label}</p>
      ) : null}
      {drill.focus_description ? (
        <p className="tp-focus">{drill.focus_description}</p>
      ) : null}
      <p className="tp-criteria">通过标准：{drill.pass_criteria}</p>
      <p className="tp-ref">
        单元编号 <code>{drill.id}</code>（提交路径参数）
      </p>
      {isDemo ? (
        <p className="tp-meta">演示模式不发起真实录音测评；请从底部「专业培训」进入真实训练。</p>
      ) : (
        <>
          <div className="tp-buttons">
            <button
              type="button"
              className="tp-auto-btn"
              disabled={busy || phase === 'uploading' || phase === 'requesting'}
              onClick={toggle}
            >
              {RECORD_PHASE_LABEL[phase]}
            </button>
          </div>
          <p className="tp-meta">
            录完自动上传测评，通过/未通过由后端判定，无需手动点选。
          </p>
        </>
      )}
      {!isDemo ? (
        <details className="tp-dev-only">
          <summary>开发调试入口：手动过关 / 没过（DEV-ONLY）</summary>
          <div className="tp-buttons">
            <button type="button" disabled={busy} onClick={() => onSubmit(drill.id, true)}>
              过关
            </button>
            <button
              type="button"
              className="tp-secondary"
              disabled={busy}
              onClick={() => onSubmit(drill.id, false)}
            >
              没过
            </button>
          </div>
        </details>
      ) : null}
      <SkillVideoLibrary
        skill={drill.related_sub_skill}
        skillLabel={skillName}
        onOpenLibrary={onOpenLibrary}
      />
    </article>
  );
}

export default function TrainingPage({
  data,
  isDemo,
  onSubmit,
  onRefresh,
  onOpenLibrary,
  previousSkills,
}) {
  const [skills, setSkills] = useState(() => readSkills(data));
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [highlightId, setHighlightId] = useState(null);
  const noticeTimerRef = useRef(null);
  const highlightTimerRef = useRef(null);
  const drillRefs = useRef(new Map());

  // One toast helper: optional auto-dismiss so a transient status never stays
  // stuck on screen forever.
  const showNotice = useCallback((text, autoClearMs = 0) => {
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setNotice(text);
    if (autoClearMs > 0) {
      noticeTimerRef.current = window.setTimeout(() => {
        noticeTimerRef.current = null;
        setNotice('');
      }, autoClearMs);
    }
  }, []);

  useEffect(
    () => () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    },
    [],
  );

  // Jump from the 「今日训练」 summary card to the matching drill card below and
  // highlight it so the user can start practising right away.
  const jumpToDrill = useCallback((drillId) => {
    setHighlightId(drillId);
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightId(null);
    }, 4000);
    const target = drillRefs.current.get(drillId);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);

  // Re-seed the matrix whenever the parent supplies a fresh response bundle.
  // Notice is intentionally left untouched: a submit/refresh also changes data,
  // and clearing it here would erase the just-shown feedback toast. On opening
  // the training page this component remounts, so notice already starts empty.
  useEffect(() => {
    setSkills(readSkills(data));
  }, [data]);

  const drills = data && data.drills && Array.isArray(data.drills.items)
    ? data.drills.items
    : [];
  const today = data && data.today ? data.today : null;
  const todayDrills = today && Array.isArray(today.drills) ? today.drills : [];
  const integrationTask = today ? today.integration_task : null;
  // The backend may return a short L1/L2 drill here, so the heading must stay
  // level-agnostic and never claim this is a full speech.
  const integrationTitle =
    integrationTask && integrationTask.scaffold_level === 'L4'
      ? '整合练习（可选）'
      : '可选进阶任务';

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    showNotice('正在刷新训练的技能…');
    try {
      await onRefresh();
      showNotice('已刷新训练的技能，下面的内容已按最新数据更新。', 2500);
    } catch (error) {
      showNotice(error && error.message ? error.message : '刷新失败，请稍后重试。');
    } finally {
      setRefreshing(false);
    }
  };

  const handleSubmit = async (drillId, passed) => {
    if (!onSubmit) return;
    setBusyId(drillId);
    showNotice('正在提交本次结果…');
    try {
      const response = await onSubmit(drillId, passed);
      const updated = response && response.skill_state;
      if (updated) {
        setSkills((current) => upsertLocal(current, updated));
      }
      const parts = [];
      if (response && response.reason) parts.push(response.reason);
      if (response && response.degraded === true) parts.push('已降级，降一级再试');
      showNotice(parts.length > 0 ? parts.join(' ') : '本次结果已提交。', 4000);
    } catch (error) {
      showNotice(error && error.message ? error.message : '提交失败，请稍后重试。');
    } finally {
      setBusyId(null);
    }
  };

  // Called by the auto-practice recorder after /diagnose + auto submit succeed.
  // The response fields come straight from the backend; no local verdict is made.
  const handleAutoResult = useCallback(
    async (response) => {
      const updated = response && response.skill_state;
      if (updated) setSkills((current) => upsertLocal(current, updated));
      if (onRefresh) {
        try {
          await onRefresh();
        } catch (error) {
          // Non-fatal: the returned skill_state already refreshed the cell.
        }
      }
      const passed = response && response.passed === true;
      const score = response && typeof response.score === 'number' ? `（得分 ${formatScore(response.score)}）` : '';
      const degraded = response && response.degraded === true ? ' 已降级，降一级再试。' : '';
      showNotice(
        `系统自动判定：${passed ? '通过' : '未通过'}${score}。${degraded}`,
        4000,
      );
    },
    [onRefresh, showNotice],
  );

  const handleAutoError = useCallback(
    (message) => {
      showNotice(message);
    },
    [showNotice],
  );

  return (
    <main className="tp-page">
      <header className="tp-header">
        <h1>专业培训</h1>
        <p>微练习 · 掌握进度 · 今日训练计划</p>
      </header>

      {isDemo ? (
        <div className="tp-demo-banner" role="note">
          演示数据（DEV-ONLY）· 写死的开发夹具，仅用于预览渲染，不代表后端真实返回。
        </div>
      ) : null}

      {notice ? <p className="tp-notice" role="status">{notice}</p> : null}

      {/* api.md section 6: GET /training/today aggregate. */}
      <section className="tp-card">
        <h2>今日训练</h2>
        {today ? (
          <>
            <p className="tp-reason">{today.reason}</p>
            <p className="tp-metric">
              今日微练习 <strong>{todayDrills.length}</strong> 个（契约 2—3 个）
            </p>
            {todayDrills.length === 0 ? (
              <p className="tp-empty">今日没有安排微练习。</p>
            ) : (
              <ul className="tp-today-list">
                {todayDrills.map((drill) => (
                  <li key={drill.id}>
                    <span className="tp-today-name">{drill.name}</span>
                    {drill.recommend_reason ? (
                      <span className="tp-recommend-badge">为你推荐</span>
                    ) : null}
                    {drill.skill_label ? (
                      <span className="tp-skill-label">{drill.skill_label}</span>
                    ) : null}
                    <span className="tp-meta">预计 {drill.duration_sec} 秒 · {levelText(drill.scaffold_level)}</span>
                    {drill.recommend_reason ? (
                      <span className="tp-recommend-reason">{drill.recommend_reason}</span>
                    ) : null}
                    {drills.some((item) => item.id === drill.id) ? (
                      <button
                        type="button"
                        className="tp-jump-btn"
                        onClick={() => jumpToDrill(drill.id)}
                      >
                        去练这一项 ↓
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {integrationTask ? (
              <div className="tp-integration">
                <h3>{integrationTitle}</h3>
                <p className="tp-meta">
                  {integrationTask.name} · 预计 {integrationTask.duration_sec} 秒 ·{' '}
                  {levelText(integrationTask.scaffold_level)}
                </p>
              </div>
            ) : (
              <p className="tp-empty">本次未安排进阶任务（integration_task 为 null）。</p>
            )}
          </>
        ) : (
          <p className="tp-empty">暂无今日训练数据。</p>
        )}
      </section>

      {/* api.md section 3: GET /skills drives the four-colour matrix. */}
      <section className="tp-card">
        <h2>掌握矩阵</h2>
        {onRefresh ? (
          <>
            <div className="tp-buttons">
              <button
                type="button"
                className="tp-secondary"
                disabled={refreshing}
                onClick={handleRefresh}
              >
                {refreshing ? '正在刷新…' : '刷新训练的技能'}
              </button>
            </div>
            <p className="tp-refresh-desc">
              每次练完一项后，系统会根据「是否合格」更新你的技能掌握情况；如果觉得上面的内容没跟着变，点这里手动重新读取你现在要培训的技能和进度。
            </p>
          </>
        ) : null}
        {skills.length === 0 ? (
          <p className="tp-empty">还没有技能记录：完成一次演讲测试或练一练下面的训练项，这里就会出现你的掌握情况。</p>
        ) : (
          <div className="tp-matrix">
            {skills.map((item) => {
              const previous = Array.isArray(previousSkills)
                ? previousSkills.find((entry) => entry.skill_id === item.skill_id)
                : null;
              const plainName = skillPlainName(item.skill_id);
              return (
                <div className={`tp-cell ${cellClass(item.status)}`} key={item.skill_id}>
                  <strong className="tp-cell-name">{plainName || item.skill_id}</strong>
                  {plainName ? <span className="tp-cell-code">{item.skill_id}</span> : null}
                  <span className="tp-cell-status">{statusPlain(item.status)}</span>
                  <span className="tp-cell-score">上次得分 {formatScore(item.last_score)}</span>
                  {previous ? (
                    <span className="tp-cell-meta">
                      上次刷新的得分 {formatScore(previous.last_score)}
                    </span>
                  ) : null}
                  <span className="tp-cell-meta">累计练了 {item.attempts} 次</span>
                  <span className="tp-cell-meta">下次复习 {item.next_review}</span>
                  <span className="tp-cell-meta">上次练习 {item.last_practiced}</span>
                </div>
              );
            })}
          </div>
        )}
        <p className="tp-legend">
          格子颜色由系统返回的状态决定：已掌握、需要复习、正在练、还没开始练。分数只做展示、不在这里计算；
          点「刷新训练的技能」后，会同时显示本次刷新和上一次读到的分数，方便你对比有没有进步。
        </p>
      </section>

      {/* api.md section 4 + 5: drill list, auto-practice recorder, manual dev entry. */}
      <section className="tp-card">
        <h2>微练习列表</h2>
        {drills.length === 0 ? (
          <p className="tp-empty">暂无微练习单元。</p>
        ) : (
          <div className="tp-list">
            {drills.map((drill) => (
              <DrillCard
                key={drill.id}
                drill={drill}
                busy={busyId === drill.id}
                onSubmit={handleSubmit}
                onAutoResult={handleAutoResult}
                onAutoError={handleAutoError}
                isDemo={isDemo}
                highlighted={highlightId === drill.id}
                onOpenLibrary={onOpenLibrary}
                cardRef={(node) => {
                  if (node) drillRefs.current.set(drill.id, node);
                  else drillRefs.current.delete(drill.id);
                }}
              />
            ))}
          </div>
        )}
        <p className="tp-legend">
          {LEVEL_EXPLAINER}
          <br />
          点「开始练习录音」录完会自动上传，由系统判断这次是否合格并更新上面的掌握情况（不用你手动打分）。
          带「为你推荐」的训练项，是根据你最近的问题和掌握情况挑出来的。
        </p>
      </section>
    </main>
  );
}
