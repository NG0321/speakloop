import { MicIcon } from '../components/icons.jsx';
import { levelShort } from '../labels.js';

/**
 * 「我的」页：匿名会话信息、隐私说明与折叠起来的 DEV-ONLY 调试入口。
 *
 * All "演示数据" buttons use static mock fixtures and are reachable only
 * through this explicitly labelled developer section.
 */
export default function MePage({
  reportCount,
  latestOverall,
  onOpenDemoReport,
  onOpenDemoVisual,
  onOpenDemoTraining,
  onOpenDemoTrainingLow,
}) {
  return (
    <main className="tab-page me-page">
      <header className="tab-head">
        <h1>我的</h1>
        <p>练习概况、数据说明与开发调试</p>
      </header>

      <section className="me-profile-card">
        <span className="me-avatar" aria-hidden="true">
          <MicIcon />
        </span>
        <div className="me-profile-text">
          <strong>演讲练习者</strong>
          <span>匿名会话 sess-0001</span>
        </div>
      </section>

      <section className="me-stats">
        <div className="me-stat">
          <strong>{reportCount}</strong>
          <span>本次会话报告</span>
        </div>
        <div className="me-stat">
          <strong>{latestOverall ? levelShort(latestOverall) || latestOverall : '—'}</strong>
          <span>最近建议台阶{latestOverall ? `（${latestOverall}）` : ''}</span>
        </div>
      </section>

      <section className="me-card">
        <h2>隐私与数据说明</h2>
        <ul className="me-list">
          <li>录音仅随本次诊断请求上传，不保存原始音频。</li>
          <li>摄像头辅助仅在本地汇总数值，不上传视频或人脸画面。</li>
          <li>示例会话使用匿名占位编号 sess-0001，不含个人信息。</li>
        </ul>
      </section>

      <section className="me-card">
        <details className="me-dev">
          <summary>开发调试入口（DEV-ONLY）</summary>
          <p className="me-hint">
            以下按钮使用写死的开发夹具（mock），仅用于离线预览页面渲染，不代表真实诊断结果，也不会写入训练记录。
          </p>
          <div className="me-dev-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenDemoReport}>
              演示数据预览报告
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenDemoVisual}>
              演示数据预览视觉建议
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenDemoTraining}>
              演示数据预览训练页
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenDemoTrainingLow}>
              演示数据（低焦虑对照）
            </button>
          </div>
        </details>
      </section>

      <p className="me-version">SpeakLoop · 第二十届软创大赛 · 契约版本 v1.3</p>
    </main>
  );
}
