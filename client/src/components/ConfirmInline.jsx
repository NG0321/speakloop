import { useEffect, useRef, useState } from 'react';

/**
 * Two-step inline delete confirmation.
 *
 * First tap arms the button; a second tap on 「确认删除」 runs onConfirm and
 * 「取消」 disarms it. The armed state also expires on its own. UI only.
 */
export default function ConfirmInline({
  label = '删除',
  confirmText = '确认删除？',
  confirmLabel = '确认删除',
  cancelLabel = '取消',
  onConfirm = null,
  className = '',
  disabled = false,
}) {
  const [armed, setArmed] = useState(false);
  const timerRef = useRef(null);

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!armed) return undefined;
    timerRef.current = window.setTimeout(() => setArmed(false), 8000);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [armed]);

  const confirm = () => {
    setArmed(false);
    if (onConfirm) onConfirm();
  };

  if (!armed) {
    return (
      <button
        type="button"
        className={`ci-btn${className ? ` ${className}` : ''}`}
        disabled={disabled}
        onClick={() => setArmed(true)}
      >
        {label}
      </button>
    );
  }

  return (
    <span
      className={`ci-confirm${className ? ` ${className}` : ''}`}
      role="group"
      aria-label={confirmText}
    >
      <span className="ci-text">{confirmText}</span>
      <button type="button" className="ci-btn ci-btn-danger" disabled={disabled} onClick={confirm}>
        {confirmLabel}
      </button>
      <button type="button" className="ci-btn" disabled={disabled} onClick={() => setArmed(false)}>
        {cancelLabel}
      </button>
    </span>
  );
}
