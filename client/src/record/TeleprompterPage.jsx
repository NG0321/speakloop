import { useState } from 'react';
import { CheckIcon, PauseIcon, PlayIcon, TrashIcon } from '../components/icons.jsx';

/**
 * 全屏提词器：大字号英文参考稿 + 底部居中「暂停 / 提交」。
 *
 * The recording itself stays owned by App; this page only renders the script
 * and forwards UI events. No text is generated or rewritten here.
 */

const MIN_FONT = 22;
const MAX_FONT = 46;
const FONT_STEP = 4;

function formatClock(seconds) {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(1).padStart(4, '0')}`;
}

export default function TeleprompterPage({
  referenceText,
  elapsedSec,
  limitSec,
  phase,
  paused,
  message,
  onBack,
  onStartNow,
  onPauseToggle,
  onSubmit,
  onDeleteRecording,
  onRetry,
  onRestartEngine,
}) {
  const [fontSize, setFontSize] = useState(30);

  const ready = phase === 'ready';
  const recording = phase === 'recording';
  const busy = phase === 'requesting' || phase === 'uploading';

  return (
    <main className="prompt-page">
      <header className="prompt-top">
        <button type="button" className="prompt-top-btn" onClick={onBack}>
          退出
        </button>
        <div className={`prompt-status${recording && !paused ? ' is-live' : ''}`} role="status">
          <span className="prompt-dot" aria-hidden="true" />
          <span>
            {ready
              ? '准备就绪 · 还未开始'
              : paused
                ? '已暂停'
                : recording
                  ? `录音中 ${formatClock(elapsedSec)} / ${formatClock(limitSec || 120)}`
                  : phase === 'uploading'
                    ? '正在生成报告…'
                    : '录音'}
          </span>
        </div>
        <div className="prompt-font" aria-label="调整字号">
          <button
            type="button"
            className="prompt-top-btn"
            aria-label="缩小字号"
            disabled={fontSize <= MIN_FONT}
            onClick={() => setFontSize((size) => Math.max(MIN_FONT, size - FONT_STEP))}
          >
            A-
          </button>
          <button
            type="button"
            className="prompt-top-btn"
            aria-label="放大字号"
            disabled={fontSize >= MAX_FONT}
            onClick={() => setFontSize((size) => Math.min(MAX_FONT, size + FONT_STEP))}
          >
            A+
          </button>
        </div>
      </header>

      <section className="prompt-body" aria-label="英文参考稿">
        <p className="prompt-text" style={{ fontSize: `${fontSize}px` }}>
          {referenceText}
        </p>
      </section>

      {paused && recording ? (
        <div className="prompt-paused-banner" role="status">已暂停录音，点「继续」恢复</div>
      ) : null}

      {ready ? (
        <div className="prompt-ready-banner" role="status">
          还没开始录音，点下方「开始录音」才会计时和抓拍
        </div>
      ) : null}

      {ready ? (
        <footer className="prompt-dock">
          <button
            type="button"
            className="prompt-btn prompt-btn-submit prompt-btn-start"
            onClick={onStartNow}
          >
            <PlayIcon />
            <span>开始录音</span>
          </button>
        </footer>
      ) : (
        <footer className="prompt-dock prompt-dock-three">
          <button
            type="button"
            className="prompt-btn prompt-btn-pause"
            onClick={onPauseToggle}
            disabled={!recording}
          >
            {paused ? <PlayIcon /> : <PauseIcon />}
            <span>{paused ? '继续' : '暂停'}</span>
          </button>
          <button
            type="button"
            className="prompt-btn prompt-btn-delete"
            onClick={onDeleteRecording}
            disabled={!recording}
          >
            <TrashIcon />
            <span>删除</span>
          </button>
          <button
            type="button"
            className="prompt-btn prompt-btn-submit"
            onClick={onSubmit}
            disabled={!recording}
          >
            <CheckIcon />
            <span>提交</span>
          </button>
        </footer>
      )}

      {busy ? (
        <div className="prompt-overlay" role="status">
          <span className="spinner" aria-hidden="true" />
          <strong>{phase === 'requesting' ? '正在准备录音设备…' : '正在上传录音并生成诊断报告…'}</strong>
          <span>
            {phase === 'requesting'
              ? '如弹出麦克风或摄像头授权提示，请选择「允许」'
              : '完成后会自动打开报告'}
          </span>
        </div>
      ) : null}

      {phase === 'failed' ? (
        <div className="prompt-overlay" role="alert">
          <strong>上传失败</strong>
          <span>{message || '网络不稳定，本地录音已保留，可直接重试。'}</span>
          <div className="prompt-overlay-actions">
            <button type="button" className="prompt-btn prompt-btn-submit" onClick={onRetry}>
              <span>重试上传</span>
            </button>
            {onRestartEngine ? (
              <button type="button" className="prompt-btn prompt-btn-pause" onClick={onRestartEngine}>
                <span>重启引擎</span>
              </button>
            ) : null}
            <button type="button" className="prompt-btn prompt-btn-delete" onClick={onDeleteRecording}>
              <TrashIcon />
              <span>删除本次录音</span>
            </button>
            <button type="button" className="prompt-btn prompt-btn-pause" onClick={onBack}>
              <span>返回首页</span>
            </button>
          </div>
        </div>
      ) : null}

      {phase === 'interrupted' ? (
        <div className="prompt-overlay" role="alert">
          <strong>录音被中断</strong>
          <span>{message || '已中断，请返回首页重新录制。'}</span>
          <div className="prompt-overlay-actions">
            <button type="button" className="prompt-btn prompt-btn-submit" onClick={onBack}>
              <span>返回首页</span>
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}
