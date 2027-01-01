import { WelcomeArt } from './guideContent.jsx';

/**
 * Pattern ① 欢迎提示: first launch only. One greeting, one line of value,
 * one primary action. The skip link stays quiet underneath.
 */
export default function WelcomeScreen({ onStart, onSkip }) {
  return (
    <div
      className="guide-screen guide-welcome"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guide-welcome-title"
    >
      <div className="guide-welcome-inner">
        <span className="guide-wordmark">SpeakLoop</span>
        <div className="guide-welcome-main">
          <h1 id="guide-welcome-title">
            你好，
            <br />
            欢迎使用
          </h1>
          <p className="guide-welcome-lead">
            把稿子读一遍，看看哪里会卡住。
            <br />
            每次练习，都给你能照着改的建议。
          </p>
          <WelcomeArt />
        </div>
        <div className="guide-welcome-actions">
          <button type="button" className="guide-btn guide-btn-primary" onClick={onStart}>
            开始使用
          </button>
          <button type="button" className="guide-btn guide-btn-text" onClick={onSkip}>
            先随便看看
          </button>
        </div>
      </div>
    </div>
  );
}
