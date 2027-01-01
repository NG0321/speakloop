import { ArrowLeftIcon } from '../components/icons.jsx';
import ConfirmInline from '../components/ConfirmInline.jsx';

/**
 * On-device data explainer and jump hub.
 *
 * Read-only view of what this app has saved on this phone: report entries,
 * local WAV recordings, camera stills (data URLs) and visual metrics.
 * Nothing here is uploaded or inferred; links only navigate inside the app.
 */

function formatDateTime(timestamp) {
  if (!timestamp) return '刚刚';
  try {
    return new Date(timestamp).toLocaleString('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    });
  } catch (_) {
    return '刚刚';
  }
}

export default function LocalDataPage({
  reports = [],
  loggedIn = false,
  onBack,
  onOpenReport,
  onOpenLogin,
  onOpenLibrary,
  onDeleteReport,
}) {
  const list = Array.isArray(reports) ? reports : [];
  const saved = list.filter((item) => item && item.persisted);
  const visible = saved.length > 0 ? saved : list;
  const audioCount = visible.filter((item) => item.audioBlob || item.audioUrl).length;
  const frameCount = visible.reduce(
    (sum, item) => sum + (Array.isArray(item.frames) ? item.frames.length : 0),
    0,
  );
  const videoCount = visible.reduce(
    (sum, item) => sum + (Array.isArray(item.videos) ? item.videos.length : 0),
    0,
  );

  return (
    <main className="ld-page">
      <header className="ld-topbar">
        <button type="button" className="ld-back" onClick={onBack}>
          <ArrowLeftIcon />
          <span>返回</span>
        </button>
        <div>
          <h1>本机数据</h1>
          <p>录音、抓拍和报告存在哪</p>
        </div>
      </header>

      <section className="ld-card ld-where">
        <h2>都在这台手机里，不上传</h2>
        <p>
          每次测试的<strong>录音（WAV）</strong>、<strong>镜头抓拍</strong>、<strong>镜头录像</strong>、<strong>镜头数值</strong>和
          <strong>诊断报告原文</strong>，都保存在 App 的本地数据库（IndexedDB）里：
        </p>
        <ul>
          <li>
            <code>speakloop-account-db</code>：每份报告、录音、镜头抓拍、镜头录像与培养方案。
          </li>
          <li>
            <code>speakloop-library-db</code>：视频库里的条目（链接，以及本机视频的记录）；从手机选的本机视频文件另存在 App 私有目录 <code>Android/data/com.speakloop.app/files/Movies/library/</code>。
          </li>
          <li>
            账号头像：本机浏览器存储 <code>speakloop.avatar.v1.*</code>。
          </li>
        </ul>
        <div className="ld-path">
          <span>手机上的实际目录（应用私有，未 root 无法直接打开）：</span>
          <code>/data/data/com.speakloop.app/app_webview/IndexedDB/</code>
        </div>
        <p className="ld-note">
          评分由内置在软件里的引擎在这台手机上完成，录音和画面都不上传，也不用去系统文件夹里翻。
        </p>
        {!loggedIn ? (
          <div className="ld-login-note">
            <span>当前未登录：本次会话的报告只保存在内存里，关闭应用后会丢失；登录后才会写入上面的本机账号数据库。</span>
          </div>
        ) : null}
      </section>

      <section className="ld-card">
        <h2>直接在这里打开</h2>
        <div className="ld-links">
          {onOpenReport ? (
            <button
              type="button"
              onClick={() => {
                if (list[0]) onOpenReport(list[0].id);
              }}
              disabled={list.length === 0}
            >
              打开最近一份诊断报告 →
            </button>
          ) : null}
          {onOpenLibrary ? (
            <button type="button" onClick={onOpenLibrary}>
              打开软件内「视频库」平台 →
            </button>
          ) : null}
        </div>
      </section>

      <section className="ld-card">
        <h2>本机已保存</h2>
        <p className="ld-summary">
          当前可查看 {visible.length} 份报告 · {audioCount} 段本机录音
          {videoCount > 0 ? ` · ${videoCount} 段镜头录像` : ''} · {frameCount} 段镜头抓拍
        </p>
        {visible.length === 0 ? (
          <p className="ld-empty">还没有保存的报告和录音。完成一次演讲测试后，内容会自动出现在这里。</p>
        ) : (
          <ul className="ld-items">
            {visible.map((item) => {
              const frames = Array.isArray(item.frames) ? item.frames : [];
              const videos = Array.isArray(item.videos) ? item.videos : [];
              return (
                <li className="ld-item" key={item.id}>
                  <div className="ld-item-head">
                    <strong>{formatDateTime(item.createdAt)}</strong>
                    <span className="ld-item-tag">{item.persisted ? '已存本机账号' : '仅本次会话'}</span>
                  </div>
                  {item.audioUrl ? (
                    <audio className="ld-audio" controls src={item.audioUrl} preload="none" />
                  ) : (
                    <p className="ld-meta">本机录音：{item.audioBlob ? '已保存' : '无（演示或未保存）'}</p>
                  )}
                  {frames.length > 0 ? (
                    <>
                      <p className="ld-meta">镜头小视频 {frames.length} 段（仅保存在本机，下方是每段的代表帧）：</p>
                      <div className="ld-frames">
                        {frames.map((frame, index) => (
                          <img
                            key={`${item.id}-f-${index}`}
                            src={typeof frame === 'string' ? frame : frame.dataUrl}
                            alt={`朗读瞬间抓拍 ${index + 1}`}
                          />
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="ld-meta">本次没有镜头抓拍。</p>
                  )}
                  {videos.length > 0 ? (
                    <p className="ld-meta">
                      镜头录像 {videos.length} 段（仅在本机；可在报告里查看或删除，删除可释放空间）
                    </p>
                  ) : null}
                  <div className="ld-item-actions">
                    {onOpenReport ? (
                      <button
                        type="button"
                        className="ld-item-open"
                        onClick={() => onOpenReport(item.id)}
                      >
                        打开这份报告 →
                      </button>
                    ) : null}
                    {onDeleteReport ? (
                      <ConfirmInline
                        label="删除这份报告"
                        confirmText="删除后报告、录音和录像会一起从本机移除，无法恢复。"
                        onConfirm={() => onDeleteReport(item.id)}
                      />
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
