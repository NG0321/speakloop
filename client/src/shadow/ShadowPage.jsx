import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftIcon } from '../components/icons.jsx';
import { MIN_RECORD_SECONDS, WavRecorder } from '../audio/wavRecorder.js';
import { getVideo } from '../storage/videoStore.js';
import { decodeToMono16k, loadVideoSamples, playSampleWindow } from './mediaDecode.js';
import {
  SHADOW_SAMPLE_RATE,
  detectSentences,
  extractFeatures,
  isUsableUserFeatures,
  parseWavBytes,
  splitScriptSentences,
} from './speechAnalysis.js';
import {
  MAX_WEIGHT,
  PASS_OPTIONS,
  SHADOW_DIMENSIONS,
  SHADOW_PRESETS,
  loadRubric,
  rubricName,
  saveRubric,
} from './rubric.js';
import {
  clearShadowRecord,
  readShadowRecord,
  saveShadowAttempt,
  saveShadowScript,
} from './shadowStore.js';
import { describeShadowError, postShadowScore, postShadowSummary } from '../api/shadow.js';
import './shadow.css';

/**
 * Shadowing (影子跟读) page.
 *
 * Local video: decodes the audio track on-device, cuts it into sentences by
 * pauses, lets the user shadow one sentence at a time and scores the gap to
 * the original speaker (pitch contour, stress/energy, rhythm, pauses, clarity
 * proxies). Link videos: the browser cannot read the remote sound, so the
 * page falls back to a pasted script (text mode, no original-voice pitch
 * comparison).
 *
 * All numeric measurement happens locally; the backend computes scores, OIS
 * items and the experience summary, and this page renders that text verbatim.
 */

const SESSION_ID = 'sess-0001';

