import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { skillVideoKeyword } from '../labels.js';
import { parseVideoLink } from '../library/videoLinks.js';
import {
  hasNativeVideoPicker,
  nativeVideoSrc,
  pickNativeVideo,
  removeNativeVideo,
} from '../library/localVideo.js';
import {
  MAX_LOCAL_VIDEO_BYTES,
  addVideo,
  isValidVideoUrl,
  listVideos,
  removeVideo,
} from '../storage/videoStore.js';

/**
 * Per-skill example-video library, stored on this device (IndexedDB).
 *
 * Users can save a web link (opened in the system browser) or pick a local
 * video file. In the Android app the native picker copies the chosen video to
 * app storage (no size cap) and only its path is recorded; in the browser
 * preview a small Blob fallback is used. Two "search online" shortcuts open a
 * video search for this skill's keyword. Nothing is uploaded.
 */

const KIND_LABEL = Object.freeze({
  file: '本机视频',
  link: '网页链接',
});

function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return '';
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

const MAX_VIDEO_MB = Math.round(MAX_LOCAL_VIDEO_BYTES / (1024 * 1024));

export default function SkillVideoLibrary({ skill, skillLabel, onOpenLibrary }) {
  const [open, setOpen] = useState(false);
  const [videos, setVideos] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [local, setLocal] = useState(null);
  const [playing, setPlaying] = useState(null);
  const [embed, setEmbed] = useState(null);
  const playingRef = useRef(null);
  const fileInputRef = useRef(null);
  const localRef = useRef(null);
  localRef.current = local;
  const nativePick = hasNativeVideoPicker();
  const linkPreview = useMemo(
    () => (url && !local ? parseVideoLink(url) : null),
    [url, local],
  );

  const revokePlaying = useCallback(() => {
    const current = playingRef.current;
    if (current && current.ownUrl && current.url) {
      try {
        URL.revokeObjectURL(current.url);
      } catch (_) {
        /* already revoked */
      }
    }
    playingRef.current = null;
    setPlaying(null);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listVideos(skill);
      setVideos(rows);
    } finally {
      setLoading(false);
    }
  }, [skill]);

  useEffect(() => {
    setOpen(false);
    setVideos([]);
    setError('');
    setPlaying(null);
  }, [skill]);

  useEffect(() => () => revokePlaying(), [revokePlaying]);
  useEffect(
    () => () => {
      const pending = localRef.current;
      if (pending && pending.source === 'native' && pending.path) {
        removeNativeVideo(pending.path);
      }
    },
    [],
  );

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void load();
  };

  const releaseLocal = (target) => {
    if (target && target.source === 'native' && target.path) {
      removeNativeVideo(target.path);
    }
  };

  const resetForm = (releasePick = true) => {
    if (releasePick) releaseLocal(localRef.current);
    localRef.current = null;
    setTitle('');
    setUrl('');
    setLocal(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePickNative = async () => {
    if (picking || busy) return;
    setError('');
    setPicking(true);
    try {
      const result = await pickNativeVideo();
      if (result && result.ok && result.path) {
        releaseLocal(localRef.current);
        localRef.current = {
          source: 'native',
          path: result.path,
          name: result.name || '本地视频',
          size: Number(result.size) || 0,
          mime: result.mime || 'video/mp4',
        };
        setUrl('');
        setLocal(localRef.current);
      } else if (result && result.cancelled) {
        // Backed out of the system picker: keep the form as it was.
      } else {
        setError(
          result && result.error === 'storage'
            ? '手机存储空间不足，没能导入这个视频。'
            : '没能读取这个视频，请换一个再试。',
        );
      }
    } finally {
      setPicking(false);
    }
  };

  const handleFileChange = (event) => {
    const chosen = event.target.files && event.target.files[0];
    if (!chosen) return;
    if (chosen.size > MAX_LOCAL_VIDEO_BYTES) {
      if (fileInputRef.current) fileInputRef.current.value = '';
      setError(`这个视频有 ${formatSize(chosen.size)}，超过网页预览的 ${MAX_VIDEO_MB}MB 上限。`);
      return;
    }
    setError('');
    releaseLocal(localRef.current);
    setUrl('');
    setLocal({
      source: 'blob',
      file: chosen,
      name: chosen.name || '本地视频',
      size: chosen.size || 0,
      mime: chosen.type || 'video/mp4',
    });
  };

  const handleUrlChange = (value) => {
    if (value) {
      releaseLocal(localRef.current);
      localRef.current = null;
      if (fileInputRef.current) fileInputRef.current.value = '';
      setLocal(null);
    }
    setUrl(value);
    if (value) setError('');
  };

  const handleSave = async () => {
    setError('');
    if (!local && !isValidVideoUrl(url)) {
      setError('粘贴 B 站 / 抖音 / YouTube 的链接或分享文案，或者从手机里选一个视频。');
      return;
    }
    if (local && local.source === 'blob' && local.file.size > MAX_LOCAL_VIDEO_BYTES) {
      setError(`本机视频不能超过 ${MAX_VIDEO_MB}MB（当前 ${formatSize(local.file.size)}）。`);
      return;
    }
    setBusy(true);
    try {
      await addVideo({ skill, title, local, url });
      localRef.current = null;
      resetForm(false);
      setFormOpen(false);
      await load();
    } catch (err) {
      const code = err && err.message ? err.message : '';
      if (code === 'FILE_TOO_LARGE') setError(`本机视频不能超过 ${MAX_VIDEO_MB}MB。`);
      else if (code === 'STORE_FAILED') setError('保存失败：本机存储不可用或空间不足。');
      else setError('保存失败，请检查内容后重试。');
    } finally {
      setBusy(false);
    }
  };

  const handlePlay = (video) => {
    if (playingRef.current && playingRef.current.id === video.id) {
      revokePlaying();
      return;
    }
    revokePlaying();
    let src = '';
    let ownUrl = false;
    try {
      if (video.blob) {
        src = URL.createObjectURL(video.blob);
        ownUrl = true;
      } else if (video.path) {
        src = nativeVideoSrc(video.path);
      }
    } catch (_) {
      src = '';
    }
    if (!src) {
      setError('这个本地视频无法播放，可能文件已删除或损坏。');
      return;
    }
    const next = { id: video.id, url: src, ownUrl };
    playingRef.current = next;
    setPlaying(next);
  };

  const handleRemove = async (id) => {
    if (playingRef.current && playingRef.current.id === id) revokePlaying();
    if (embed && embed.id === id) setEmbed(null);
    await removeVideo(id);
    await load();
  };

  const keyword = skillVideoKeyword(skill);
  const bilibiliUrl = `https://search.bilibili.com/all?keyword=${encodeURIComponent(keyword)}`;
  const bingUrl = `https://cn.bing.com/videos/search?q=${encodeURIComponent(keyword)}`;

  return (
    <div className="tp-video">
      <button
        type="button"
        className={`tp-video-toggle${open ? ' is-open' : ''}`}
        aria-expanded={open}
        onClick={handleToggle}
      >
        <span>示范视频{skillLabel ? ` · ${skillLabel}` : ''}</span>
        <span className="tp-video-count">{videos.length > 0 ? `${videos.length} 个` : '待添加'}</span>
      </button>

      {open ? (
        <div className="tp-video-panel">
          <p className="tp-video-hint">
            对照示范看这个技能怎么练。视频只存在这台手机上：可以粘贴链接，也可以选一段本机视频。
          </p>

          <div className="tp-video-links">
            <a href={bilibiliUrl} target="_blank" rel="noopener noreferrer">
              到 B 站找示范
            </a>
            <a href={bingUrl} target="_blank" rel="noopener noreferrer">
              到必应找示范
            </a>
          </div>

          {onOpenLibrary ? (
            <button
              type="button"
              className="tp-video-platform-link"
              onClick={() => onOpenLibrary(skill)}
            >
              打开「视频库」添加或管理 →
            </button>
          ) : null}

          {loading ? (
            <p className="tp-video-meta">正在读取本机视频库…</p>
          ) : videos.length === 0 ? (
            <p className="tp-video-empty">
              这个技能还没有示范视频。点下面的「添加视频」，把找到的好示范存进来。
            </p>
          ) : (
            <ul className="tp-video-list">
              {videos.map((video) => {
                const link = video.kind === 'link' ? parseVideoLink(video.url) : null;
                const kindText = link
                  ? `${link.platformLabel}${link.videoId ? ` · ${link.videoId}` : ''}`
                  : KIND_LABEL[video.kind] || '视频';
                return (
                <li className="tp-video-item" key={video.id}>
                  <div className="tp-video-item-head">
                    <strong>{video.title}</strong>
                    <span className={`tp-video-kind tp-video-kind-${video.kind}`}>
                      {kindText}
                    </span>
                  </div>
                  {video.note ? <p className="tp-video-note">{video.note}</p> : null}
                  {video.kind === 'file' && video.size ? (
                    <p className="tp-video-meta">{formatSize(video.size)} · 已保存在本机</p>
                  ) : null}
                  <div className="tp-video-actions">
                    {video.kind === 'link' ? (
                      <>
                        {link && link.canEmbed ? (
                          <button
                            type="button"
                            className="tp-video-open"
                            onClick={() =>
                              setEmbed((current) =>
                                current && current.id === video.id
                                  ? null
                                  : { id: video.id, url: link.embedUrl },
                              )
                            }
                          >
                            {embed && embed.id === video.id ? '■ 收起播放' : '▶ 播放学习'}
                          </button>
                        ) : null}
                        <a
                          className={link && link.canEmbed ? 'tp-video-open' : 'tp-video-open tp-video-open-link'}
                          href={video.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {link && link.canEmbed ? '↗ 浏览器打开' : '▶ 播放学习（浏览器打开）'}
                        </a>
                      </>
                    ) : (
                      <button type="button" className="tp-video-open" onClick={() => handlePlay(video)}>
                        {playing && playing.id === video.id ? '■ 暂停播放' : '▶ 播放学习'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="tp-video-del"
                      onClick={() => handleRemove(video.id)}
                    >
                      删除
                    </button>
                  </div>
                  {video.kind === 'link' && link && link.canEmbed && embed && embed.id === video.id ? (
                    <div className="lib-embed tp-video-embed">
                      <iframe
                        src={embed.url}
                        title={video.title}
                        loading="lazy"
                        allowFullScreen
                        allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                  ) : null}
                  {playing && playing.id === video.id ? (
                    <video
                      className="tp-video-player"
                      src={playing.url}
                      controls
                      autoPlay
                      playsInline
                    />
                  ) : null}
                </li>
                );
              })}
            </ul>
          )}

          {formOpen ? (
            <div className="tp-video-form">
              <label>
                标题（可不填）
                <input
                  type="text"
                  maxLength={60}
                  placeholder="例如：眼神交流示范 30 秒"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              <label>
                粘贴视频链接或分享文案
                <input
                  type="text"
                  inputMode="url"
                  placeholder="例如：【标题】 https://b23.tv/xxxx"
                  value={url}
                  onChange={(event) => handleUrlChange(event.target.value)}
                />
              </label>
              {url && !local ? (
                <p className={`lib-link-preview${linkPreview ? '' : ' is-bad'} tp-video-preview`} role="status">
                  {linkPreview
                    ? `已识别：${linkPreview.platformLabel}${linkPreview.videoId ? ` · ${linkPreview.videoId}` : ''}${linkPreview.canEmbed ? ' · 可在软件内播放' : ' · 用浏览器打开'}`
                    : '没找到网址：把含 http:// 或 https:// 的分享文案完整贴进来。'}
                </p>
              ) : null}
              {nativePick ? (
                <div className="tp-video-pick">
                  <span className="tp-video-pick-label">或从手机选视频</span>
                  <button
                    type="button"
                    className="tp-video-pick-btn"
                    disabled={picking || busy}
                    onClick={handlePickNative}
                  >
                    {picking ? '正在导入视频…' : local ? '重新选一个视频' : '从手机选视频'}
                  </button>
                  {local ? (
                    <p className="tp-video-meta tp-video-pick-file">
                      <span>
                        已选：{local.name}
                        {local.size ? `（${formatSize(local.size)}）` : ''}
                      </span>
                      <button
                        type="button"
                        className="tp-video-pick-clear"
                        disabled={picking || busy}
                        onClick={() => {
                          releaseLocal(localRef.current);
                          localRef.current = null;
                          setLocal(null);
                          setError('');
                        }}
                      >
                        移除
                      </button>
                    </p>
                  ) : null}
                </div>
              ) : (
                <label>
                  或从手机选视频（网页预览上限 {MAX_VIDEO_MB}MB）
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="video/*"
                    onChange={handleFileChange}
                  />
                </label>
              )}
              <div className="tp-video-form-actions">
                <button
                  type="button"
                  className="tp-video-save"
                  disabled={busy || picking}
                  onClick={handleSave}
                >
                  {busy ? '正在保存…' : '保存'}
                </button>
                <button
                  type="button"
                  className="tp-video-cancel"
                  disabled={busy || picking}
                  onClick={() => {
                    setFormOpen(false);
                    resetForm(true);
                    setError('');
                  }}
                >
                  取消
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="tp-video-add-toggle" onClick={() => setFormOpen(true)}>
              ＋ 添加视频到训练库
            </button>
          )}

          {error ? (
            <p className="tp-video-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
