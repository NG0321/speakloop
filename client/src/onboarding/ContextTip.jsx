import { useCallback, useEffect, useState } from 'react';
import { hasSeenTip, markTipSeen } from './guideStore.js';

const MARGIN = 12;
const GAP = 12;

/**
 * Pattern ③ 气泡提示: a small anchored bubble that points at one control the
 * first time it matters. It only shows while its target is on screen, so it
 * appears naturally as the user scrolls to that part of the page. Once
 * dismissed it never comes back for this device.
 */
export default function ContextTip({ tipKey, target, text, ready = true, placement = 'auto' }) {
  const [dismissed, setDismissed] = useState(false);
  const [pos, setPos] = useState(null);

  const compute = useCallback(() => {
    if (!ready || dismissed || hasSeenTip(tipKey)) {
      setPos(null);
      return;
    }
    const el = document.querySelector(target);
    if (!el) {
      setPos(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (r.width === 0 && r.height === 0) {
      setPos(null);
      return;
    }
    // Stay hidden until the target scrolls into view.
    if (r.bottom < 8 || r.top > vh - 8) {
      setPos(null);
      return;
    }
    const width = Math.min(300, vw - MARGIN * 2);
    const pad = 5;
    const box = {
      top: Math.max(4, r.top - pad),
      left: Math.max(4, r.left - pad),
      right: Math.min(vw - 4, r.right + pad),
      bottom: Math.min(vh - 4, r.bottom + pad),
    };
    box.width = box.right - box.left;
    box.height = box.bottom - box.top;
    const centerX = r.left + r.width / 2;
    const left = Math.max(MARGIN, Math.min(centerX - width / 2, vw - MARGIN - width));
    const spaceAbove = box.top;
    const spaceBelow = vh - box.bottom;
    let place;
    if (placement === 'above') place = spaceAbove >= 130 ? 'above' : 'below';
    else if (placement === 'below') place = spaceBelow >= 130 ? 'below' : 'above';
    else place = spaceBelow >= 150 ? 'below' : 'above';
    const caretLeft = Math.max(18, Math.min(centerX - left - 5, width - 28));
    setPos({ box, left, width, place, caretLeft, vh });
  }, [ready, dismissed, tipKey, target, placement]);

  useEffect(() => {
    compute();
    if (!ready || dismissed) return undefined;
    // Re-anchor directly on scroll/resize; no animation-frame dependency, so the
    // bubble still appears in WebViews that throttle frames in the background.
    const onRelayout = () => compute();
    window.addEventListener('resize', onRelayout);
    window.addEventListener('scroll', onRelayout, true);
    return () => {
      window.removeEventListener('resize', onRelayout);
      window.removeEventListener('scroll', onRelayout, true);
    };
  }, [compute, ready, dismissed]);

  if (!ready || dismissed || !pos) return null;
  const { box, left, width, place, caretLeft, vh } = pos;
  const bubbleStyle =
    place === 'below'
      ? { top: box.bottom + GAP, left, width }
      : { bottom: vh - box.top + GAP, left, width };
  const dismiss = () => {
    markTipSeen(tipKey);
    setDismissed(true);
  };

  return (
    <div className="ctx-tip-layer">
      <span
        className="ctx-tip-ring"
        style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
        aria-hidden="true"
      />
      <div className={`ctx-tip is-${place}`} style={bubbleStyle} role="status">
        <span className="ctx-tip-caret" style={{ left: caretLeft }} aria-hidden="true" />
        <p>{text}</p>
        <button type="button" className="ctx-tip-close" onClick={dismiss}>
          知道了
        </button>
      </div>
    </div>
  );
}
