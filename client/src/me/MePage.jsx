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
  reportCount,
  latestOverall,
  cameraEnabled = true,
  onCameraToggle,
  onOpenDemoReport,
  onOpenDemoVisual,
  onOpenDemoTraining,
  onOpenDemoTrainingLow,
  onOpenStorage,
  onOpenLibrary,
  userKey = 'guest',
}) {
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
        <p>本机模式、练习记录与数据说明</p>
      </header>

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
          <strong>本机用户 · 无需登录</strong>
          <span>评分引擎已内置在软件里，不联网也能用</span>
          <span className="me-account-note">
            录音、镜头抓拍与报告全部保存在这台设备上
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
      </section>

      <section className="me-card me-settings">
        <h2>软件设置</h2>
        <label className="me-setting-row">
          <span className="me-setting-ic" aria-hidden="true">
            📷
          </span>
          <span className="me-setting-text">
            <strong>测试时默认开启摄像头</strong>
            <span>
              摄像头和麦克风一样默认参与每次测试：录音时自动拍下最多 6 段约 1 秒的小视频，用来分析眼神、手势和表情（只拍到头时不评手势），画面只在本机处理、不上传。关闭后只录音，报告里不会出现镜头表现。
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
          <span>本机已保存报告</span>
        </div>
        <div className="me-stat">
          <strong>{latestOverall ? levelShort(latestOverall) || latestOverall : '—'}</strong>
          <span>最近建议台阶{latestOverall ? `（${latestOverall}）` : ''}</span>
        </div>
      </section>

      <section className="me-card">
        <h2>隐私与数据说明</h2>
        <ul className="me-list">
          <li>
            诊断评分引擎（Python + FastAPI）已完整内置在软件中，录音只在手机内部交给本机服务分析，不上传到任何服务器；没有网络也能正常评分。
          </li>
          <li>
            录音 WAV、镜头抓拍 JPEG 与报告原文保存在这台设备的 IndexedDB 数据库 speakloop-account-db（应用私有目录
            <code> /data/data/com.speakloop.app/app_webview/IndexedDB/</code>），示范视频保存在 speakloop-library-db。
          </li>
          <li>
            摄像头辅助仅在本机采样并保留几张朗读瞬间，画面与视频从不出手机；本机服务只接收聚合百分比数值。
          </li>
          <li>本软件不需要手机号、验证码或账号密码，会话统一使用匿名编号 sess-0001，不含个人信息。</li>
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

      <p className="me-version">SpeakLoop · 第二十届软创大赛 · 契约版本 v1.4</p>
    </main>
  );
}
