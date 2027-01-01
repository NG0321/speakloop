import { useEffect, useState } from 'react';

/**
 * Loops a short local mini clip (a handful of consecutive camera frames
 * captured in ~1 second). The frames never leave the device: they are shown
 * inline as a small looping "video" so a blink in one frame is obvious and
 * does not stand in for the whole moment.
 *
 * Presentation only; accepts an optional single cover image for older reports
 * that only stored `dataUrl`.
 */
export default function MiniClip({
  frames,
  fallback = '',
  alt = '',
  intervalMs = 180,
  className = '',
}) {
  const list = Array.isArray(frames) && frames.length > 0
    ? frames.filter(Boolean)
    : fallback
      ? [fallback]
      : [];
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    setIndex(0);
  }, [list.length]);

  useEffect(() => {
    if (!playing || list.length <= 1) return undefined;
    const id = window.setInterval(() => {
      setIndex((current) => (current + 1) % list.length);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [playing, list.length, intervalMs]);

  if (list.length === 0) return null;
  const safeIndex = Math.min(index, list.length - 1);
  const isClip = list.length > 1;

  return (
    <button
      type="button"
      className={`mini-clip${className ? ` ${className}` : ''}`}
      onClick={() => isClip && setPlaying((value) => !value)}
      aria-label={isClip ? `${alt}（小视频，点击${playing ? '暂停' : '播放'}）` : alt}
    >
      <img src={list[safeIndex]} alt={alt} />
      {isClip ? (
        <>
          <span className="mini-clip-bar" aria-hidden="true">
            <i style={{ width: `${((safeIndex + 1) / list.length) * 100}%` }} />
          </span>
          <span className="mini-clip-tag" aria-hidden="true">
            {playing ? '▮▮ 小视频' : '▶ 播放'}
          </span>
        </>
      ) : null}
    </button>
  );
}
