/**
 * POST /polish/script client (api.md section 9).
 *
 * The backend rewrites the user's own script sentence by sentence and returns
 * display-ready strings; this client only forwards the request and never
 * generates or edits any rewritten text locally.
 */

import { getApiBase, waitForLocalBackend } from './config.js';

const ERROR_HINTS = Object.freeze({
  INVALID_REQUEST: '稿子太短或太长，暂时无法润色；补到至少一句英文再试。',
  SCHEMA_VALIDATION_ERROR: '请求未通过校验，请重试。',
  PIPELINE_FAILURE: '润色服务暂时不可用，请稍后重试。',
});

export function describePolishError(error) {
  const code = error && error.code ? error.code : 'NETWORK_FAILURE';
  if (code === 'NETWORK_FAILURE') return '本机评分引擎暂未就绪或连接中断，请稍后重试。';
  return ERROR_HINTS[code] || '润色失败，请稍后重试。';
}

export async function postPolishScript({ script, style, measured, signal } = {}) {
  await waitForLocalBackend();
  const body = { script };
  if (style) body.style = style;
  if (measured && typeof measured === 'object') body.measured = measured;

  const response = await fetch(`${getApiBase()}/polish/script`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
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
