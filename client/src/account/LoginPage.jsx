import { useEffect, useState } from 'react';
import { ArrowLeftIcon, MicIcon } from '../components/icons.jsx';
import {
  describeAuthError,
  loginWithCode,
  sendLoginCode,
} from '../api/auth.js';
import {
  clearApiBaseOverride,
  getApiBase,
  getDefaultApiBase,
  saveApiBaseOverride,
} from '../api/config.js';

/**
 * 手机号验证码登录 / 注册页。
 *
 * Demo mode: the backend returns the 6-digit code directly (no real SMS), so
 * the page shows it and pre-fills the input. On success App stores the signed
 * token on the device and loads that account's saved reports and media.
 */

const PHONE_RE = /^1[3-9]\d{9}$/;
const CODE_RE = /^\d{4,8}$/;

function cleanPhone(value) {
  return String(value || '').replace(/[\s-]/g, '').replace(/^\+86/, '');
}

export default function LoginPage({ onBack, onLoggedIn }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [nickname, setNickname] = useState('');
  const [sent, setSent] = useState(false);
  const [demoCode, setDemoCode] = useState('');
  const [phoneMasked, setPhoneMasked] = useState('');
  const [localOnly, setLocalOnly] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [serverOpen, setServerOpen] = useState(false);
  const [serverInput, setServerInput] = useState(() => getApiBase());
  const [serverMsg, setServerMsg] = useState('');

  useEffect(() => {
    if (!countdown) return undefined;
    const timer = window.setTimeout(() => {
      setCountdown((value) => (value > 0 ? value - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  const handleSendCode = async () => {
    const clean = cleanPhone(phone);
    if (!PHONE_RE.test(clean)) {
      setError('请输入正确的 11 位手机号。');
      return;
    }
    setBusy('code');
    setError('');
    try {
      const response = await sendLoginCode(clean);
      setPhoneMasked(response.phone_masked || '');
      setDemoCode(response.demo_code || '');
      setLocalOnly(Boolean(response.local_only));
      if (response.demo_code) setCode(response.demo_code);
      setSent(true);
      setCountdown(60);
    } catch (err) {
      setError(describeAuthError(err, 'code'));
    } finally {
      setBusy('');
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const clean = cleanPhone(phone);
    if (!PHONE_RE.test(clean)) {
      setError('请输入正确的 11 位手机号。');
      return;
    }
    if (!sent) {
      setError('请先点「获取验证码」。');
      return;
    }
    if (!CODE_RE.test(code.trim())) {
      setError('请输入短信里的验证码。');
      return;
    }
    setBusy('login');
    setError('');
    try {
      const response = await loginWithCode({
        phone: clean,
        code: code.trim(),
        nickname: nickname.trim(),
      });
      await onLoggedIn(response.token, response.user);
    } catch (err) {
      setError(describeAuthError(err, 'login'));
    } finally {
      setBusy('');
    }
  };

  const handleSaveServer = () => {
    try {
      const saved = saveApiBaseOverride(serverInput);
      setServerInput(saved);
      setServerMsg(`已保存服务器地址：${saved}。请重新获取验证码。`);
      setError('');
      setSent(false);
      setDemoCode('');
      setLocalOnly(false);
      setCode('');
      setCountdown(0);
    } catch (err) {
      setServerMsg(err && err.message ? err.message : '地址格式不正确。');
    }
  };

  const handleResetServer = () => {
    const base = clearApiBaseOverride();
    setServerInput(base);
    setServerMsg(`已恢复默认服务器地址：${base}`);
    setError('');
    setSent(false);
    setDemoCode('');
    setLocalOnly(false);
    setCode('');
    setCountdown(0);
  };

  return (
    <main className="login-page">
      <header className="login-top">
        <button type="button" className="login-back" onClick={onBack} aria-label="返回上一页">
          <ArrowLeftIcon />
          <span>返回</span>
        </button>
      </header>

      <div className="login-brand">
        <span className="login-logo" aria-hidden="true">
          <MicIcon />
        </span>
        <h1>手机号登录</h1>
        <p>登录后，你的录音、镜头抓拍和诊断报告会保存在本人账号里。</p>
      </div>

      <form className="login-card" onSubmit={handleSubmit}>
        <label className="login-field">
          <span>手机号</span>
          <input
            type="tel"
            inputMode="numeric"
            autoComplete="tel"
            maxLength={13}
            placeholder="请输入 11 位手机号"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
        </label>

        <label className="login-field">
          <span>验证码</span>
          <div className="login-code-row">
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              placeholder="6 位数字验证码"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <button
              type="button"
              className="btn btn-secondary login-code-btn"
              onClick={handleSendCode}
              disabled={busy === 'code' || countdown > 0}
            >
              {busy === 'code'
                ? '发送中…'
                : countdown > 0
                  ? `${countdown} 秒后重发`
                  : sent
                    ? '重新获取'
                    : '获取验证码'}
            </button>
          </div>
        </label>

        {sent ? (
          demoCode ? (
            localOnly ? (
              <p className="login-demo-hint" role="status">
                当前服务器还没有登录接口或暂时连不上，已改用<strong>本机演示验证码</strong>：
                <strong>{demoCode}</strong>，已自动填入，直接点登录即可（账号数据只保存在这台手机里）。
              </p>
            ) : (
              <p className="login-demo-hint" role="status">
                演示环境没有接入真实短信：验证码是 <strong>{demoCode}</strong>
                {phoneMasked ? `（已发送到 ${phoneMasked}）` : ''}，已自动填入，直接点登录即可。
              </p>
            )
          ) : (
            <p className="login-demo-hint" role="status">
              验证码已发送，请查收短信。
            </p>
          )
        ) : null}

        <label className="login-field">
          <span>怎么称呼你（可选）</span>
          <input
            type="text"
            maxLength={20}
            placeholder="例如：小明"
            value={nickname}
            onChange={(event) => setNickname(event.target.value)}
          />
        </label>

        {error ? (
          <p className="login-error" role="alert">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          className="btn btn-primary btn-block btn-hero"
          disabled={busy === 'login'}
        >
          {busy === 'login' ? '正在登录…' : '登录 / 注册'}
        </button>
        <button type="button" className="btn btn-ghost btn-block" onClick={onBack}>
          暂不登录，以游客身份体验
        </button>
      </form>

      <p className="login-privacy">
        隐私说明：手机号仅用于识别账号；后端只保存脱敏号码（{'{前3位}****{后4位}'}）与不可逆的账号编号，
        不保存完整手机号。演示环境不会真实发送短信，也不会产生短信费用。
      </p>

      <section className="login-server">
        <button
          type="button"
          className="login-server-toggle"
          onClick={() => setServerOpen((value) => !value)}
        >
          {serverOpen ? '收起' : '连接异常？'}服务器地址（默认：{getDefaultApiBase()}）
        </button>
        {serverOpen ? (
          <div className="login-server-body">
            <p className="login-server-hint">
              如果后端重新部署后地址变了，在这里填入新地址即可，不用重新安装 App。
            </p>
            <input
              type="url"
              inputMode="url"
              placeholder="https://xxxx.back4.app"
              value={serverInput}
              onChange={(event) => setServerInput(event.target.value)}
            />
            <div className="login-server-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleSaveServer}>
                保存地址
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleResetServer}>
                恢复默认
              </button>
            </div>
            {serverMsg ? (
              <p className="login-server-msg" role="status">
                {serverMsg}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>
    </main>
  );
}
