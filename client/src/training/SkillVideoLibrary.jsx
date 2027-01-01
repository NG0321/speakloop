import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { skillVideoKeyword } from '../labels.js';
import { parseVideoLink } from '../library/videoLinks.js';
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
 * video file (kept as a Blob on the device). Two "search online" shortcuts
 * open a video search for this skill's keyword. Nothing is uploaded.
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
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [file, setFile] = useState(null);
  const [playing, setPlaying] = useState(null);
  const [embed, setEmbed] = useState(null);
  const playingRef = useRef(null);
  const fileInputRef = useRef(null);
  const urlInputRef = useRef(null);
  const linkPreview = useMemo(
    () => (url && !file ? parseVideoLink(url) : null),
    [url, file],
  );

  const revokePlaying = useCallback(() => {
    const current = playingRef.current;
    if (current && current.url) {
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

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void load();
  };

  const resetForm = () => {
    setTitle('');
    setUrl('');
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSave = async () => {
    setError('');
    if (!file && !isValidVideoUrl(url)) {
      setError('粘贴 B 站 / 抖音 / YouTube 的链接或分享文案，或者从手机里选一个视频。');
      return;
    }
    if (file && file.size > MAX_LOCAL_VIDEO_BYTES) {
      setError(`本机视频不能超过 ${MAX_VIDEO_MB}MB（当前 ${formatSize(file.size)}）：更大的视频建议改用链接添加。`);
      return;
    }
    setBusy(true);
    try {
      await addVideo({ skill, title, file, url });
      resetForm();
      setFormOpen(false);
      await load();
    } catch (err) {
      const code = err && err.message ? err.message : '';
      if (code === 'FILE_TOO_LARGE') setError(`本机视频不能超过 ${MAX_VIDEO_MB}MB：更大的视频建议改用链接添加。`);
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
    if (!video.blob) return;
    try {
      const objectUrl = URL.createObjectURL(video.blob);
      const next = { id: video.id, url: objectUrl };
      playingRef.current = next;
      setPlaying(next);
    } catch (_) {
      setError('这个本地视频无法播放，可能文件已损坏。');
    }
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
                  ref={urlInputRef}
                  type="text"
                  inputMode="url"
                  placeholder="例如：【标题】 https://b23.tv/xxxx"
                  value={url}
                  onChange={(event) => {
                    setUrl(event.target.value);
                    if (event.target.value) {
                      setFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                      setError('');
                    }
                  }}
                />
              </label>
              {url && !file ? (
                <p className={`lib-link-preview${linkPreview ? '' : ' is-bad'} tp-video-preview`} role="status">
                  {linkPreview
                    ? `已识别：${linkPreview.platformLabel}${linkPreview.videoId ? ` · ${linkPreview.videoId}` : ''}${linkPreview.canEmbed ? ' · 可在软件内播放' : ' · 用浏览器打开'}`
                    : '没找到网址：把含 http:// 或 https:// 的分享文案完整贴进来。'}
                </p>
              ) : null}
              <label>
                或从手机选视频（不超过 {MAX_VIDEO_MB}MB）
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/*"
                  onChange={(event) => {
                    const chosen = event.target.files && event.target.files[0];
                    if (!chosen) {
                      setFile(null);
                      return;
                    }
                    if (chosen.size > MAX_LOCAL_VIDEO_BYTES) {
                      if (fileInputRef.current) fileInputRef.current.value = '';
                      setFile(null);
                      setError(`这个视频有 ${formatSize(chosen.size)}，超过 ${MAX_VIDEO_MB}MB。传到视频网站或网盘后，再粘贴网址添加。`);
                      if (urlInputRef.current) urlInputRef.current.focus();
                      return;
                    }
                    setError('');
                    setFile(chosen);
                    setUrl('');
                  }}
                />
              </label>
              {file ? (
                <p className="tp-video-meta">
                  已选：{file.name}（{formatSize(file.size)}）
                </p>
              ) : null}
              <div className="tp-video-form-actions">
                <button type="button" className="tp-video-save" disabled={busy} onClick={handleSave}>
                  {busy ? '正在保存…' : '保存'}
                </button>
                <button
                  type="button"
                  className="tp-video-cancel"
                  disabled={busy}
                  onClick={() => {
                    setFormOpen(false);
                    resetForm();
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
