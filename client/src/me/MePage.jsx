import { useEffect, useState } from 'react';
import { MicIcon } from '../components/icons.jsx';
import { levelShort } from '../labels.js';
import AvatarPicker from '../account/AvatarPicker.jsx';
import { getAvatar, removeAvatar, setAvatar } from '../account/avatarStore.js';

/**
 * 「我的」页：账号信息、练习概况与隐私说明。
 *
 * The DEV-ONLY debug section is rendered only in local dev builds
 * (import.meta.env.DEV); release APKs never expose it to end users.
 */
export default function MePage({
  user,
  reportCount,
  latestOverall,
  cameraEnabled = true,
  onCameraToggle,
  onOpenLogin,
  onLogout,
  onOpenDemoReport,
  onOpenDemoVisual,
  onOpenDemoTraining,
  onOpenDemoTrainingLow,
  onOpenStorage,
  onOpenLibrary,
  userKey = 'guest',
}) {
  const loggedIn = Boolean(user);
  const [avatar, setAvatarState] = useState(() => getAvatar(userKey));
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    setAvatarState(getAvatar(userKey));
  }, [userKey]);

  const handleAvatarSaved = (dataUrl) => {
    if (setAvatar(userKey, dataUrl)) setAvatarState(dataUrl);
  };

  const handleAvatarRemove = () => {
    removeAvatar(userKey);
    setAvatarState(null);
  };

  return (
    <main className="tab-page me-page">
      <header className="tab-head">
        <h1>我的</h1>
        <p>账号与练习记录、数据说明</p>
      </header>

      {loggedIn ? (
        <section className="me-account-card">
          <button
            type="button"
            className="me-avatar me-avatar-btn"
            aria-label="更换头像（从相册截取）"
            onClick={() => setPickerOpen(true)}
          >
            {avatar ? (
              <img src={avatar} alt="账号头像" />
            ) : (
              (user.nickname || '我').slice(0, 1)
            )}
            <span className="me-avatar-badge" aria-hidden="true">📷</span>
          </button>
          <div className="me-profile-text">
            <strong>{user.nickname || '演讲练习者'}</strong>
            <span>已登录 · {user.phone_masked}</span>
            <span className="me-account-note">
              录音、镜头抓拍与报告已保存在本账号下（仅保存在这台设备）
            </span>
            <div className="me-avatar-links">
              <button type="button" onClick={() => setPickerOpen(true)}>
                {avatar ? '更换头像（相册截取）' : '设置头像（相册截取）'}
              </button>
              {avatar ? (
                <button type="button" onClick={handleAvatarRemove}>移除头像</button>
              ) : null}
            </div>
          </div>
          <button type="button" className="me-account-btn is-ghost" onClick={onLogout}>
            退出
          </button>
        </section>
      ) : (
        <section className="me-account-card">
          <button
            type="button"
            className="me-avatar me-avatar-btn"
            aria-label="设置头像（从相册截取）"
            onClick={() => setPickerOpen(true)}
          >
            {avatar ? <img src={avatar} alt="头像" /> : <MicIcon />}
            <span className="me-avatar-badge" aria-hidden="true">📷</span>
          </button>
          <div className="me-profile-text">
            <strong>未登录 · 游客体验</strong>
            <span>登录后，录音、镜头抓拍和报告会保存在你的账号里</span>
            <span className="me-account-note">
              未登录时报告只保存在内存中，关闭应用后会丢失
            </span>
            <div className="me-avatar-links">
              <button type="button" onClick={() => setPickerOpen(true)}>
                {avatar ? '更换头像（相册截取）' : '设置头像（相册截取）'}
              </button>
              {avatar ? (
                <button type="button" onClick={handleAvatarRemove}>移除头像</button>
              ) : null}
            </div>
          </div>
          <button type="button" className="me-account-btn" onClick={onOpenLogin}>
            登录 / 注册
          </button>
        </section>
      )}

      <section className="me-card me-settings">
        <h2>软件设置</h2>
        <label className="me-setting-row">
          <span className="me-setting-ic" aria-hidden="true">
            📷
          </span>
          <span className="me-setting-text">
            <strong>测试时默认开启摄像头</strong>
            <span>
              摄像头和麦克风一样默认参与每次测试：录音时自动抓拍并分析眼神、手势和表情，画面只在本机处理、不上传。关闭后只录音，报告里不会出现镜头表现。
            </span>
          </span>
          <input
            type="checkbox"
            className="me-switch"
            role="switch"
            aria-label="测试时默认开启摄像头"
            checked={Boolean(cameraEnabled)}
            onChange={(event) => {
              if (onCameraToggle) onCameraToggle(event.target.checked);
            }}
          />
        </label>
        <p className="me-hint">
          如果之前拒绝过系统摄像头权限：关掉再打开这个开关，然后开始一次测试，系统会再次询问；仍不行请到 手机设置 → 应用 → SpeakLoop → 权限 里打开摄像头。
        </p>
      </section>

      <section className="me-stats">
        <div className="me-stat">
          <strong>{reportCount}</strong>
          <span>{loggedIn ? '账号下已保存报告' : '本次会话报告'}</span>
        </div>
        <div className="me-stat">
          <strong>{latestOverall ? levelShort(latestOverall) || latestOverall : '—'}</strong>
          <span>最近建议台阶{latestOverall ? `（${latestOverall}）` : ''}</span>
        </div>
      </section>

      <section className="me-card">
        <h2>隐私与数据说明</h2>
        <ul className="me-list">
          <li>录音只随本次诊断请求上传，用于生成报告；服务器不保存录音文件。</li>
          <li>
            登录后，录音、镜头抓拍和报告原文保存在这台设备的账号下（IndexedDB 数据库 speakloop-account-db，应用私有目录
            <code> /data/data/com.speakloop.app/app_webview/IndexedDB/</code>），不同账号互不混用；退出登录后其余账号的数据仍留在本机，重新登录即可看到。
          </li>
          <li>
            摄像头辅助仅在本机采样并保留几张朗读瞬间；发给后端的只有百分比数值，不上传视频或人脸画面。
          </li>
          <li>手机号只用于登录识别账号，后端仅保存脱敏号码与不可逆的账号编号。</li>
          <li>未登录的游客会话使用匿名占位编号 sess-0001，不含个人信息。</li>
        </ul>
        <div className="me-quick-links">
          {onOpenStorage ? (
            <button type="button" onClick={onOpenStorage}>
              📂 录音与镜头抓拍存在哪？打开「本机数据」查看 →
            </button>
          ) : null}
          {onOpenLibrary ? (
            <button type="button" onClick={onOpenLibrary}>
              🎬 打开软件内「视频库」平台 →
            </button>
          ) : null}
        </div>
      </section>

      {import.meta.env.DEV ? (
        <section className="me-card">
          <details className="me-dev">
            <summary>开发调试入口（DEV-ONLY）</summary>
            <p className="me-hint">
              以下按钮使用写死的开发夹具（mock），仅用于离线预览页面渲染，不代表真实诊断结果，也不会写入训练记录。
            </p>
            <div className="me-dev-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenDemoReport}>
                演示数据预览报告
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenDemoVisual}>
                演示数据预览视觉建议
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenDemoTraining}>
                演示数据预览训练页
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenDemoTrainingLow}>
                演示数据（低焦虑对照）
              </button>
            </div>
          </details>
        </section>
      ) : null}

      {pickerOpen ? (
        <AvatarPicker
          onClose={() => setPickerOpen(false)}
          onSaved={handleAvatarSaved}
        />
      ) : null}

      <p className="me-version">SpeakLoop · 第二十届软创大赛 · 契约版本 v1.3</p>
    </main>
  );
}
