/**
 * Phone-code login HTTP client (api.md section 7).
 *
 * Demo mode: the backend returns the 6-digit code in the send-code response
 * (no real SMS is sent), so the login page can show it to the user. The signed
 * token is stored on the device and sent as a Bearer header when needed.
 *
 * Local fallback: when the deployed backend is an older build without the
 * /auth endpoints (404) or cannot be reached, the app issues a demo code on
 * the device and creates a device-local account (u-local-xxxxxxxx, token
 * "local.<user_id>"). Reports and media are already stored on-device per
 * account, so this keeps login working offline; the server path is always
 * preferred when available.
 */

import { getApiBase } from './config.js';

const LOCAL_CODE_KEY = 'speakloop.localCode.v1';
const LOCAL_CODE_TTL_MS = 300000;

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

/** True when the backend cannot serve the auth endpoints right now. */
function canFallbackLocal(error) {
  if (!error) return false;
  if (error.code === 'NETWORK_FAILURE') return true;
  const status = error.status;
  return status === 404 || status === 405 || status >= 500;
}

/** 11-digit -> 138****8000; never store or echo the full number on screen. */
export function maskPhone(phone) {
  const value = String(phone || '');
  return value.length === 11 ? `${value.slice(0, 3)}****${value.slice(7)}` : value;
}

/** Irreversible-ish local id derived from the phone number (FNV-1a x2). */
function hashPhone(phone) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < phone.length; i += 1) {
    const c = phone.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`.slice(0, 10);
}

function readLocalCode() {
  try {
    const raw = window.localStorage.getItem(LOCAL_CODE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.phone ? parsed : null;
  } catch (_) {
    return null;
  }
}

function writeLocalCode(record) {
  try {
    window.localStorage.setItem(LOCAL_CODE_KEY, JSON.stringify(record));
  } catch (_) {
    /* storage unavailable: the local code just cannot be verified */
  }
}

function clearLocalCode() {
  try {
    window.localStorage.removeItem(LOCAL_CODE_KEY);
  } catch (_) {
    /* ignore */
  }
}

function authError(code, message, status) {
  const error = new Error(message || code);
  error.code = code;
  if (status) error.status = status;
  return error;
}

/** api.md 7.1: request one verification code for a mainland mobile number. */
export async function sendLoginCode(phone) {
  try {
    const result = await postJson('/auth/send-code', { phone });
    // A fresh server-issued code supersedes any pending local demo code.
    clearLocalCode();
    return result;
  } catch (error) {
    if (!canFallbackLocal(error)) throw error;
    const code = String(Math.floor(100000 + Math.random() * 900000));
    writeLocalCode({ phone, code, expiresAt: Date.now() + LOCAL_CODE_TTL_MS });
    return {
      phone_masked: maskPhone(phone),
      expires_in: LOCAL_CODE_TTL_MS / 1000,
      demo_mode: true,
      demo_code: code,
      local_only: true,
    };
  }
}

/** api.md 7.2: verify the code and receive { token, user }. */
export async function loginWithCode({ phone, code, nickname }) {
  const local = readLocalCode();
  if (local && local.phone === phone) {
    if (local.code !== code) {
      throw authError('INVALID_REQUEST', 'INVALID_CODE', 400);
    }
    if (Date.now() > (local.expiresAt || 0)) {
      clearLocalCode();
      throw authError('INVALID_REQUEST', 'CODE_EXPIRED', 400);
    }
    const userId = `u-local-${hashPhone(phone)}`;
    const profile = {
      user_id: userId,
      phone_masked: maskPhone(phone),
      nickname: (nickname || '').trim() || '演讲练习者',
      created_at: new Date().toISOString(),
      local_only: true,
    };
    clearLocalCode();
    return { token: `local.${userId}`, user: profile };
  }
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

/** Local accounts cannot be re-validated by the server; keep them cached. */
export function isLocalToken(token) {
  return typeof token === 'string' && token.startsWith('local.');
}

export function describeAuthError(error, action = 'login') {
  const code = error && error.code ? error.code : 'NETWORK_FAILURE';
  if (code === 'NETWORK_FAILURE') {
    return '连不上服务器：请检查网络；如果后端刚重新部署过，请在下方「服务器地址」里换成新地址。';
  }
  const status = error && error.status;
  const message = error && error.message ? error.message : '';
  if (status === 404 || status === 405) {
    return '当前服务器还是旧版本（还没有登录接口）：请重新部署后端，或在下方「服务器地址」换成新地址。';
  }
  if (message === 'CODE_EXPIRED') return '验证码已过期，请重新获取。';
  if (message === 'INVALID_CODE') return '验证码不正确，请检查后重试。';
  if (status === 400) {
    return action === 'code' ? '手机号格式不正确，请输入 11 位大陆手机号。' : '验证码不正确或已过期，请重新获取。';
  }
  if (status === 401) return '登录已失效，请重新登录。';
  if (code === 'SCHEMA_VALIDATION_ERROR') return '输入格式不正确，请检查手机号和验证码。';
  return action === 'code' ? '获取验证码失败，请稍后重试。' : '登录失败，请稍后重试。';
}
