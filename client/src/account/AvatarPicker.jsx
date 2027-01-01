import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Avatar flow: ask for local album access, pick one photo, crop it into a
 * square avatar inside the app and return a small JPEG data URL.
 *
 * The image never leaves this device; only the cropped data URL is saved to
 * the per-account local avatar store. No contract field is touched.
 */

const VIEW = 260;
const OUTPUT = 256;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function geometry(img, zoom, offset) {
  if (!img) return { dx: 0, dy: 0, dw: 0, dh: 0, maxX: 0, maxY: 0 };
  const baseScale = Math.max(VIEW / img.naturalWidth, VIEW / img.naturalHeight);
  const dw = img.naturalWidth * baseScale * zoom;
  const dh = img.naturalHeight * baseScale * zoom;
  const maxX = Math.max(0, (dw - VIEW) / 2);
  const maxY = Math.max(0, (dh - VIEW) / 2);
  const ox = clamp(offset.x, -maxX, maxX);
  const oy = clamp(offset.y, -maxY, maxY);
  return { dx: (VIEW - dw) / 2 + ox, dy: (VIEW - dh) / 2 + oy, dw, dh, maxX, maxY, ox, oy };
}

export default function AvatarPicker({ onClose, onSaved }) {
  const [stage, setStage] = useState('ask');
  const [error, setError] = useState('');
  const [img, setImg] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const fileInputRef = useRef(null);
  const previewRef = useRef(null);
  const sourceUrlRef = useRef(null);
  const dragRef = useRef(null);
  const aliveRef = useRef(true);

  const releaseSource = useCallback(() => {
    if (sourceUrlRef.current) {
      try { URL.revokeObjectURL(sourceUrlRef.current); } catch (_) { /* already revoked */ }
      sourceUrlRef.current = null;
    }
  }, []);

  useEffect(() => () => { aliveRef.current = false; releaseSource(); }, [releaseSource]);

  const openFileChooser = useCallback(async () => {
    setError('');
    // Native Android bridge asks for READ_MEDIA_IMAGES (or READ_EXTERNAL_STORAGE
    // on older Android) before launching the system gallery picker.
    const bridge = typeof window !== 'undefined' ? window.SpeakLoopAlbum : null;
    if (bridge && typeof bridge.requestPermission === 'function') {
      try { bridge.requestPermission(); } catch (_) { /* ignore */ }
      for (let i = 0; i < 12; i += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 250));
        if (!aliveRef.current) return;
        try {
          if (bridge.hasPermission && bridge.hasPermission()) break;
        } catch (_) { /* ignore */ }
      }
    }
    if (!aliveRef.current) return;
    if (fileInputRef.current) fileInputRef.current.click();
  }, []);

  const handleFileChange = (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!/^image\//i.test(file.type || '')) {
      setError('请选择一张图片（JPG、PNG 等）作为头像。');
      return;
    }
    releaseSource();
    const url = URL.createObjectURL(file);
    sourceUrlRef.current = url;
    const image = new Image();
    image.onload = () => {
      if (!aliveRef.current) return;
      setImg(image);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setStage('crop');
    };
    image.onerror = () => {
      releaseSource();
      setError('这张图片读取失败，请换一张相册照片。');
    };
    image.src = url;
  };

  const geom = geometry(img, zoom, offset);

  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#e8edf5';
    ctx.fillRect(0, 0, VIEW, VIEW);
    ctx.drawImage(img, geom.dx, geom.dy, geom.dw, geom.dh);
  }, [img, geom.dx, geom.dy, geom.dw, geom.dh]);

  const handlePointerDown = (event) => {
    if (!img) return;
    event.preventDefault();
    dragRef.current = { x: event.clientX - geom.ox, y: event.clientY - geom.oy };
    if (event.currentTarget.setPointerCapture) {
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch (_) { /* ignore */ }
    }
  };

  const handlePointerMove = (event) => {
    if (!dragRef.current || !img) return;
    setOffset({
      x: clamp(event.clientX - dragRef.current.x, -geom.maxX, geom.maxX),
      y: clamp(event.clientY - dragRef.current.y, -geom.maxY, geom.maxY),
    });
  };

  const handlePointerUp = () => { dragRef.current = null; };

  const handleConfirm = () => {
    if (!img) return;
    try {
      const out = document.createElement('canvas');
      out.width = OUTPUT;
      out.height = OUTPUT;
      const ctx = out.getContext('2d');
      if (!ctx) throw new Error('CANVAS_UNAVAILABLE');
      const scale = OUTPUT / VIEW;
      ctx.drawImage(img, geom.dx * scale, geom.dy * scale, geom.dw * scale, geom.dh * scale);
      const dataUrl = out.toDataURL('image/jpeg', 0.86);
      releaseSource();
      onSaved(dataUrl);
      onClose();
    } catch (_) {
      setError('裁剪头像失败，请重选一张照片。');
    }
  };

  return (
    <div className="sheet-backdrop" role="presentation" onClick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}>
      <div className="sheet av-sheet" role="dialog" aria-modal="true" aria-labelledby="av-title">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="av-file-input"
          onChange={handleFileChange}
        />

        {stage === 'ask' ? (
          <>
            <h3 id="av-title">允许访问本地相册吗？</h3>
            <p>
              SpeakLoop 想读取你相册里的一张照片，用来截取账号头像。照片只在这台手机上裁剪和保存，不上传服务器；也可以点「暂不允许」跳过。
            </p>
            <div className="sheet-actions">
              <button type="button" className="btn btn-primary btn-block" onClick={openFileChooser}>
                允许并从相册选照片
              </button>
              <button type="button" className="btn btn-ghost btn-block" onClick={onClose}>
                暂不允许
              </button>
            </div>
          </>
        ) : (
          <>
            <h3 id="av-title">截取头像</h3>
            <p>拖动照片调整位置，用下方滑杆放大或缩小，然后点「使用这张头像」。</p>
            <div
              className="av-canvas-wrap"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            >
              <canvas ref={previewRef} width={VIEW} height={VIEW} className="av-canvas" />
              <span className="av-crop-ring" aria-hidden="true" />
            </div>
            <label className="av-zoom">
              缩放
              <input
                type="range"
                min="1"
                max="3"
                step="0.05"
                value={zoom}
                onChange={(event) => setZoom(Number(event.target.value) || 1)}
              />
            </label>
            <div className="sheet-actions">
              <button type="button" className="btn btn-primary btn-block" onClick={handleConfirm}>
                使用这张头像
              </button>
              <button type="button" className="btn btn-secondary btn-block" onClick={openFileChooser}>
                重选照片
              </button>
              <button type="button" className="btn btn-ghost btn-block" onClick={onClose}>
                取消
              </button>
            </div>
          </>
        )}

        {error ? <p className="av-error" role="alert">{error}</p> : null}
      </div>
    </div>
  );
}
