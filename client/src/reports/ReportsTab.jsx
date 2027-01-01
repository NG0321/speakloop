import { MicIcon, ReportIcon } from '../components/icons.jsx';
import { levelText } from '../labels.js';
import ContextTip from '../onboarding/ContextTip.jsx';
import ConfirmInline from '../components/ConfirmInline.jsx';
import {
  REPORT_TONES,
  formatReportTimeTitle,
  reportTone,
} from '../report/reportCategories.js';

function formatDuration(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value)) return '—';
  return `${value.toFixed(1)} 秒`;
}

/**
 * 诊断报告列表：只展示本机当前会话中由 POST /diagnose 真实返回的报告。
 * Each report's timestamp is framed in a colour-coded title badge at its
 * top-left; the colour comes from the backend overall_scaffold_level.
 * Demo fixtures are never listed here; they live behind the DEV-ONLY entry.
 */
export default function ReportsTab({
  reports,
  loggedIn = false,
  onOpen,
  onDeleteReport,
  onStartTest,
  onOpenStorage,
}) {
  const list = Array.isArray(reports) ? reports : [];
  const persistedCount = list.filter((item) => item && item.persisted).length;

  return (
    <main className="tab-page reports-page">
      <header className="tab-head">
        <h1>诊断报告</h1>
        <p>点开一条，回看当时的建议。</p>
      </header>

      {list.length === 0 ? (
        <section className="empty-card">
          <span className="empty-icon" aria-hidden="true">
            <ReportIcon />
          </span>
          <h2>还没有报告</h2>
          <p>完成一次演讲测试后，报告会自动出现在这里，录音和抓拍都保存在本机。</p>
          <button type="button" className="btn btn-primary" onClick={onStartTest}>
            <MicIcon />
            去开始演讲测试
          </button>
        </section>
      ) : (
        <>
          <section className="report-legend">
            <h2>颜色 = 建议台阶</h2>
            <div className="report-legend-row">
              {Object.values(REPORT_TONES).map((tone) => (
                <span key={tone.cls} className={`report-tone-chip ${tone.cls}`}>
                  {tone.short}
                </span>
              ))}
            </div>
          </section>

          <p className="tab-meta">
            共 {list.length} 份{persistedCount === list.length ? ' · 全部存在本机' : ` · 已存本机 ${persistedCount} 份`}
          </p>

          <ul className="report-list">
            {list.map((report) => {
              const meta = report.data && report.data.session_meta ? report.data.session_meta : {};
              const items = report.data && Array.isArray(report.data.items) ? report.data.items : [];
              const overall = report.data ? report.data.overall_scaffold_level : null;
              const tone = reportTone(overall);
              return (
                <li key={report.id} className={`report-item ${tone.cls}`}>
                  <button
                    type="button"
                    className="report-item-btn"
                    data-tip="report-open"
                    onClick={() => onOpen(report.id)}
                  >
                    <span className="report-item-main">
                      <span className={`report-time-title ${tone.cls}`}>
                        {formatReportTimeTitle(report.createdAt)}
                        <em>{tone.short}</em>
                      </span>
                      <strong>{items.length} 条诊断建议</strong>
                      <span className="report-item-meta">
                        时长 {formatDuration(meta.duration_sec)} · 建议台阶{' '}
                        {overall ? levelText(overall) : '—'}
                      </span>
                    </span>
                    <span className="report-item-arrow" aria-hidden="true">›</span>
                  </button>
                  {onDeleteReport ? (
                    <div className="report-item-del">
                      <ConfirmInline
                        label="删除这份报告"
                        confirmText="删除后报告、录音和录像会一起从本机移除，无法恢复。"
                        onConfirm={() => onDeleteReport(report.id)}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {onOpenStorage ? (
            <button type="button" className="report-storage-link" onClick={onOpenStorage}>
              这些报告的录音和抓拍在哪？打开「本机数据」→
            </button>
          ) : null}
        </>
      )}

      <ContextTip
        tipKey="reports-open"
        target='[data-tip="report-open"]'
        text="点开一份报告，能回听当时的录音，也能看到每条建议怎么改。"
        ready={list.length > 0}
        placement="below"
      />
    </main>
  );
}
