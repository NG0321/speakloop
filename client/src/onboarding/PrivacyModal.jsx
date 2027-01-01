/**
 * Pattern ④ 弹窗提示: used exactly once, right before the very first test.
 * States the two things a new user must know before the system permission
 * prompts show up. Never used for routine tips.
 */
export default function PrivacyModal({ onConfirm, onCancel }) {
  return (
    <div
      className="pm-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className="pm-card" role="dialog" aria-modal="true" aria-labelledby="pm-title">
        <h2 id="pm-title">开始前，先说明两件事</h2>
        <ul className="pm-list">
          <li>会用麦克风录音；打开镜头时才会用摄像头。</li>
          <li>录音、画面和报告只存在这台手机上，不上传。</li>
        </ul>
        <div className="pm-actions">
          <button type="button" className="guide-btn guide-btn-primary" onClick={onConfirm}>
            知道了，继续
          </button>
          <button type="button" className="guide-btn guide-btn-text" onClick={onCancel}>
            先不开始
          </button>
        </div>
      </div>
    </div>
  );
}
