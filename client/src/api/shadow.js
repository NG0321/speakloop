/**
 * Shadowing mode API client: POST /shadow/score and POST /shadow/summary.
 *
 * Only numeric acoustic features and the chosen rubric are sent; no raw audio
 * ever leaves the device. Response text (gaps, OIS items, summary) is shown
 * to the user verbatim — the client never rewrites it.
 */

import { getApiBase, waitForLocalBackend } from './config.js';

async function postShadowJson(path, payload) {
  await waitForLocalBackend();
  let response;
  try {
    response = await fetch(`${getApiBase()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (_) {
    const error = new Error('本机评分引擎连接中断，请稍后重试。');
    error.code = 'NETWORK_FAILURE';
    throw error;
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const code = (body && body.code) || 'PIPELINE_FAILURE';
    const error = new Error(body && body.message ? body.message : code);
    error.code = code;
    error.status = response.status;
    error.detail = body ? body.detail : null;
    throw error;
  }
  return body;
}

export function postShadowScore(payload) {
  return postShadowJson('/shadow/score', payload);
}

export function postShadowSummary(payload) {
  return postShadowJson('/shadow/summary', payload);
}

export function describeShadowError(error) {
  const code = error && error.code ? error.code : '';
  if (code === 'NETWORK_FAILURE') return '本机评分引擎连接中断，请稍后点「开始跟读」重试。';
  if (code === 'INVALID_REQUEST' || code === 'SCHEMA_VALIDATION_ERROR') {
    return '这次录音的声学数据不完整，请重新录一遍。';
  }
  return '评分服务暂时不可用，请稍后重试。';
}
