import { useCallback, useEffect, useRef, useState } from 'react';
import { describePolishError, postPolishScript } from '../api/polish.js';

/**
 * Optional script-polishing block (润色).
 *
 * The user decides whether it is on; the switch preference stays on this
 * device. When on, the user's own script is posted to POST /polish/script
 * together with the measured prosody numbers (when available), and the
 * backend-returned rewrite is displayed verbatim. This component never
 * rewrites, trims or generates any script text itself.
 */

const PREF_KEY = 'speakloop.polish.on.v1';

function readPref() {
  try {
    return window.localStorage.getItem(PREF_KEY) === '1';
  } catch (_) {
    return false;
  }
}

function writePref(value) {
  try {
    window.localStorage.setItem(PREF_KEY, value ? '1' : '0');
  } catch (_) {
    /* storage unavailable: preference stays in memory */
  }
}

const DEFAULT_LEAD =
  '开启后按你这篇稿子的句子逐句给出针对性修改：删套话和冗词、拆太长句、标出该重读的词和断句位置；练习里还会结合本次实测的语速、语调、轻重音和停顿给建议。';

function SentenceCard({ sentence }) {
  const {
    index,
    original,
    revised,
    changed,
    issues = [],
    actions = [],
    phrases = [],
    stress_words: stressWords = [],
  } = sentence || {};
  return (
    <article className={`polish-sent${changed ? ' is-changed' : ''}`}>
      <div className="polish-sent-head">
        <span className="polish-sent-no">第 {(Number(index) || 0) + 1} 句</span>
        {changed ? <span className="polish-tag polish-tag-changed">已修改</span> : <span className="polish-tag">保持原句</span>}
        {issues.map((text, i) => (
          <span className="polish-tag polish-tag-issue" key={`issue-${i}`}>{text}</span>
        ))}
      </div>
      <p className="polish-orig">{original}</p>
      {changed ? <p className="polish-rev">{revised}</p> : null}
      {actions.length > 0 ? (
        <ul className="polish-actions">
          {actions.map((text, i) => (
            <li key={`action-${i}`}>{text}</li>
          ))}
        </ul>
      ) : null}
      {stressWords.length > 0 ? (
        <p className="polish-meta">
          <span>重读</span>
          {stressWords.join(' · ')}
        </p>
      ) : null}
      {phrases.length > 0 ? (
        <p className="polish-meta">
          <span>断句</span>
          {phrases.join(' / ')}
        </p>
      ) : null}
    </article>
  );
}

export default function PolishPanel({
  script,
  measured = null,
  title = '演讲稿润色',
  lead = DEFAULT_LEAD,
  className = '',
}) {
  const [on, setOn] = useState(readPref);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const loadedKeyRef = useRef('');
  const trimmed = String(script || '').trim();
  const measuredKey = measured ? JSON.stringify(measured) : '';

  const run = useCallback(async () => {
    if (!trimmed) {
      setError('稿子是空的，先写一句英文再润色。');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const payload = await postPolishScript({
        script: trimmed,
        measured: measured && typeof measured === 'object' ? measured : undefined,
      });
      setResult(payload);
    } catch (err) {
      setResult(null);
      setError(describePolishError(err));
    } finally {
      setLoading(false);
    }
  }, [trimmed, measured]);

  useEffect(() => {
    if (!on || !trimmed) return;
    const key = `${trimmed}|${measuredKey}`;
    if (loadedKeyRef.current === key) return;
    loadedKeyRef.current = key;
    void run();
  }, [on, trimmed, measuredKey, run]);

  const handleToggle = () => {
    const next = !on;
    setOn(next);
    writePref(next);
  };

  const handleCopy = async () => {
    const text = result && result.full_rewrite ? result.full_rewrite : '';
    if (!text) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const input = document.createElement('textarea');
        input.value = text;
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch (_) {
      setCopied(false);
    }
  };

  const stats = result && result.stats ? result.stats : null;
  const sentences = result && Array.isArray(result.sentences) ? result.sentences : [];
  const notes = result && Array.isArray(result.delivery_notes) ? result.delivery_notes : [];
  const references = result && Array.isArray(result.references) ? result.references : [];
  const changedSentences = sentences.filter(
    (item) =>
      item &&
      (item.changed ||
        (Array.isArray(item.actions) && item.actions.length > 0) ||
        (Array.isArray(item.issues) && item.issues.length > 0)),
  );

  return (
    <section className={`polish-box${className ? ` ${className}` : ''}${on ? ' is-on' : ''}`} aria-label={title}>
      <div className="polish-head">
        <div className="polish-head-text">
          <h3>{title}</h3>
          <p>{lead}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          className={`polish-switch${on ? ' is-on' : ''}`}
          onClick={handleToggle}
        >
          <span className="polish-switch-dot" aria-hidden="true" />
          {on ? '已开启' : '未开启'}
        </button>
      </div>

      {!on ? null : loading && !result ? (
        <p className="polish-state" role="status">
          <span className="spinner spinner-sm" aria-hidden="true" /> 正在按这篇稿子润色…
        </p>
      ) : error ? (
        <div className="polish-state polish-state-error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { loadedKeyRef.current = ''; void run(); }}>
            重试
          </button>
        </div>
      ) : result ? (
        <div className="polish-body">
          <p className="polish-summary">{result.summary}</p>
          {stats ? (
            <div className="polish-stats">
              <span>文体：{result.style_label}</span>
              <span>{stats.sentence_count} 句</span>
              <span>
                {stats.word_count_before} 词 → {stats.word_count_after} 词
              </span>
              <span>改写 {stats.changed_count} 句</span>
              {stats.long_sentence_count > 0 ? <span>长句 {stats.long_sentence_count} 句</span> : null}
            </div>
          ) : null}

          {notes.length > 0 ? (
            <div className="polish-notes">
              <h4>结合本次实测的朗读建议</h4>
              <ul>
                {notes.map((text, i) => (
                  <li key={`note-${i}`}>{text}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {changedSentences.length > 0 ? (
            <div className="polish-sents">
              <h4>逐句修改（{changedSentences.length} 句有改动或改写提示）</h4>
              {changedSentences.map((sentence) => (
                <SentenceCard key={sentence.index} sentence={sentence} />
              ))}
            </div>
          ) : (
            <div className="polish-sents">
              <h4>逐句修改</h4>
              <p className="polish-keep">句子结构没有需要改的地方，可以按下面的重读词和断句位置再读一遍。</p>
              {sentences.slice(0, 3).map((sentence) => (
                <SentenceCard key={sentence.index} sentence={sentence} />
              ))}
            </div>
          )}

          {result.full_rewrite ? (
            <div className="polish-full">
              <div className="polish-full-head">
                <h4>润色后的整篇稿子</h4>
                <button type="button" className="pc-mini-btn" onClick={handleCopy}>
                  {copied ? '已复制' : '复制整篇'}
                </button>
              </div>
              <p className="polish-full-text">{result.full_rewrite}</p>
            </div>
          ) : null}

          {references.length > 0 ? (
            <div className="polish-refs">
              <h4>对照的本地演讲参考</h4>
              <ul>
                {references.map((ref) => (
                  <li key={ref.id}>
                    <strong>{ref.title}</strong>
                    <span>（{ref.style_label}）</span>
                    {ref.delivery_hint ? <span className="polish-ref-hint"> · {ref.delivery_hint}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
