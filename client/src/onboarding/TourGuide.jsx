import { useCallback, useEffect, useRef, useState } from 'react';
import { TOUR_STEPS } from './guideContent.jsx';

const MARGIN = 12;
const GAP = 14;
const PAD = 5;
const MAX_TRIES = 100;

/**
 * Pattern ⑤ 漫游式引导: step-by-step bubbles anchored to the real home-page
 * controls, in the order the user meets them. The page is dimmed through four
 * flat mask rects (no blur, no glow) and the current control is ringed.
 */
export default function TourGuide({ onDone, onSkip }) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState(null);
  const [view, setView] = useState(() => ({
    vw: window.innerWidth,
    vh: window.innerHeight,
  }));
  const step = TOUR_STEPS[index];
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const measure = useCallback((selector) => {
    const el = document.querySelector(selector);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    setRect({ top: r.top, left: r.left, width: r.width, height: r.height, bottom: r.bottom, right: r.right });
    setView({ vw: window.innerWidth, vh: window.innerHeight });
    return true;
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    let tries = 0;
    setRect(null);

    // Scroll first, then measure on a timer: timers keep working even when the
    // WebView throttles animation frames, so the tour can never get stuck on
    // an empty blocker overlay.
    const attempt = () => {
      if (cancelled) return;
      const el = document.querySelector(step.target);
      if (!el) {
        if (tries++ < MAX_TRIES) timer = window.setTimeout(attempt, 50);
        else onDoneRef.current();
        return;
      }
      try {
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
      } catch (_) {
        /* scroll unavailable */
      }
      if (!measure(step.target)) {
        if (tries++ < MAX_TRIES) timer = window.setTimeout(attempt, 50);
        else onDoneRef.current();
      }
    };
    attempt();

    const onRelayout = () => measure(step.target);
    window.addEventListener('resize', onRelayout);
    window.addEventListener('scroll', onRelayout, true);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('resize', onRelayout);
      window.removeEventListener('scroll', onRelayout, true);
    };
  }, [step.target, measure]);

  const total = TOUR_STEPS.length;
  const last = index === total - 1;
  const goNext = () => {
    if (last) onDone();
    else setIndex((i) => Math.min(i + 1, total - 1));
  };
  const goPrev = () => setIndex((i) => Math.max(i - 1, 0));

  if (!rect) {
    return (
      <div className="tour-root">
        <div className="tour-blocker" />
      </div>
    );
  }

  const { vw, vh } = view;
  const box = {
    top: Math.max(0, rect.top - PAD),
    left: Math.max(0, rect.left - PAD),
    right: Math.min(vw, rect.right + PAD),
    bottom: Math.min(vh, rect.bottom + PAD),
  };
  box.width = Math.max(0, box.right - box.left);
  box.height = Math.max(0, box.bottom - box.top);

  const width = Math.min(340, vw - MARGIN * 2);
  const centerX = rect.left + rect.width / 2;
  const left = Math.max(MARGIN, Math.min(centerX - width / 2, vw - MARGIN - width));
  const place = vh - box.bottom >= 200 ? 'below' : 'above';
  const bubbleStyle =
    place === 'below'
      ? { top: box.bottom + GAP, left, width }
      : { bottom: vh - box.top + GAP, left, width };
  const caretLeft = Math.max(20, Math.min(centerX - left - 5, width - 30));

  return (
    <div className="tour-root">
      <div className="tour-blocker" />
      <div className="tour-mask" style={{ top: 0, left: 0, width: vw, height: box.top }} />
      <div className="tour-mask" style={{ top: box.bottom, left: 0, width: vw, height: Math.max(0, vh - box.bottom) }} />
      <div className="tour-mask" style={{ top: box.top, left: 0, width: box.left, height: box.height }} />
      <div className="tour-mask" style={{ top: box.top, left: box.right, width: Math.max(0, vw - box.right), height: box.height }} />
      <div
        className="tour-ring"
        style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
        aria-hidden="true"
      />
      <div
        className={`tour-bubble is-${place}`}
        style={bubbleStyle}
        role="dialog"
        aria-label={`新手引导第 ${index + 1} 步`}
      >
        <span className="tour-caret" style={{ left: caretLeft }} aria-hidden="true" />
        <span className="tour-count">
          {index + 1} / {total}
        </span>
        <strong className="tour-title">{step.title}</strong>
        <p className="tour-body">{step.body}</p>
        <div className="tour-actions">
          <button type="button" className="tour-skip" onClick={onSkip}>
            跳过
          </button>
          <div className="tour-nav">
            {index > 0 ? (
              <button type="button" className="tour-btn tour-btn-ghost" onClick={goPrev}>
                上一步
              </button>
            ) : null}
            <button type="button" className="tour-btn tour-btn-primary" onClick={goNext}>
              {last ? '知道了' : '下一步'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
