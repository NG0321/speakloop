import { MicIcon, ReportIcon } from '../components/icons.jsx';
import { levelText } from '../labels.js';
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
  onStartTest,
  onOpenStorage,
}) {
  const list = Array.isArray(reports) ? reports : [];
  const persistedCount = list.filter((item) => item && item.persisted).length;

  return (
    <main className="tab-page reports-page">
      <header className="tab-head">
        <h1>诊断报告</h1>
        <p>每一次开口，都留下可回看的记录</p>
      </header>

      {list.length === 0 ? (
        <section className="empty-card">
          <span className="empty-icon" aria-hidden="true">
            <ReportIcon />
          </span>
          <h2>还没有诊断报告</h2>
          <p>
            完成一次演讲测试后，报告会自动出现在这里。
            {loggedIn
              ? '报告、录音和镜头抓拍会保存到你的账号下。'
              : '登录后，报告、录音和镜头抓拍会保存到你的账号下。'}
          </p>
          <button type="button" className="btn btn-primary" onClick={onStartTest}>
            <MicIcon />
            去开始演讲测试
          </button>
        </section>
      ) : (
        <>
          <section className="report-legend">
            <h2>按建议台阶分色 · 左上角是报告时间</h2>
            <div className="report-legend-row">
              {Object.values(REPORT_TONES).map((tone) => (
                <span key={tone.cls} className={`report-tone-chip ${tone.cls}`}>
                  {tone.short}
                </span>
              ))}
            </div>
          </section>

          <p className="tab-meta">
            {loggedIn
              ? `账号下共 ${list.length} 份报告（${persistedCount} 份已保存到本机账号）`
              : `本次会话共 ${list.length} 份报告（未登录，仅保存在内存中）`}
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
                    onClick={() => onOpen(report.id)}
                  >
                    <span className="report-item-main">
                      <span className={`report-time-title ${tone.cls}`}>
                        🕒 {formatReportTimeTitle(report.createdAt)}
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
                </li>
              );
            })}
          </ul>

          {onOpenStorage ? (
            <button type="button" className="report-storage-link" onClick={onOpenStorage}>
              📂 这些报告的录音和镜头抓拍保存在哪里？打开「本机数据」 →
            </button>
          ) : null}
        </>
      )}
    </main>
  );
}