function padClock(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`;
}

function countWords(text) {
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter((word) => /[A-Za-z0-9]/.test(word)).length;
}

function errorTextForExtract(error) {
  const code = error && error.message ? error.message : '';
  if (code === 'TOO_LARGE') return '这个视频文件超过 320MB，建议截取 1—3 分钟要跟读的片段后再导入。';
  if (code === 'TOO_LONG') return '视频里的声音超过 5 分钟，请截取要跟读的片段后再导入。';
  if (code === 'FETCH_FAILED') return '没能读取到本机视频文件，可能文件已被移动或删除；可以重新导入，或改用下面的「文稿切句」。';
  if (code === 'DECODE_FAILED' || code === 'UNSUPPORTED_VIDEO') {
    return '没能读取这条视频的声音（编码不支持或文件已损坏）；可以改用下面的「文稿切句」，或换一段视频再试。';
  }
  if (code === 'DECODE_UNSUPPORTED') return '当前系统不支持解码音频，请改用下面的「文稿切句」。';
  return '提取原声失败，可以改用下面的「文稿切句」跟读。';
}

function micErrorText(error) {
  const name = error && error.name ? error.name : '';
  if (name === 'NotAllowedError') return '麦克风权限被拒绝，请在系统设置里允许后再试。';
  if (name === 'NotFoundError') return '没有找到可用的麦克风。';
  if (name === 'NotReadableError') return '麦克风被其他程序占用，请关闭后重试。';
  return '无法开始录音，请检查麦克风权限后重试。';
}

function OisMini({ item }) {
  const sev = ['high', 'medium', 'low'].includes(item.severity) ? item.severity : 'low';
  const sevLabel = sev === 'high' ? '优先改' : sev === 'medium' ? '值得改' : '小问题 / 亮点';
  const dimLabel = { pronunciation: '发音', fluency: '流利', prosody: '韵律', content: '内容' }[item.dimension] || item.dimension;
  return (
    <article className={`sh-ois sh-ois-${sev}`}>
      <div className="sh-ois-head">
        <span className="sh-ois-tag">{dimLabel} · {sevLabel}</span>
        <span className="sh-ois-id">{item.id}</span>
      </div>
      <div className="sh-ois-row">
        <span>观察</span>
        <p>{item.observation}</p>
      </div>
      <div className="sh-ois-row">
        <span>影响</span>
        <p>{item.impact}</p>
      </div>
      <div className="sh-ois-row sh-ois-row-s">
        <span>建议</span>
        <p>{item.suggestion}</p>
      </div>
    </article>
  );
}

function ScoreResult({ result }) {
  const percent = Math.round(result.total * 100);
  const passPercent = Math.round(result.pass_score * 100);
  return (
    <div className="sh-result">
      <div className="sh-result-top">
        <div className={`sh-total${result.passed ? ' is-pass' : ' is-retry'}`}>
          <strong>{percent}</strong>
          <span>分</span>
        </div>
        <div className="sh-verdict">
          <strong>{result.passed ? '达到过关线' : '还没到过关线'}（过关线 {passPercent} 分）</strong>
          <p>{result.summary_line}</p>
        </div>
      </div>

      <div className="sh-dims">
        {result.dimensions.map((dim) => {
          const score = Math.round(Number(dim.score) * 100);
          return (
            <div className={`sh-dim${dim.used ? '' : ' is-off'}`} key={dim.key}>
              <div className="sh-dim-row">
                <span className="sh-dim-label">{dim.label}</span>
                <span className="sh-dim-weight">
                  {dim.used
                    ? `权重 ${dim.weight}`
                    : dim.weight > 0
                      ? '不参与（无原声）'
                      : '不参与'}
                </span>
                <span className="sh-dim-track" aria-hidden="true">
                  {dim.used ? <span className="sh-dim-fill" style={{ width: `${score}%` }} /> : null}
                </span>
                <strong className="sh-dim-score">{dim.used ? score : '—'}</strong>
              </div>
              <p className="sh-dim-detail">{dim.detail}</p>
            </div>
          );
        })}
      </div>

      {result.gaps && result.gaps.length > 0 ? (
        <div className="sh-gaps">
          <strong>{result.mode === 'audio' ? '和原声的差距' : '和目标的差距'}</strong>
          <ul>
            {result.gaps.map((gap, index) => (
              <li key={`gap-${index}`}>{gap}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="sh-no-gap">
          {result.mode === 'audio' ? '和原声已经很接近，没有明显差距。' : '和文稿目标已经很接近，没有明显差距。'}
        </p>
      )}

      {result.items && result.items.length > 0 ? (
        <div className="sh-ois-list">
          {result.items.map((item) => (
            <OisMini key={item.id} item={item} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SummaryCard({ summary, loading, error, onRefresh }) {
  if (error && !summary) {
    return (
      <section className="sh-card sh-summary">
        <div className="sh-summary-head">
          <h2>总结经验</h2>
          <button type="button" className="sh-mini-btn" onClick={onRefresh} disabled={loading}>
            重试
          </button>
        </div>
        <p className="sh-error" role="alert">{error}</p>
      </section>
    );
  }
  if (!summary) return null;
  const labelOf = (key) => {
    const meta = SHADOW_DIMENSIONS.find((dim) => dim.key === key);
    return meta ? meta.label : key || '';
  };
  return (
    <section className="sh-card sh-summary">
      <div className="sh-summary-head">
        <h2>总结经验</h2>
        <button type="button" className="sh-mini-btn" onClick={onRefresh} disabled={loading}>
          {loading ? '更新中…' : '按最新成绩更新'}
        </button>
      </div>
      <div className="sh-summary-stats">
        <div>
          <span>已练</span>
          <strong>{summary.sentences_practiced} 句</strong>
        </div>
        <div>
          <span>过线</span>
          <strong>{summary.sentences_passed} 句</strong>
        </div>
        <div>
          <span>平均</span>
          <strong>{Math.round(summary.average_total * 100)} 分</strong>
        </div>
      </div>
      <div className="sh-summary-dims">
        {summary.dimensions.map((dim) => (
          <div className="sh-dim" key={dim.key}>
            <div className="sh-dim-row">
              <span className="sh-dim-label">{dim.label}</span>
              <span className="sh-dim-weight">平均</span>
              <span className="sh-dim-track" aria-hidden="true">
                <span className="sh-dim-fill" style={{ width: `${Math.round(dim.score * 100)}%` }} />
              </span>
              <strong className="sh-dim-score">{Math.round(dim.score * 100)}</strong>
            </div>
          </div>
        ))}
      </div>
      {summary.strongest || summary.weakest ? (
        <p className="sh-summary-tags">
          差距最小：{labelOf(summary.strongest)} · 差距最大：{labelOf(summary.weakest)}
        </p>
      ) : null}
      <p className="sh-summary-text">{summary.summary}</p>
      {summary.next_steps && summary.next_steps.length > 0 ? (
        <div className="sh-next">
          <strong>下一步这样练</strong>
          <ol>
            {summary.next_steps.map((step, index) => (
              <li key={`step-${index}`}>{step}</li>
            ))}
          </ol>
        </div>
      ) : null}
      {summary.items && summary.items.length > 0 ? (
        <div className="sh-ois-list">
          {summary.items.map((item) => (
            <OisMini key={item.id} item={item} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

export default function ShadowPage({ videoId, onBack, onOpenLibrary }) {
  const [video, setVideo] = useState(undefined); // undefined=loading, null=missing
  const [stage, setStage] = useState('loading'); // loading | intro | extracting | ready
  const [sentences, setSentences] = useState([]);
  const [hasAudio, setHasAudio] = useState(false);
  const [selected, setSelected] = useState(0);
  const [scriptInput, setScriptInput] = useState('');
  const [rubric, setRubric] = useState(() => loadRubric());
  const [results, setResults] = useState({});
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [phase, setPhase] = useState('idle'); // idle | requesting | recording | scoring
  const [elapsedSec, setElapsedSec] = useState(0);
  const [playing, setPlaying] = useState(null);
  const [error, setError] = useState('');
  const [practiceError, setPracticeError] = useState('');
  const [notice, setNotice] = useState('');

  const audioRef = useRef(null);
  const refFeatureCacheRef = useRef(new Map());
  const recorderRef = useRef(null);
  const timerRef = useRef(null);
  const practiceRef = useRef(null);
  const playingRef = useRef(null);
  const stopPlaybackRef = useRef(null);

  // Latest values for async callbacks that finish after a re-render.
  const videoRef = useRef(video);
  videoRef.current = video;
  const sentencesRef = useRef(sentences);
  sentencesRef.current = sentences;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const hasAudioRef = useRef(hasAudio);
  hasAudioRef.current = hasAudio;
  const rubricRef = useRef(rubric);
  rubricRef.current = rubric;
  const resultsRef = useRef(results);
  resultsRef.current = results;
  const summaryRef = useRef(summary);
  summaryRef.current = summary;

  const selectedSentence = useMemo(
    () => sentences.find((item) => item.index === selected) || sentences[0] || null,
    [sentences, selected],
  );
  const selectedRefForRender = selectedSentence ? selectedSentence.index : 0;
  const selectedResult = selectedSentence ? results[selectedSentence.index] || null : null;
  const practicedList = Object.values(results);
  const practicedCount = practicedList.length;
  const averageTotal = practicedCount
    ? Math.round(
        (practicedList.reduce((sum, item) => sum + Number(item.total || 0), 0) / practicedCount) * 100,
      )
    : 0;
  const isLinkVideo = Boolean(video && video.kind === 'link' && !video.blob && !video.path);
  const localVideo = Boolean(video && !isLinkVideo);
  const hasTiming =
    hasAudio &&
    Boolean(selectedSentence) &&
    selectedSentence.startSec !== null &&
    selectedSentence.startSec !== undefined;
  const maxRecordSec = hasTiming
    ? Math.max(3, Math.min(15, Math.round((Number(selectedSentence.durationSec) || 2) * 2 + 1)))
    : 12;

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    if (stopPlaybackRef.current) {
      try {
        stopPlaybackRef.current();
      } catch (_) {
        /* already stopped */
      }
      stopPlaybackRef.current = null;
    }
    playingRef.current = null;
    setPlaying(null);
  }, []);

  // Load the library video + this device's previous scores for it.
  useEffect(() => {
    let cancelled = false;
    setStage('loading');
    setVideo(undefined);
    setError('');
    setNotice('');
    setPracticeError('');
    setSentences([]);
    setSummary(null);
    setSummaryError('');
    setSelected(0);
    setPhase('idle');
    setElapsedSec(0);
    hasAudioRef.current = false;
    setHasAudio(false);
    audioRef.current = null;
    refFeatureCacheRef.current = new Map();
    stopPlayback();
    (async () => {
      const found = await getVideo(videoId);
      if (cancelled) return;
      if (!found) {
        setVideo(null);
        setStage('intro');
        return;
      }
      setVideo(found);
      const record = readShadowRecord(videoId);
      setResults(record.attempts || {});
      setScriptInput(record.scriptText || '');
      setStage('intro');
    })();
    return () => {
      cancelled = true;
    };
  }, [videoId, stopPlayback]);

  // Unmount cleanup.
  useEffect(
    () => () => {
      clearTimer();
      if (recorderRef.current) {
        recorderRef.current.cancel();
        recorderRef.current = null;
      }
      if (stopPlaybackRef.current) {
        try {
          stopPlaybackRef.current();
        } catch (_) {
          /* ignore */
        }
      }
    },
    [clearTimer],
  );

  const refreshSummary = useCallback(async (nextResults) => {
    const list = Object.values(nextResults || {});
    if (list.length === 0) {
      setSummary(null);
      return;
    }
    setSummaryLoading(true);
    setSummaryError('');
    try {
      const payload = {
        session_id: SESSION_ID,
        results: list
          .slice()
          .sort((a, b) => a.sentence_index - b.sentence_index)
          .map((item) => ({
            sentence_index: item.sentence_index,
            total: item.total,
            passed: item.passed,
            mode: item.mode,
            dimensions: Object.fromEntries(
              (item.dimensions || [])
                .filter((dim) => dim.used)
                .map((dim) => [dim.key, dim.score]),
            ),
          })),
      };
      const data = await postShadowSummary(payload);
      setSummary(data);
    } catch (err) {
      setSummaryError(describeShadowError(err));
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  // ---- Sentence extraction -------------------------------------------------

  const handleExtract = useCallback(async () => {
    const current = videoRef.current;
    if (!current || isLinkVideo) return;
    setError('');
    setNotice('');
    setStage('extracting');
    // Yield one frame so the progress card paints before heavy decoding.
    await new Promise((resolve) => window.setTimeout(resolve, 40));
    try {
      const decoded = await loadVideoSamples(current);
      const segments = detectSentences(decoded.samples, decoded.sampleRate);
      if (!segments.length) {
        setStage('intro');
        setError('没有从原声里找到清晰的句子（可能是纯音乐或人声太轻）。可以改用下面的「文稿切句」。');
        return;
      }
      audioRef.current = { samples: decoded.samples, durationSec: decoded.durationSec };
      refFeatureCacheRef.current = new Map();
      hasAudioRef.current = true;
      setHasAudio(true);
      const list = segments.map((segment, index) => ({
        index,
        startSample: segment.startSample,
        endSample: segment.endSample,
        startSec: segment.startSec,
        endSec: segment.endSec,
        durationSec: segment.durationSec,
        text: '',
      }));
      setSentences(list);
      sentencesRef.current = list;
      setSelected(0);
      selectedRef.current = 0;
      setElapsedSec(0);
      setStage('ready');
      setNotice(`已从原声切出 ${list.length} 句${segments.length >= 24 ? '（最多列出前 24 句）' : ''}。`);
      window.setTimeout(() => {
        window.scrollTo(0, 0);
      }, 0);
    } catch (err) {
      setStage('intro');
      setError(errorTextForExtract(err));
    }
  }, [isLinkVideo]);

  const handleTextStart = useCallback(() => {
    const text = scriptInput.trim();
    if (!text) {
      setError('先把视频里的英文台词粘贴到文本框里，再点「用文稿切句」。');
      return;
    }
    const parts = splitScriptSentences(text);
    if (!parts.length) {
      setError('没有切出完整的句子，请检查粘贴的内容是不是英文台词。');
      return;
    }
    const list = parts.map((sentence, index) => ({
      index,
      startSample: null,
      endSample: null,
      startSec: null,
      endSec: null,
      durationSec: null,
      text: sentence,
    }));
    setError('');
    setSentences(list);
    sentencesRef.current = list;
    setSelected(0);
    selectedRef.current = 0;
    setElapsedSec(0);
    setStage('ready');
    setNotice(`已按标点切成 ${list.length} 句（文稿模式，不含原声语调对比）。`);
    if (videoRef.current) saveShadowScript(videoRef.current.id, text);
    window.setTimeout(() => {
      window.scrollTo(0, 0);
    }, 0);
  }, [scriptInput]);

  // ---- Per-sentence playback / recording ----------------------------------

  const handlePlay = useCallback(
    (sentence) => {
      if (!sentence || !hasAudioRef.current || !audioRef.current) return;
      if (sentence.startSec === null || sentence.startSec === undefined) return;
      if (playingRef.current === sentence.index) {
        stopPlayback();
        return;
      }
      stopPlayback();
      const duration = Math.max(0.2, Number(sentence.durationSec) || 1);
      const handle = playSampleWindow(audioRef.current.samples, sentence.startSec, duration);
      if (!handle) {
        setPracticeError('当前环境不能播放原声，请检查系统媒体音量。');
        return;
      }
      playingRef.current = sentence.index;
      setPlaying(sentence.index);
      stopPlaybackRef.current = () => handle.stop();
      handle.finished.then(() => {
        if (playingRef.current === sentence.index) {
          playingRef.current = null;
          stopPlaybackRef.current = null;
          setPlaying(null);
        }
      });
    },
    [stopPlayback],
  );

  const stopAndScore = useCallback(
    async (recorder) => {
      clearTimer();
      if (recorderRef.current === recorder) recorderRef.current = null;
      setPhase('scoring');
      let outcome = { blob: null, durationSec: 0, reason: 'decode' };
      try {
        outcome = await recorder.stop();
      } catch (_) {
        /* keep the empty outcome */
      }
      const { blob, durationSec, reason } = outcome;
      if (!blob || durationSec < MIN_RECORD_SECONDS) {
        setPhase('idle');
        setPracticeError(
          reason === 'silent' || reason === 'empty' || reason === 'decode'
            ? '没有录到声音，请检查麦克风是否被其他应用占用或静音，然后再读一遍。'
            : '录音太短（至少 0.5 秒），请把整句读完再停。',
        );
        return;
      }
      const sentence = sentencesRef.current.find((item) => item.index === selectedRef.current);
      if (!sentence) {
        setPhase('idle');
        return;
      }
      try {
        const buffer = await blob.arrayBuffer();
        const wav = parseWavBytes(buffer);
        let samples;
        let rate;
        if (wav) {
          samples = wav.samples;
          rate = wav.sampleRate;
        } else {
          const decoded = await decodeToMono16k(buffer);
          samples = decoded.samples;
          rate = decoded.sampleRate;
        }
        const userFeatures = extractFeatures(samples, rate, {
          wordCount: sentence.text ? countWords(sentence.text) : 0,
        });
        if (!isUsableUserFeatures(userFeatures)) {
          setPhase('idle');
          setPracticeError('没有听到清晰的朗读声，请靠近麦克风把这一句完整读一遍。');
          return;
        }
        let referenceFeatures = null;
        let mode = 'text';
        if (
          hasAudioRef.current &&
          audioRef.current &&
          sentence.startSec !== null &&
          sentence.startSec !== undefined
        ) {
          const cache = refFeatureCacheRef.current;
          if (!cache.has(sentence.index)) {
            const audio = audioRef.current;
            const sr = SHADOW_SAMPLE_RATE;
            const start = Math.max(0, Math.floor(sentence.startSec * sr));
            const end = Math.min(audio.samples.length, Math.ceil(sentence.endSec * sr));
            cache.set(
              sentence.index,
              extractFeatures(audio.samples.subarray(start, end), sr, {}),
            );
          }
          const cached = cache.get(sentence.index);
          if (cached && cached.active_sec >= 0.2) {
            referenceFeatures = cached;
            mode = 'audio';
          }
        }
        const payload = {
          session_id: SESSION_ID,
          sentence_index: sentence.index,
          sentence_text: sentence.text || '',
          mode,
          rubric: {
            weights: { ...rubricRef.current.weights },
            pass_score: rubricRef.current.passScore,
          },
          user: userFeatures,
        };
        if (mode === 'audio') payload.reference = referenceFeatures;
        const result = await postShadowScore(payload);
        const nextResults = { ...resultsRef.current, [sentence.index]: result };
        resultsRef.current = nextResults;
        setResults(nextResults);
        const currentVideo = videoRef.current;
        if (currentVideo) saveShadowAttempt(currentVideo.id, result);
        setPhase('idle');
        setElapsedSec(durationSec);
        setPracticeError('');
        if (summaryRef.current) void refreshSummary(nextResults);
      } catch (err) {
        setPhase('idle');
        setPracticeError(describeShadowError(err));
      }
    },
    [clearTimer, refreshSummary],
  );

  const stopAndScoreRef = useRef(stopAndScore);
  stopAndScoreRef.current = stopAndScore;

  const handleToggleRecord = useCallback(async () => {
    if (phase === 'requesting' || phase === 'scoring') return;
    setPracticeError('');
    setError('');
    if (recorderRef.current) {
      await stopAndScoreRef.current(recorderRef.current);
      return;
    }
    if (!selectedSentence) return;
    stopPlayback();
    setPhase('requesting');
    const recorder = new WavRecorder();
    try {
      await recorder.start({
        maxSeconds: maxRecordSec,
        onLimitReached: () => {
          if (recorderRef.current === recorder) stopAndScoreRef.current(recorder);
        },
      });
      recorderRef.current = recorder;
      clearTimer();
      timerRef.current = window.setInterval(() => {
        if (recorderRef.current) setElapsedSec(recorderRef.current.elapsedSec);
      }, 100);
      setElapsedSec(0);
      setPhase('recording');
    } catch (err) {
      recorder.cancel();
      recorderRef.current = null;
      setPhase('idle');
      setPracticeError(micErrorText(err));
    }
  }, [clearTimer, maxRecordSec, phase, selectedSentence, stopPlayback]);

  const selectSentence = useCallback(
    (index) => {
      if (phase === 'recording' || phase === 'requesting' || phase === 'scoring') return;
      stopPlayback();
      setSelected(index);
      selectedRef.current = index;
      setPracticeError('');
      setElapsedSec(0);
      if (practiceRef.current && typeof practiceRef.current.scrollIntoView === 'function') {
        window.setTimeout(() => {
          practiceRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 0);
      }
    },
    [phase, stopPlayback],
  );

  // ---- Rubric editing ------------------------------------------------------

  const applyPreset = useCallback((presetId) => {
    const preset = SHADOW_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    const next = {
      presetId: preset.id,
      weights: { ...preset.weights },
      passScore: preset.passScore,
    };
    setRubric(next);
    saveRubric(next);
  }, []);

  const updateWeight = useCallback((key, rawValue) => {
    const value = Math.max(0, Math.min(MAX_WEIGHT, Math.round(Number(rawValue) * 2) / 2));
    setRubric((prev) => {
      const weights = { ...prev.weights, [key]: value };
      const sum = Object.values(weights).reduce((acc, item) => acc + item, 0);
      if (sum <= 0) return prev; // never allow every dimension to be zero
      const next = { presetId: 'custom', weights, passScore: prev.passScore };
      saveRubric(next);
      return next;
    });
  }, []);

  const updatePassScore = useCallback((value) => {
    setRubric((prev) => {
      const preset = SHADOW_PRESETS.find(
        (item) =>
          Number(item.passScore) === Number(value) &&
          SHADOW_DIMENSIONS.every(
            (dim) => Number(item.weights[dim.key]) === Number(prev.weights[dim.key]),
          ),
      );
      const next = {
        presetId: preset ? preset.id : 'custom',
        weights: prev.weights,
        passScore: value,
      };
      saveRubric(next);
      return next;
    });
  }, []);

  const handleSummary = useCallback(() => {
    void refreshSummary(resultsRef.current);
  }, [refreshSummary]);

  const handleClearRecord = useCallback(() => {
    if (!video) return;
    clearShadowRecord(video.id);
    resultsRef.current = {};
    setResults({});
    setSummary(null);
    summaryRef.current = null;
    setSummaryError('');
    setPracticeError('');
    setNotice('已清空这条视频的跟读记录。');
  }, [video]);

  const passPercent = Math.round(rubric.passScore * 100);
  const currentRubricName = rubricName(rubric);

  // ---- Render --------------------------------------------------------------

  return (
    <main className="sh-page">
      <header className="sh-head">
        <button type="button" className="sh-back" onClick={onBack} aria-label="返回上一页">
          <ArrowLeftIcon />
          <span>返回</span>
        </button>
        <div className="sh-head-title">
          <h1>影子跟读</h1>
          <p>
            {video
              ? `${video.title}${video.kind === 'link' ? ' · 网页链接' : ' · 本机视频'}`
              : '读取视频…'}
          </p>
        </div>
      </header>

      {stage === 'loading' && video === undefined ? (
        <div className="state-card" role="status">
          <span className="spinner" aria-hidden="true" />
          <strong>正在读取视频信息…</strong>
        </div>
      ) : null}

      {video === null ? (
        <section className="state-card state-error" role="alert">
          <strong>找不到这条视频</strong>
          <span>它可能已从视频库里删除，请返回视频库重新选择。</span>
          <button type="button" className="btn btn-primary" onClick={onBack}>
            返回视频库
          </button>
        </section>
      ) : null}

      {video && stage === 'intro' ? (
        <>
          <section className="sh-card sh-intro">
            <h2>把视频里的每一句拆出来，对着原声跟读</h2>
            <p>
              全程离线：只在本机解码这条视频的声音，按说话停顿自动切成一句一句原声，再逐句跟读。
              原声和你的录音都不上传，只把音高、节奏、停顿、清晰度这些数值送去评分。
            </p>
            <ol className="sh-intro-steps">
              <li><b>1</b> 提取原句：按停顿切出每一句原声</li>
              <li><b>2</b> 逐句跟读：先听原句，再模仿它的语调读</li>
              <li><b>3</b> 看差距：语调、发音清晰、节奏、流利、完整五项打分，并总结经验</li>
            </ol>
            {localVideo ? (
              <button type="button" className="btn btn-primary btn-block" onClick={handleExtract}>
                提取原句，开始跟读
              </button>
            ) : (
              <div className="sh-link-note">
                <p>
                  这条视频是网页链接（B 站 / 抖音 / YouTube），软件读不到网页里的声音。
                  把视频下载或录屏后，用「视频库 → 添加视频 → 从手机选一个视频」导入，就能提取原声逐句对比；
                  也可以现在用下面的「文稿切句」按句跟读。
                </p>
                {onOpenLibrary ? (
                  <button type="button" className="btn btn-secondary btn-block" onClick={onOpenLibrary}>
                    去视频库添加本机视频
                  </button>
                ) : null}
              </div>
            )}
            {error ? <p className="sh-error" role="alert">{error}</p> : null}
          </section>

          <details className="sh-card sh-script-panel" open={Boolean(error) || !localVideo}>
            <summary>或者：粘贴英文文稿，按句跟读</summary>
            <p className="sh-script-note">
              文稿模式按标点切句，逐句录音评分：对比语速、停顿、清晰度，不含原声语调对比。
            </p>
            <textarea
              className="sh-script-input"
              rows={4}
              placeholder="Paste the English script here, one or several sentences."
              value={scriptInput}
              onChange={(event) => setScriptInput(event.target.value)}
            />
            <button type="button" className="btn btn-secondary btn-block" onClick={handleTextStart}>
              用文稿切句
            </button>
          </details>
        </>
      ) : null}

      {video && stage === 'extracting' ? (
        <section className="sh-card sh-progress" role="status">
          <span className="spinner" aria-hidden="true" />
          <strong>正在读取视频声音并切句…</strong>
          <p>解码音频 → 按停顿切句，较长的视频需要几秒，请保持页面打开。</p>
        </section>
      ) : null}

      {video && stage === 'ready' ? (
        <>
          <section className="sh-video-bar">
            <div className="sh-video-meta">
              <strong>{video.title}</strong>
              <span>
                {hasAudio ? `原声模式 · 共 ${sentences.length} 句` : `文稿模式 · 共 ${sentences.length} 句`}
                {practicedCount > 0 ? ` · 已练 ${practicedCount} 句 · 平均 ${averageTotal} 分` : ''}
              </span>
            </div>
            <button
              type="button"
              className="sh-mini-btn is-primary"
              onClick={handleSummary}
              disabled={practicedCount === 0 || summaryLoading}
            >
              {summaryLoading ? '总结中…' : summary ? '更新总结经验' : '生成总结经验'}
            </button>
          </section>

          {notice ? <p className="sh-notice" role="status">{notice}</p> : null}
          {error ? <p className="sh-error" role="alert">{error}</p> : null}

          <details className="sh-card sh-rubric">
            <summary>
              评分机制：{currentRubricName} · 过关线 {passPercent} 分
            </summary>
            <div className="sh-rubric-body">
              <div className="sh-presets" role="group" aria-label="评分方案">
                {SHADOW_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`sh-chip${rubric.presetId === preset.id ? ' is-active' : ''}`}
                    onClick={() => applyPreset(preset.id)}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
              <p className="sh-rubric-desc">
                按你的需要调整每项权重（0—{MAX_WEIGHT}，0 表示该项不计分），权重越高越影响总分。
              </p>
              <div className="sh-weights">
                {SHADOW_DIMENSIONS.map((dim) => (
                  <label className="sh-weight-row" key={dim.key}>
                    <span className="sh-weight-label" title={dim.desc}>{dim.label}</span>
                    <input
                      type="range"
                      min="0"
                      max={MAX_WEIGHT}
                      step="0.5"
                      value={rubric.weights[dim.key]}
                      onChange={(event) => updateWeight(dim.key, event.target.value)}
                      aria-label={`${dim.label}权重`}
                    />
                    <b className="sh-weight-value">{rubric.weights[dim.key]}</b>
                  </label>
                ))}
              </div>
              <div className="sh-pass-row">
                <span>过关线</span>
                {PASS_OPTIONS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`sh-chip sh-chip-sm${Number(rubric.passScore) === value ? ' is-active' : ''}`}
                    onClick={() => updatePassScore(value)}
                  >
                    {Math.round(value * 100)} 分
                  </button>
                ))}
              </div>
              <p className="sh-rubric-note">
                改评分机制只影响之后的评分；已有成绩按当时的方案保留。想按新标准看结果，重录这一句即可。
              </p>
              {hasAudio ? (
                <button
                  type="button"
                  className="sh-mini-btn"
                  onClick={handleExtract}
                  disabled={phase === 'recording' || phase === 'scoring' || phase === 'requesting'}
                >
                  重新提取原句
                </button>
              ) : null}
            </div>
          </details>

          {selectedSentence ? (
            <section className="sh-card sh-practice" ref={practiceRef}>
              <div className="sh-practice-head">
                <span className="sh-practice-no">第 {selectedSentence.index + 1} 句</span>
                <span className="sh-practice-meta">
                  {hasTiming
                    ? `${padClock(selectedSentence.startSec)}–${padClock(selectedSentence.endSec)} · 原声 ${Number(selectedSentence.durationSec).toFixed(1)} 秒`
                    : '文稿模式 · 无原声录音'}
                </span>
              </div>
              {selectedSentence.text ? (
                <p className="sh-practice-text">{selectedSentence.text}</p>
              ) : (
                <p className="sh-practice-text is-original">这句话的原声片段已切好，先听原句再跟读。</p>
              )}

              {hasTiming ? (
                <button
                  type="button"
                  className={`sh-play-btn${playing === selectedSentence.index ? ' is-playing' : ''}`}
                  onClick={() => handlePlay(selectedSentence)}
                  disabled={phase === 'recording' || phase === 'scoring' || phase === 'requesting'}
                >
                  {playing === selectedSentence.index ? '■ 停止播放' : '▶ 听原句'}
                </button>
              ) : null}

              <div className="sh-rec-row">
                <div className="sh-rec-timer" aria-label="录音计时">
                  <strong>{phase === 'recording' ? elapsedSec.toFixed(1) : (selectedResult ? elapsedSec.toFixed(1) : '0.0')}</strong>
                  <span> / 最多 {maxRecordSec} 秒</span>
                </div>
                <button
                  type="button"
                  className={`sh-rec-btn${phase === 'recording' ? ' is-rec' : ''}`}
                  onClick={handleToggleRecord}
                  disabled={phase === 'requesting' || phase === 'scoring'}
                >
                  {phase === 'requesting'
                    ? '准备麦克风…'
                    : phase === 'recording'
                      ? '停止并评分'
                      : phase === 'scoring'
                        ? '正在评分…'
                        : selectedResult
                          ? '再读一遍'
                          : '开始跟读'}
                </button>
              </div>
              <p className="sh-rec-hint">
                {playing === selectedSentence.index
                  ? '正在播放原句：听清语调和重音，再点「开始跟读」模仿它读一遍。'
                  : phase === 'recording'
                    ? '正在录音：模仿原句的语调、重音和停顿读完整句，读完点「停止并评分」。'
                    : `先听原句，再点「开始跟读」读一遍；最多 ${maxRecordSec} 秒会自动停止。`}
              </p>
              {practiceError ? <p className="sh-error" role="alert">{practiceError}</p> : null}
              {selectedResult ? <ScoreResult result={selectedResult} /> : null}
              <div className="sh-practice-nav">
                <button
                  type="button"
                  className="sh-mini-btn"
                  disabled={selectedRefForRender <= 0 || phase === 'recording' || phase === 'scoring'}
                  onClick={() => selectSentence(Math.max(0, selectedRefForRender - 1))}
                >
                  上一句
                </button>
                <button
                  type="button"
                  className="sh-mini-btn"
                  disabled={
                    selectedRefForRender >= sentences.length - 1 ||
                    phase === 'recording' ||
                    phase === 'scoring'
                  }
                  onClick={() => selectSentence(Math.min(sentences.length - 1, selectedRefForRender + 1))}
                >
                  下一句
                </button>
              </div>
            </section>
          ) : null}

          <SummaryCard
            summary={summary}
            loading={summaryLoading}
            error={summaryError}
            onRefresh={handleSummary}
          />

          <section className="sh-card sh-list-card">
            <div className="sh-list-head">
              <h2>逐句列表</h2>
              <span>已练 {practicedCount}/{sentences.length}</span>
            </div>
            <ol className="sh-sentences">
              {sentences.map((sentence) => {
                const res = results[sentence.index];
                const active = sentence.index === selectedRefForRender;
                const locked = phase === 'recording' || phase === 'requesting' || phase === 'scoring';
                return (
                  <li className={`sh-sentence${active ? ' is-active' : ''}`} key={sentence.index}>
                    <button
                      type="button"
                      className="sh-sentence-main"
                      onClick={() => selectSentence(sentence.index)}
                      disabled={locked}
                    >
                      <span className="sh-sentence-no">{sentence.index + 1}</span>
                      <span className="sh-sentence-body">
                        <span className="sh-sentence-text">
                          {sentence.text || `原声第 ${sentence.index + 1} 句`}
                        </span>
                        <span className="sh-sentence-meta">
                          {hasAudio && sentence.startSec !== null && sentence.startSec !== undefined
                            ? `${padClock(sentence.startSec)}–${padClock(sentence.endSec)}`
                            : '文稿'}
                          {res ? ` · ${Math.round(Number(res.total) * 100)} 分` : ' · 未练'}
                        </span>
                      </span>
                      <span
                        className={`sh-sentence-state${res ? (res.passed ? ' is-pass' : ' is-retry') : ''}`}
                      >
                        {res ? (res.passed ? '过线' : '待重练') : '未练'}
                      </span>
                    </button>
                    {hasAudio && sentence.startSec !== null && sentence.startSec !== undefined ? (
                      <button
                        type="button"
                        className="sh-sentence-play"
                        onClick={() => handlePlay(sentence)}
                        disabled={locked}
                        aria-label={`播放第 ${sentence.index + 1} 句原声`}
                      >
                        {playing === sentence.index ? '■' : '▶'}
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </section>

          <footer className="sh-foot">
            <p>
              评分依据：音高走向、重音能量、停顿与节奏、清晰度等声学特征（在本机提取，只上传数值），
              由本机评分引擎按你选的权重和过关线给分；不包含逐词发音识别。
            </p>
            {practicedCount > 0 ? (
              <button type="button" className="sh-text-btn" onClick={handleClearRecord}>
                清空这条视频的跟读记录
              </button>
            ) : null}
          </footer>
        </>
      ) : null}
    </main>
  );
}
