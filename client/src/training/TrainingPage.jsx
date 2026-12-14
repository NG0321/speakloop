import { useEffect, useState } from 'react';

/**
 * Training page: micro drill list, four-colour mastery matrix, today aggregate.
 *
 * Pure rendering of the four api.md endpoints' responses. Every contract field
 * is shown verbatim; statuses and scores are never inferred or recomputed here.
 * The only local state is UI state plus the skill_state refresh described in
 * docs/client_field_map.md section 5.3.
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

function DrillCard({ drill, busy, onSubmit }) {
  return (
    <article className="tp-drill">
      <div className="tp-drill-head">
        <h3>{drill.name}</h3>
        <span className="tp-level">{drill.scaffold_level}</span>
      </div>
      <p className="tp-meta">
        预计 {drill.duration_sec} 秒 · 关联技能 <code>{drill.related_sub_skill}</code>
      </p>
      <p className="tp-criteria">通过标准：{drill.pass_criteria}</p>
      <p className="tp-ref">
        单元编号 <code>{drill.id}</code>（提交路径参数）
      </p>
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
    </article>
  );
}

export default function TrainingPage({
  data,
  isDemo,
  onBack,
  onSubmit,
  onRefresh,
  previousSkills,
}) {
  const [skills, setSkills] = useState(() => readSkills(data));
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState(null);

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

  const handleRefresh = async () => {
    if (!onRefresh) return;
    setNotice('正在重新读取 /skills…');
    try {
      await onRefresh();
    } catch (error) {
      setNotice(error && error.message ? error.message : '读取失败，请稍后重试。');
    }
  };

  const handleSubmit = async (drillId, passed) => {
    if (!onSubmit) return;
    setBusyId(drillId);
    setNotice('正在提交本次结果…');
    try {
      const response = await onSubmit(drillId, passed);
      const updated = response && response.skill_state;
      if (updated) {
        // Upsert instead of map-only replace: the initial GET /skills may be
        // empty, so a just-practised skill must be appended, not silently lost.
        // The parent mirrors the same upsert so data stays the single source;
        // this local update gives immediate feedback before the parent refresh.
        setSkills((current) => {
          const index = current.findIndex((item) => item.skill_id === updated.skill_id);
          return index === -1
            ? [...current, updated]
            : current.map((item) => (item.skill_id === updated.skill_id ? updated : item));
        });
      }
      const parts = [];
      if (response && response.reason) parts.push(response.reason);
      if (response && response.degraded === true) parts.push('已降级，降一级再试');
      setNotice(parts.length > 0 ? parts.join(' ') : '本次结果已提交。');
    } catch (error) {
      setNotice(error && error.message ? error.message : '提交失败，请稍后重试。');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="tp-page">
      <header className="tp-header">
        <button type="button" className="tp-back" onClick={onBack}>
          ← 返回录音页
        </button>
        <h1>SpeakLoop · 训练页</h1>
        <p>微练习列表 · 掌握矩阵 · 今日训练聚合</p>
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
                    <span>{drill.name}</span>
                    <span className="tp-meta">预计 {drill.duration_sec} 秒 · {drill.scaffold_level}</span>
                  </li>
                ))}
              </ul>
            )}
            {integrationTask ? (
              <div className="tp-integration">
                <h3>整合任务（完整演讲）</h3>
                <p className="tp-meta">
                  {integrationTask.name} · 预计 {integrationTask.duration_sec} 秒 ·{' '}
                  {integrationTask.scaffold_level}
                </p>
              </div>
            ) : (
              <p className="tp-empty">本次未安排完整演讲任务（integration_task 为 null）。</p>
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
          <div className="tp-buttons">
            <button type="button" className="tp-secondary" onClick={handleRefresh}>
              重新读取 /skills
            </button>
          </div>
        ) : null}
        {skills.length === 0 ? (
          <p className="tp-empty">暂无技能状态数据。</p>
        ) : (
          <div className="tp-matrix">
            {skills.map((item) => {
              const previous = Array.isArray(previousSkills)
                ? previousSkills.find((entry) => entry.skill_id === item.skill_id)
                : null;
              return (
                <div className={`tp-cell ${cellClass(item.status)}`} key={item.skill_id}>
                  <strong>{item.skill_id}</strong>
                  <span className="tp-cell-status">{item.status}</span>
                  <span className="tp-cell-score">上次得分 {formatScore(item.last_score)}</span>
                  {previous ? (
                    <span className="tp-cell-meta">
                      上次读取得分 {formatScore(previous.last_score)}
                    </span>
                  ) : null}
                  <span className="tp-cell-meta">累计 {item.attempts} 次</span>
                  <span className="tp-cell-meta">下次复习 {item.next_review}</span>
                  <span className="tp-cell-meta">上次练习 {item.last_practiced}</span>
                </div>
              );
            })}
          </div>
        )}
        <p className="tp-legend">
          四色格子由后端 <code>status</code> 直接驱动：mastered 绿、needs_review 黄；
          另两色为中性占位，语义名待 Captain 在接口冻结前确认，客户端不推断。
          <code>last_score</code> 只展示、不计算；点「重新读取 /skills」后同时显示本次与上次读取的原样数值，
          便于 D4 前后对比，客户端不算差值、不生成结论。
        </p>
      </section>

      {/* api.md section 4: GET /drills list; section 5 submit buttons. */}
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
              />
            ))}
          </div>
        )}
        <p className="tp-legend">
          「过关 / 没过」对应 <code>POST /drills/&#123;drill_id&#125;/submit</code> 的{' '}
          <code>passed</code> 布尔值；返回的 <code>skill_state</code> 刷新矩阵格子，
          <code>degraded</code> 为真时显示降级提示。
        </p>
      </section>
    </main>
  );
}
