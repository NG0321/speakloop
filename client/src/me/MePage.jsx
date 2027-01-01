import { useEffect, useState } from 'react';
import { ArrowLeftIcon, MicIcon } from '../components/icons.jsx';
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
  onReplayGuide,
  onBack,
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
      <header className="tab-head tab-head-row">
        <div>
          <h1>我的</h1>
          <p>本机模式 · 记录都在手机上</p>
        </div>
        {onBack ? (
          <button type="button" className="tab-back-btn" onClick={onBack} aria-label="返回上一页">
            <ArrowLeftIcon />
            <span>返回</span>
          </button>
        ) : null}
      </header>

      <section className="me-account-card">
        <button
          type="button"
          className="me-avatar me-avatar-btn"
          aria-label="设置头像（从相册截取）"
          onClick={() => setPickerOpen(true)}
        >
          {avatar ? <img src={avatar} alt="头像" /> : <MicIcon />}
        </button>
        <div className="me-profile-text">
          <strong>本机用户</strong>
          <span>不用登录，也不用联网</span>
          <div className="me-avatar-links">
            <button type="button" onClick={() => setPickerOpen(true)}>
              {avatar ? '更换头像' : '从相册选头像'}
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
          <span className="me-setting-text">
            <strong>测试时默认开启摄像头</strong>
            <span>录音时同时录下镜头画面（最多保留 2 分钟，只存本机，可在报告里查看或删除），只看眼神、手势和表情；只拍到头时不评手势。关闭后只录音。</span>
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
          之前拒绝过摄像头权限？关掉再打开这个开关，下次测试会重新询问。
        </p>
      </section>

      <section className="me-stats">
        <div className="me-stat">
          <strong>{reportCount}</strong>
          <span>本机报告</span>
        </div>
        <div className="me-stat">
          <strong>{latestOverall ? levelShort(latestOverall) || latestOverall : '—'}</strong>
          <span>最近一次建议台阶</span>
        </div>
      </section>

      {onReplayGuide ? (
        <section className="me-card">
          <h2>新手指引</h2>
          <p className="me-hint">欢迎页、四步功能介绍和首页导览，可以再看一遍。</p>
          <div className="me-quick-links">
            <button type="button" onClick={onReplayGuide}>
              重新查看新手引导 →
            </button>
          </div>
        </section>
      ) : null}

      <section className="me-card">
        <h2>数据说明</h2>
        <ul className="me-list">
          <li>评分引擎就在手机里，录音只在本机分析，不上传，没有网络也能评分。</li>
          <li>
            录音、抓拍与报告存在本机 speakloop-account-db（
            <code>/data/data/com.speakloop.app/app_webview/IndexedDB/</code>），示范视频存在 speakloop-library-db。
          </li>
          <li>摄像头画面从不离开手机，只把几个百分比数值交给本机引擎。</li>
          <li>不需要手机号或账号，会话编号统一匿名（sess-0001）。</li>
        </ul>
        <div className="me-quick-links">
          {onOpenStorage ? (
            <button type="button" onClick={onOpenStorage}>
              录音和抓拍存在哪？打开「本机数据」→
            </button>
          ) : null}
          {onOpenLibrary ? (
            <button type="button" onClick={onOpenLibrary}>
              打开软件内「视频库」→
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
