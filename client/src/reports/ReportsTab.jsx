import { MicIcon, ReportIcon } from '../components/icons.jsx';
import { levelText } from '../labels.js';

function formatDateTime(timestamp) {
  if (!timestamp) return '刚刚';
  try {
    return new Date(timestamp).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch (_) {
    return '刚刚';
  }
}

function formatDuration(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value)) return '—';
  return `${value.toFixed(1)} 秒`;
}

/**
 * 诊断报告列表：只展示本机当前会话中由 POST /diagnose 真实返回的报告。
 * Demo fixtures are never listed here; they live behind the DEV-ONLY entry.
 */
export default function ReportsTab({ reports, loggedIn = false, onOpen, onStartTest }) {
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
              return (
                <li key={report.id} className="report-item">
                  <button
                    type="button"
                    className="report-item-btn"
                    onClick={() => onOpen(report.id)}
                  >
                    <span className="report-item-main">
                      <span className="report-item-time">{formatDateTime(report.createdAt)}</span>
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
        </>
      )}
    </main>
  );
}
