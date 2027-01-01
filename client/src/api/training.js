/**
 * Training page HTTP client: the four endpoints of api.md sections 3-6.
 *
 * Field names are copied verbatim from api.md and docs/client_field_map.md
 * section 5. The client never renames, adds, drops or infers contract fields;
 * no OIS text and no skill status is generated here.
 */

// api.md unified error code table -> readable UI hints.
const ERROR_HINTS = Object.freeze({
  INVALID_REQUEST: '请求字段不合法，请检查后重试。',
  BAD_SCENARIO_PARAMS: '场景参数不合法，请检查焦虑自评取值（1—5）。',
  SCHEMA_VALIDATION_ERROR: '请求未通过校验，请重试。',
  DRILL_NOT_FOUND: '该微练习不存在，请刷新列表后重试。',
  PIPELINE_FAILURE: '服务暂时不可用，请稍后重试。',
});

export function describeTrainingError(error) {
  const code = error && error.code ? error.code : 'NETWORK_FAILURE';
  if (code === 'NETWORK_FAILURE') return '网络不可用或连接中断，请稍后重试。';
  return ERROR_HINTS[code] || '请求失败，请稍后重试。';
}

// Backend root resolved at call time (build default or in-app override).
import { getApiBase, waitForLocalBackend } from './config.js';

async function requestJson(path, options) {
  await waitForLocalBackend();
  const response = await fetch(`${getApiBase()}${path}`, options);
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

// api.md section 3: GET /skills. Optional session_id scopes the matrix to the
// logged-in account session; guests omit it (backend defaults to sess-0001).
export function fetchSkills(sessionId, signal) {
  const query = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : '';
  return requestJson(`/skills${query}`, { method: 'GET', signal });
}

// api.md section 4: GET /drills, no request fields.
export function fetchDrills(signal) {
  return requestJson('/drills', { method: 'GET', signal });
}

// api.md section 6: optional query fields session_id and anxiety_before.
// anxiety_before is the value captured on the recording page (D1, section 5.6).
export function fetchTrainingToday({ sessionId, anxietyBefore, signal } = {}) {
  const query = new URLSearchParams();
  if (sessionId) query.set('session_id', sessionId);
  if (anxietyBefore !== null && anxietyBefore !== undefined) {
    query.set('anxiety_before', String(anxietyBefore));
  }
  const suffix = query.toString();
  return requestJson(`/training/today${suffix ? `?${suffix}` : ''}`, {
    method: 'GET',
    signal,
  });
}

// api.md section 5: path drill_id; body session_id (required).
// Manual mode sends passed; auto mode sends auto_judge=true and omits passed so
// the backend derives it from cached audio features. The client never decides
// pass/fail and never invents metric keys.
export function submitDrill({ drillId, sessionId, passed, metrics, autoJudge, benchmarkId, signal }) {
  const body = { session_id: sessionId };
  if (autoJudge) {
    body.auto_judge = true;
    if (benchmarkId) body.benchmark_id = benchmarkId;
  } else {
    body.passed = passed;
  }
  if (metrics !== undefined && metrics !== null) body.metrics = metrics;
  return requestJson(`/drills/${encodeURIComponent(drillId)}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
}
