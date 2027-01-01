import { useRef, useState } from 'react';
import { GUIDE_STEPS } from './guideContent.jsx';

/**
 * Pattern ② 分步提示: one screen per core feature. Move with 上一步/下一步
 * or a horizontal swipe; 跳过 leaves the whole guide.
 */
export default function StepIntro({ onFinish, onSkip }) {
  const [index, setIndex] = useState(0);
  const touchRef = useRef(null);
  const total = GUIDE_STEPS.length;
  const step = GUIDE_STEPS[index];
  const last = index === total - 1;

  const goNext = () => {
    if (last) onFinish();
    else setIndex((i) => Math.min(i + 1, total - 1));
  };
  const goPrev = () => setIndex((i) => Math.max(i - 1, 0));

  const onTouchStart = (event) => {
    const touch = event.touches && event.touches[0];
    touchRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
  };
  const onTouchEnd = (event) => {
    const start = touchRef.current;
    touchRef.current = null;
    const touch = event.changedTouches && event.changedTouches[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 44 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    if (dx < 0) goNext();
    else goPrev();
  };

  const Art = step.Art;

  return (
    <div
      className="guide-screen guide-steps"
      role="dialog"
      aria-modal="true"
      aria-label="功能介绍"
    >
      <div className="guide-steps-inner">
        <header className="guide-steps-head">
          <span className="guide-wordmark">SpeakLoop</span>
          <button type="button" className="guide-skip" onClick={onSkip}>
            跳过
          </button>
        </header>

        <div
          className="guide-slides"
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <article className="guide-slide" key={step.key}>
            <div className="guide-slide-art">
              <Art />
            </div>
            <div className="guide-dots" aria-hidden="true">
              {GUIDE_STEPS.map((item, i) => (
                <span key={item.key} className={`guide-dot${i === index ? ' is-active' : ''}`} />
              ))}
            </div>
            <h2>{step.title}</h2>
            <p>{step.body}</p>
          </article>
        </div>

        <footer className="guide-steps-foot">
          {index > 0 ? (
            <button type="button" className="guide-btn guide-btn-secondary" onClick={goPrev}>
              上一步
            </button>
          ) : null}
          <button type="button" className="guide-btn guide-btn-primary" onClick={goNext}>
            {last ? '开始使用' : '下一步'}
          </button>
        </footer>
      </div>
    </div>
  );
}
