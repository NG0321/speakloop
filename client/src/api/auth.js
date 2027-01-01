/**
 * Phone-code login HTTP client (api.md section 7).
 *
 * Demo mode: the backend returns the 6-digit code in the send-code response
 * (no real SMS is sent), so the login page can show it to the user. The signed
 * token is stored on the device and sent as a Bearer header when needed.
 */

import { getApiBase } from './config.js';

async function readJson(response) {
  return response.json().catch(() => null);
}

function toError(payload, status) {
  const code = (payload && payload.code) || 'PIPELINE_FAILURE';
  const error = new Error((payload && payload.message) || code);
  error.code = code;
  error.status = status;
  return error;
}

async function postJson(path, body) {
  let response;
  try {
    response = await fetch(`${getApiBase()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (_) {
    const error = new Error('NETWORK_FAILURE');
    error.code = 'NETWORK_FAILURE';
    throw error;
  }
  const payload = await readJson(response);
  if (!response.ok) throw toError(payload, response.status);
  return payload;
}

/** api.md 7.1: request one verification code for a mainland mobile number. */
export async function sendLoginCode(phone) {
  return postJson('/auth/send-code', { phone });
}

/** api.md 7.2: verify the code and receive { token, user }. */
export async function loginWithCode({ phone, code, nickname }) {
  const body = { phone, code };
  if (nickname && nickname.trim()) body.nickname = nickname.trim();
  return postJson('/auth/login', body);
}

/** api.md 7.3: validate the saved token and read the current profile. */
export async function fetchMe(token) {
  let response;
  try {
    response = await fetch(`${getApiBase()}/auth/me`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch (_) {
    const error = new Error('NETWORK_FAILURE');
    error.code = 'NETWORK_FAILURE';
    throw error;
  }
  const payload = await readJson(response);
  if (!response.ok) throw toError(payload, response.status);
  return payload;
}

export function describeAuthError(error) {
  const code = error && error.code ? error.code : 'NETWORK_FAILURE';
  if (code === 'NETWORK_FAILURE') {
    return '连不上服务器：请检查网络；如果后端刚重新部署过，请在下方「服务器地址」里换成新地址。';
  }
  const status = error && error.status;
  if (status === 400) return '手机号或验证码不正确，请检查后重试。';
  if (status === 401) return '登录已失效，请重新登录。';
  if (code === 'SCHEMA_VALIDATION_ERROR') return '输入格式不正确，请检查手机号和验证码。';
  return '登录失败，请稍后重试。';
}
