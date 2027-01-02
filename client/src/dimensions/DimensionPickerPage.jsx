import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftIcon } from '../components/icons.jsx';
import {
  DIMENSION_CODES,
  DIMENSION_GROUPS,
  DIMENSIONS,
  RECOMMENDED_CODES,
  normalizeSelected,
} from './dimensionData.js';
import './dimensions.css';

/**
 * "评析维度选择" page.
 *
 * UI shell only: the 12 option texts come verbatim from labels.js (rendered as
 * "CODE · name"), multi-select is a square checkbox on the whole row, selected
 * items are summarised as removable chips, and the primary button stays fixed
 * above the keyboard. The selected codes are returned untouched to App.jsx,
 * which sends them as focus_sub_skills with POST /diagnose.
 */

const DIMENSION_BY_CODE = Object.freeze(
  Object.fromEntries(DIMENSIONS.map((item) => [item.code, item])),
);

function CheckMark() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M5 12.5 10 17.5 19 7"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChipRemove() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M7 7l10 10M17 7 7 17"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Track the visual viewport so the fixed footer rides above the soft keyboard
 * when the browser overlays it (iOS style); with resize-based WebViews the
 * viewport height already shrinks and the same CSS variable follows along.
 */
function useVisualViewportBox() {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    if (!vv) return undefined;
    const apply = () => {
      root.style.setProperty('--dp-vh', `${Math.round(vv.height)}px`);
      root.style.setProperty('--dp-vt', `${Math.round(vv.offsetTop)}px`);
    };
    apply();
    vv.addEventListener('resize', apply);
    vv.addEventListener('scroll', apply);
    window.addEventListener('resize', apply);
    return () => {
      vv.removeEventListener('resize', apply);
      vv.removeEventListener('scroll', apply);
      window.removeEventListener('resize', apply);
      root.style.removeProperty('--dp-vh');
      root.style.removeProperty('--dp-vt');
    };
  }, []);
}

export default function DimensionPickerPage({ initialSelected, onBack, onConfirm }) {
  const [selected, setSelected] = useState(() => normalizeSelected(initialSelected));
  const scrollRef = useRef(null);
  useVisualViewportBox();

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, []);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const count = selected.length;
  const hasSelection = count > 0;
  const countLabel = `已选 ${count} / ${DIMENSION_CODES.length} 项`;

  const toggle = useCallback((code) => {
    setSelected((previous) =>
      previous.includes(code)
        ? previous.filter((item) => item !== code)
        : normalizeSelected([...previous, code]),
    );
  }, []);

  const remove = useCallback((code) => {
    setSelected((previous) => previous.filter((item) => item !== code));
  }, []);

  const applyRecommended = useCallback(() => {
    setSelected(normalizeSelected(RECOMMENDED_CODES));
  }, []);

  const applyAll = useCallback(() => {
    setSelected([...DIMENSION_CODES]);
  }, []);

  const applyReset = useCallback(() => {
    setSelected([]);
  }, []);

  const handleConfirm = useCallback(() => {
    if (selected.length === 0) return;
    if (onConfirm) onConfirm([...selected]);
  }, [selected, onConfirm]);

  return (
    <section className="dp-page" aria-label="评析维度选择">
      <header className="dp-header">
        <div className="dp-top">
          <button type="button" className="dp-back" onClick={onBack} aria-label="返回上一页">
            <ArrowLeftIcon />
            <span>返回</span>
          </button>
          <div className="dp-heading">
            <h1>评析维度选择</h1>
          </div>
          <span className="dp-count" role="status" aria-live="polite">
            已选 <b>{count}</b> / {DIMENSION_CODES.length} 项
          </span>
        </div>
        <p className="dp-sub">可多选；勾了哪几项，报告就按哪几项评。</p>

        <div
          className={`dp-chips${hasSelection ? '' : ' is-empty'}`}
          aria-label={countLabel}
        >
          {hasSelection ? (
            selected.map((code) => {
              const item = DIMENSION_BY_CODE[code];
              return (
                <span className="dp-chip" key={code}>
                  <span className="dp-chip-text">{item.text}</span>
                  <button
                    type="button"
                    className="dp-chip-x"
                    aria-label={`取消已选：${code}`}
                    onClick={() => remove(code)}
                  >
                    <ChipRemove />
                  </button>
                </span>
              );
            })
          ) : (
            <span className="dp-chips-empty">还没有勾选维度，点下面任意一项开始</span>
          )}
        </div>

        <div className="dp-tools" role="group" aria-label="选择快捷操作">
          <button type="button" className="dp-tool" onClick={applyRecommended}>
            推荐组合
          </button>
          <span className="dp-tool-sep" aria-hidden="true">
            ·
          </span>
          <button type="button" className="dp-tool" onClick={applyAll}>
            全选
          </button>
          <span className="dp-tool-sep" aria-hidden="true">
            ·
          </span>
          <button type="button" className="dp-tool" onClick={applyReset}>
            重置
          </button>
        </div>
      </header>

      <div className="dp-scroll" ref={scrollRef}>
        {DIMENSION_GROUPS.map((group) => (
          <section className="dp-group" key={group.key} aria-labelledby={`dp-group-${group.key}`}>
            <div className="dp-group-head">
              <div className="dp-group-title">
                <span className="dp-group-letter" aria-hidden="true">
                  {group.key}
                </span>
                <h2 id={`dp-group-${group.key}`}>{group.title}</h2>
              </div>
              <p className="dp-group-desc">{group.desc}</p>
            </div>
            <div className="dp-group-list">
              {group.codes.map((code) => {
                const item = DIMENSION_BY_CODE[code];
                const checked = selectedSet.has(code);
                return (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    className={`dp-row${checked ? ' is-checked' : ''}`}
                    data-code={code}
                    key={code}
                    onClick={() => toggle(code)}
                  >
                    <span className="dp-row-text">{item.text}</span>
                    <span className="dp-box" aria-hidden="true">
                      <CheckMark />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        <p className="dp-foot-note">
          报告只列出你勾选的维度；没勾的维度不会出现在这次报告里。
        </p>
      </div>

      <footer className="dp-footer">
        {hasSelection ? null : (
          <p className="dp-footer-hint" role="status">
            至少选 1 项
          </p>
        )}
        <button
          type="button"
          className="dp-primary"
          disabled={!hasSelection}
          onClick={handleConfirm}
        >
          开始评析
        </button>
      </footer>
    </section>
  );
}
