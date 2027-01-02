/**
 * POST /diagnose client.
 *
 * Request fields are copied verbatim from api.md section 2 and
 * docs/client_field_map.md section 3.1. The client never sends transcript or
 * session_meta: the server generates those (api.md section 2).
 */

// Contract 4.5: exactly five fields, no reaction_style (v1.1 extension).
export const DEFAULT_SCENARIO_PARAMS = Object.freeze({
  time_pressure: 0.0,
  audience_size: 0,
  noise_level: 'quiet',
  interruption: false,
  qa_pressure: false,
});

// Contract 4.7: the response root has exactly these five fields.
const RESULT_ROOT_FIELDS = Object.freeze([
  'session_meta',
  'transcript',
  'items',
  'skill_states',
  'overall_scaffold_level',
]);

// Contract section 9: placeholder upload name, never a real user audio file.
const UPLOAD_FILENAME = 'audio-ref.wav';

// api.md unified error codes -> client_field_map.md section 3.3 UI handling.
const ERROR_HINTS = Object.freeze({
  INVALID_REQUEST: '请求字段不合法，请检查表单后重试。',
  EMPTY_REFERENCE_TEXT: '参考稿为空，请补一句英文再上传。',
  BAD_SCENARIO_PARAMS: '场景参数不合法，请展开「场景设置」检查取值。',
  AUDIO_TOO_LONG: '录音超过 120 秒，请录短一点；本地录音已保留。',
  UNSUPPORTED_AUDIO_TYPE: '后端不接受该音频格式，可重录后重试；本地录音已保留。',
  SCHEMA_VALIDATION_ERROR: '请求未通过校验，请点「重试」。',
  PIPELINE_FAILURE: '本机评分服务暂时不可用，请稍后点「重试」；本地录音已保留。',
  DRILL_NOT_FOUND: '资源不存在，请点「重试」。',
});

export function describeError(error) {
  const code = error && error.code ? error.code : 'NETWORK_FAILURE';
  if (code === 'NETWORK_FAILURE' || code === 'MIC_UNSUPPORTED') {
    return '本机评分引擎暂未就绪或连接中断，请点「重试」或「重启引擎」；本地录音已保留。';
  }
  return ERROR_HINTS[code] || '上传失败，请点「重试」；本地录音已保留。';
}

// Backend root resolved at call time (build default or in-app override).
import { getApiBase, waitForLocalBackend } from './config.js';

/** Log the untouched DiagnosisResult; the client never rewrites OIS text. */
export function logDiagnosisResult(payload) {
  console.log('[SpeakLoop] POST /diagnose response JSON:', payload);
  console.log('[SpeakLoop] POST /diagnose response JSON (formatted):\n' + JSON.stringify(payload, null, 2));
  const missing = RESULT_ROOT_FIELDS.filter((key) => !(key in (payload || {})));
  if (missing.length > 0) {
    console.warn('[SpeakLoop] response root is missing contract fields:', missing);
  }
}

export async function postDiagnose({
  blob,
  sessionId,
  referenceText,
  scenarioParams,
  anxietyBefore,
  visualMetrics,
  focusSubSkills,
  signal,
}) {
  const form = new FormData();
  form.append('file', blob, UPLOAD_FILENAME);
  form.append('session_id', sessionId);
  form.append('reference_text', referenceText);
  form.append('scenario_params', JSON.stringify(scenarioParams));
  // Only send anxiety_before when a real value exists. Callers that skip it
  // (e.g. auto-practice) must omit the field, otherwise String(undefined)
  // becomes "undefined" and the backend int form field fails validation.
  if (anxietyBefore !== null && anxietyBefore !== undefined) {
    form.append('anxiety_before', String(anxietyBefore));
  }
  // P1 optional multipart field: aggregated numbers only, serialized as a JSON
  // string. No frame, video, photo or face image is ever appended. Callers that
  // did not enable camera analysis omit the field entirely (unchanged behaviour).
  if (visualMetrics !== null && visualMetrics !== undefined) {
    form.append('visual_metrics', JSON.stringify(visualMetrics));
  }
  // Optional picker scope: exact dimension codes (A2, B1-B7, C1-C4). Omitted
  // when nothing is selected so the backend keeps its full-report behaviour.
  if (Array.isArray(focusSubSkills) && focusSubSkills.length > 0) {
    form.append('focus_sub_skills', JSON.stringify(focusSubSkills));
  }

  await waitForLocalBackend();

  // Let the browser set multipart/form-data with its own boundary.
  const response = await fetch(`${getApiBase()}/diagnose`, {
    method: 'POST',
    body: form,
    signal,
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const code = (payload && payload.code) || 'PIPELINE_FAILURE';
    const error = new Error((payload && payload.message) || code);
    error.code = code;
    error.status = response.status;
    error.detail = payload ? payload.detail : null;
    throw error;
  }
  return payload;
}
