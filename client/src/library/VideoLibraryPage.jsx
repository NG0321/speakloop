import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SKILL_PLAIN_NAME, skillPlainName, skillVideoKeyword } from '../labels.js';
import {
  MAX_LOCAL_VIDEO_BYTES,
  addVideo,
  isValidVideoUrl,
  listAllVideos,
  removeVideo,
} from '../storage/videoStore.js';
import { parseVideoLink } from './videoLinks.js';

/**
 * In-app example-video platform.
 *
 * Everything (browse by skill, add, play, delete) happens inside the app;
 * entries are kept in this device's IndexedDB and are never uploaded.
 * The user can add a web link or pick a local video file from the phone.
 */

const SKILL_CODES = Object.keys(SKILL_PLAIN_NAME);
const KIND_LABEL = Object.freeze({ file: '本机视频', link: '网页链接' });
const MAX_VIDEO_MB = Math.round(MAX_LOCAL_VIDEO_BYTES / (1024 * 1024));

function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return '';
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(timestamp) {
  if (!timestamp) return '';
  try {
    return new Date(timestamp).toLocaleString('zh-CN', {
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
  } catch (_) {
    return '';
  }
}

const EMPTY_FORM = { title: '', skill: SKILL_CODES[0], url: '', note: '', file: null };

export default function VideoLibraryPage({ initialSkill = null, onGoTraining, onOpenStorage }) {
  const [videos, setVideos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState(initialSkill || 'all');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(null);
  const [embed, setEmbed] = useState(null);
  const playingRef = useRef(null);
  const fileInputRef = useRef(null);
  const urlInputRef = useRef(null);
  const linkPreview = useMemo(
    () => (form.url && !form.file ? parseVideoLink(form.url) : null),
    [form.url, form.file],
  );

  const revokePlaying = useCallback(() => {
    const current = playingRef.current;
    if (current && current.url) {
      try { URL.revokeObjectURL(current.url); } catch (_) { /* already revoked */ }
    }
    playingRef.current = null;
    setPlaying(null);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try { setVideos(await listAllVideos()); } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (initialSkill) setFilter(initialSkill); }, [initialSkill]);
  useEffect(() => () => revokePlaying(), [revokePlaying]);

  const counts = useMemo(() => {
    const map = {};
    for (const video of videos) {
      map[video.skill] = (map[video.skill] || 0) + 1;
    }
    return map;
  }, [videos]);

  const shown = filter === 'all' ? videos : videos.filter((v) => v.skill === filter);
  const activeKeyword = skillVideoKeyword(filter === 'all' ? SKILL_CODES[0] : filter);
  const bilibiliUrl = `https://search.bilibili.com/all?keyword=${encodeURIComponent(activeKeyword)}`;

  const resetForm = () => {
    setForm({ ...EMPTY_FORM, skill: filter !== 'all' ? filter : SKILL_CODES[0] });
    if (fileInputRef.current) fileInputRef.current.value = '';
    setError('');
  };

  const openForm = () => {
    setForm({ ...EMPTY_FORM, skill: filter !== 'all' ? filter : SKILL_CODES[0] });
    setFormOpen(true);
  };

  const handleSave = async () => {
    setError('');
    if (!form.file && !isValidVideoUrl(form.url)) {
      setError('请粘贴 B 站 / 抖音 / YouTube 的分享文案或视频链接（以 http:// 或 https:// 开头），也可以从手机里选一个视频文件。');
      return;
    }
    if (form.file && form.file.size > MAX_LOCAL_VIDEO_BYTES) {
      setError(`本机视频不能超过 ${MAX_VIDEO_MB}MB（当前 ${formatSize(form.file.size)}）：超过 ${MAX_VIDEO_MB}MB 的视频建议改用网页链接添加，或先剪辑短一点。`);
      return;
    }
    setBusy(true);
    try {
      await addVideo({
        skill: form.skill,
        title: form.title,
        note: form.note,
        file: form.file,
        url: form.url,
      });
      resetForm();
      setFormOpen(false);
      await load();
    } catch (err) {
      const code = err && err.message ? err.message : '';
      if (code === 'FILE_TOO_LARGE') setError(`本机视频不能超过 ${MAX_VIDEO_MB}MB：更大的视频建议改用网页链接添加，或先剪辑短一点。`);
      else if (code === 'STORE_FAILED') setError('保存失败：这台设备的本地存储不可用或空间不足。');
      else setError('保存失败，请检查内容后重试。');
    } finally {
      setBusy(false);
    }
  };

  const handlePlay = (video) => {
    if (playingRef.current && playingRef.current.id === video.id) { revokePlaying(); return; }
    revokePlaying();
    if (!video.blob) return;
    try {
      const url = URL.createObjectURL(video.blob);
      playingRef.current = { id: video.id, url };
      setPlaying({ id: video.id, url });
    } catch (_) {
      setError('这个本机视频无法播放，可能文件已损坏。');
    }
  };

  const handleEmbed = (video, link) => {
    if (embed && embed.id === video.id) {
      setEmbed(null);
      return;
    }
    if (link && link.canEmbed) {
      setEmbed({ id: video.id, url: link.embedUrl });
    }
  };

  const handleRemove = async (id) => {
    if (playingRef.current && playingRef.current.id === id) revokePlaying();
    if (embed && embed.id === id) setEmbed(null);
    await removeVideo(id);
    await load();
  };

  return (
    <main className="tab-page lib-page">
      <header className="tab-head">
        <h1>示范视频库</h1>
        <p>软件里的视频平台 · 添加、播放、管理都在本机完成</p>
      </header>

      <section className="lib-intro">
        <h2>🎬 你自己的示范视频平台</h2>
        <p>
          想给某个技能加示范视频，直接点下面的「＋ 添加视频」：可以粘贴 B 站、抖音、YouTube 的分享文案或链接（只保存网址和视频编号，不占手机空间，播放时需联网），也可以从手机里选一段视频存进来（单个不超过 {MAX_VIDEO_MB}MB，更大的视频建议改用网址）。
          视频按技能分类保存，随时打开对照练习，不需要离开软件、也不会上传到服务器。
        </p>
        <div className="lib-intro-actions">
          <button type="button" className="btn btn-primary" onClick={openForm}>＋ 添加视频</button>
          {onGoTraining ? (
            <button type="button" className="btn btn-secondary" onClick={onGoTraining}>去专业培训</button>
          ) : null}
        </div>
        {onOpenStorage ? (
          <button type="button" className="lib-text-link" onClick={onOpenStorage}>
            视频存在哪里？查看本机数据说明与入口 →
          </button>
        ) : null}
      </section>

      <section className="lib-filter">
        <h2>按技能分类</h2>
        <div className="lib-chips" role="group" aria-label="按技能筛选">
          <button
            type="button"
            className={`lib-chip${filter === 'all' ? ' is-active' : ''}`}
            onClick={() => setFilter('all')}
          >
            全部 <span>{videos.length}</span>
          </button>
          {SKILL_CODES.map((code) => (
            <button
              key={code}
              type="button"
              className={`lib-chip${filter === code ? ' is-active' : ''}`}
              onClick={() => setFilter(code)}
            >
              {code} <span>{counts[code] || 0}</span>
            </button>
          ))}
        </div>
        <p className="lib-filter-note">
          {filter === 'all'
            ? '显示全部技能的示范视频；点上面的技能编号可以只看某一个技能。'
            : `${filter} · ${skillPlainName(filter) || '技能示范视频'}`}
        </p>
      </section>

      {formOpen ? (
        <section className="lib-form">
          <h2>＋ 添加视频到平台</h2>
          <label>
            标题（可选）
            <input
              type="text"
              maxLength={60}
              placeholder="例如：眼神交流示范 30 秒"
              value={form.title}
              onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
            />
          </label>
          <label>
            归到哪个技能
            <select
              value={form.skill}
              onChange={(event) => setForm((prev) => ({ ...prev, skill: event.target.value }))}
            >
              {SKILL_CODES.map((code) => (
                <option key={code} value={code}>{code} · {skillPlainName(code)}</option>
              ))}
            </select>
          </label>
          <label>
            备注（可选，写一句这个视频好在哪）
            <input
              type="text"
              maxLength={100}
              value={form.note}
              onChange={(event) => setForm((prev) => ({ ...prev, note: event.target.value }))}
            />
          </label>
          <label>
            方式一：粘贴视频链接或整段分享文案（B 站 / 抖音 / YouTube；大视频推荐）
            <input
              ref={urlInputRef}
              type="text"
              inputMode="url"
              placeholder="例如：【标题】 https://b23.tv/xxxx 或 https://www.bilibili.com/video/BV..."
              value={form.url}
              onChange={(event) => setForm((prev) => ({ ...prev, url: event.target.value, file: event.target.value ? null : prev.file }))}
            />
          </label>
          {form.url && !form.file ? (
            <p className={`lib-link-preview${linkPreview ? '' : ' is-bad'}`} role="status">
              {linkPreview
                ? `已识别：${linkPreview.platformLabel}${linkPreview.videoId ? ` · ${linkPreview.videoId}` : ''}${linkPreview.canEmbed ? '（保存后可在软件内直接播放）' : '（保存后点播放会用浏览器打开，需要联网）'}`
                : '还没识别到网址：请把整段分享文案粘贴进来，确保里面有 http:// 或 https:// 开头的链接。'}
            </p>
          ) : null}
          <label>
            方式二：从手机里选一个视频（保存在本机，单个不超过 {MAX_VIDEO_MB}MB；更大的视频建议用方式一加网址）
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              onChange={(event) => {
                const chosen = event.target.files && event.target.files[0];
                if (!chosen) {
                  setForm((prev) => ({ ...prev, file: null }));
                  return;
                }
                if (chosen.size > MAX_LOCAL_VIDEO_BYTES) {
                  if (fileInputRef.current) fileInputRef.current.value = '';
                  setForm((prev) => ({ ...prev, file: null }));
                  setError(`这个视频有 ${formatSize(chosen.size)}，超过本机 ${MAX_VIDEO_MB}MB 上限。建议把视频传到视频网站或网盘，再在「方式一」粘贴网址添加，不占手机空间。`);
                  if (urlInputRef.current) urlInputRef.current.focus();
                  return;
                }
                setError('');
                setForm((prev) => ({ ...prev, file: chosen, url: '' }));
              }}
            />
          </label>
          {form.file ? <p className="lib-meta">已选：{form.file.name}（{formatSize(form.file.size)}）</p> : null}
          <div className="lib-form-actions">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={handleSave}>
              {busy ? '正在保存…' : '保存到视频库'}
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setFormOpen(false); resetForm(); }}>
              取消
            </button>
          </div>
        </section>
      ) : null}

      <div className="lib-list-head">
        <h2>{filter === 'all' ? '全部视频' : `${filter} 的视频`}（{shown.length}）</h2>
        <a href={bilibiliUrl} target="_blank" rel="noopener noreferrer">🔍 上网找同类示范</a>
      </div>

      {loading ? (
        <div className="state-card" role="status"><span className="spinner" aria-hidden="true" /><strong>正在读取本机视频库…</strong></div>
      ) : shown.length === 0 ? (
        <section className="empty-card">
          <h2>这一类还没有视频</h2>
          <p>点上面的「＋ 添加视频」，把找到的好示范直接加到软件里，之后可以反复对照练习。</p>
          <button type="button" className="btn btn-primary" onClick={openForm}>＋ 添加视频</button>
        </section>
      ) : (
        <ul className="lib-videos">
          {shown.map((video) => {
            const link = video.kind === 'link' ? parseVideoLink(video.url) : null;
            const platformLabel = link ? link.platformLabel : KIND_LABEL[video.kind] || '视频';
            return (
            <li className="lib-video" key={video.id}>
              <div className="lib-video-head">
                <strong>{video.title}</strong>
                <span className={`lib-kind lib-kind-${video.kind}`}>
                  {video.kind === 'link' ? `${platformLabel}${link && link.videoId ? ` · ${link.videoId}` : ''}` : KIND_LABEL[video.kind] || '视频'}
                </span>
              </div>
              <p className="lib-video-cat">
                {video.skill} · {skillPlainName(video.skill) || '技能示范'}
              </p>
              {video.note ? <p className="lib-video-note">{video.note}</p> : null}
              <p className="lib-meta">
                {formatDate(video.createdAt)}
                {video.kind === 'file'
                  ? (video.size ? ` · ${formatSize(video.size)} · 已保存在本机` : ' · 已保存在本机')
                  : ' · 只保存链接，不占手机空间；播放需联网'}
              </p>
              <div className="lib-video-actions">
                {video.kind === 'link' ? (
                  <>
                    {link && link.canEmbed ? (
                      <button
                        type="button"
                        className="lib-play"
                        onClick={() => handleEmbed(video, link)}
                      >
                        {embed && embed.id === video.id ? '■ 收起播放' : '▶ 播放学习'}
                      </button>
                    ) : null}
                    <a
                      className={link && link.canEmbed ? 'lib-open' : 'lib-play'}
                      href={video.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {link && link.canEmbed ? '↗ 在浏览器打开' : '▶ 播放学习（浏览器打开）'}
                    </a>
                  </>
                ) : (
                  <button type="button" className="lib-play" onClick={() => handlePlay(video)}>
                    {playing && playing.id === video.id ? '■ 停止播放' : '▶ 播放学习'}
                  </button>
                )}
                <button type="button" className="lib-del" onClick={() => handleRemove(video.id)}>删除</button>
              </div>
              {video.kind === 'link' && link && link.canEmbed && embed && embed.id === video.id ? (
                <>
                  <div className="lib-embed">
                    <iframe
                      src={embed.url}
                      title={video.title}
                      loading="lazy"
                      allowFullScreen
                      allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <p className="lib-embed-note">
                    软件内嵌播放（{link.platformLabel}）需要联网；如果画面没有加载，点「在浏览器打开」。
                  </p>
                </>
              ) : null}
              {playing && playing.id === video.id ? (
                <video className="lib-player" src={playing.url} controls autoPlay playsInline />
              ) : null}
            </li>
            );
          })}
        </ul>
      )}

      {error ? <p className="lib-error" role="alert">{error}</p> : null}
    </main>
  );
}
