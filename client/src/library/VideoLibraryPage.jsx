import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SKILL_PLAIN_NAME, skillPlainName, skillVideoKeyword } from '../labels.js';
import {
  MAX_LOCAL_VIDEO_BYTES,
  addVideo,
  isValidVideoUrl,
  listAllVideos,
  removeVideo,
} from '../storage/videoStore.js';
import {
  hasNativeVideoPicker,
  nativeVideoSrc,
  pickNativeVideo,
  removeNativeVideo,
} from './localVideo.js';
import { parseVideoLink } from './videoLinks.js';
import ContextTip from '../onboarding/ContextTip.jsx';
import ConfirmInline from '../components/ConfirmInline.jsx';
import { ArrowLeftIcon } from '../components/icons.jsx';

/**
 * In-app example-video platform.
 *
 * Everything (browse by skill, add, play, delete) happens inside the app;
 * entries are kept in this device's IndexedDB and are never uploaded.
 * The user can add a web link or pick a local video from the phone.
 *
 * Native app: the phone picker copies the chosen video into app storage and
 * should not be capped. Browser preview: falls back to <input type="file">
 * with a Blob stored in IndexedDB.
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

const EMPTY_FORM = { title: '', skill: SKILL_CODES[0], url: '', note: '', local: null };

export default function VideoLibraryPage({ initialSkill = null, onGoTraining, onOpenStorage, onOpenShadow, onBack }) {
  const [videos, setVideos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState(initialSkill || 'all');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(null);
  const [embed, setEmbed] = useState(null);
  const [notice, setNotice] = useState('');
  const playingRef = useRef(null);
  const fileInputRef = useRef(null);
  const localRef = useRef(null);
  localRef.current = form.local;
  const nativePick = hasNativeVideoPicker();
  const linkPreview = useMemo(
    () => (form.url && !form.local ? parseVideoLink(form.url) : null),
    [form.url, form.local],
  );

  const revokePlaying = useCallback(() => {
    const current = playingRef.current;
    if (current && current.ownUrl && current.url) {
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
  useEffect(
    () => () => {
      const pending = localRef.current;
      if (pending && pending.source === 'native' && pending.path) {
        removeNativeVideo(pending.path);
      }
    },
    [],
  );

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

  const releaseLocal = (local) => {
    if (local && local.source === 'native' && local.path) {
      removeNativeVideo(local.path);
    }
  };

  const resetForm = (releasePick = true) => {
    if (releasePick) releaseLocal(form.local);
    localRef.current = null;
    setForm({ ...EMPTY_FORM, skill: filter !== 'all' ? filter : SKILL_CODES[0] });
    if (fileInputRef.current) fileInputRef.current.value = '';
    setError('');
  };

  const openForm = () => {
    localRef.current = null;
    setForm({ ...EMPTY_FORM, skill: filter !== 'all' ? filter : SKILL_CODES[0] });
    setError('');
    setFormOpen(true);
  };

  const clearLocal = () => {
    releaseLocal(localRef.current);
    localRef.current = null;
    if (fileInputRef.current) fileInputRef.current.value = '';
    setForm((prev) => ({ ...prev, local: null }));
    setError('');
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
        setForm((prev) => ({ ...prev, url: '', local: localRef.current }));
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
    setForm((prev) => ({
      ...prev,
      url: '',
      local: {
        source: 'blob',
        file: chosen,
        name: chosen.name || '本地视频',
        size: chosen.size || 0,
        mime: chosen.type || 'video/mp4',
      },
    }));
  };

  const handleUrlChange = (value) => {
    if (value) {
      releaseLocal(localRef.current);
      localRef.current = null;
      if (fileInputRef.current) fileInputRef.current.value = '';
      setForm((prev) => ({ ...prev, url: value, local: null }));
    } else {
      setForm((prev) => ({ ...prev, url: value }));
    }
  };

  const handleSave = async () => {
    setError('');
    const local = form.local;
    if (!local && !isValidVideoUrl(form.url)) {
      setError('粘贴 B 站 / 抖音 / YouTube 的链接或分享文案，或者从手机里选一个视频。');
      return;
    }
    if (local && local.source === 'blob' && local.file.size > MAX_LOCAL_VIDEO_BYTES) {
      setError(`本机视频不能超过 ${MAX_VIDEO_MB}MB（当前 ${formatSize(local.file.size)}）。`);
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      await addVideo({
        skill: form.skill,
        title: form.title,
        note: form.note,
        local,
        url: form.url,
      });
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
    if (playingRef.current && playingRef.current.id === video.id) { revokePlaying(); return; }
    revokePlaying();
    let url = '';
    let ownUrl = false;
    try {
      if (video.blob) {
        url = URL.createObjectURL(video.blob);
        ownUrl = true;
      } else if (video.path) {
        url = nativeVideoSrc(video.path);
      }
    } catch (_) {
      url = '';
    }
    if (!url) {
      setError('这个本机视频无法播放，可能文件已删除或损坏。');
      return;
    }
    const next = { id: video.id, url, ownUrl };
    playingRef.current = next;
    setPlaying(next);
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

  const handleRemove = async (video) => {
    if (!video || !video.id) return;
    const id = video.id;
    if (playingRef.current && playingRef.current.id === id) revokePlaying();
    if (embed && embed.id === id) setEmbed(null);
    setError('');
    const removed = await removeVideo(id);
    if (!removed) {
      setError('删除失败，请重试。');
      return;
    }
    setNotice(
      video.kind === 'file'
        ? `已删除「${video.title}」，本机保存的视频文件也已一并清除。`
        : `已删除链接「${video.title}」，原网页不受影响。`,
    );
    await load();
  };

  return (
    <main className="tab-page lib-page">
      <header className="tab-head lib-head">
        {onBack ? (
          <button type="button" className="lib-back" onClick={onBack} aria-label="返回上一页">
            <ArrowLeftIcon />
            <span>返回</span>
          </button>
        ) : null}
        <div>
          <h1>视频库</h1>
          <p>把好示范存进来，随时对照练习。</p>
        </div>
      </header>

      <section className="lib-intro">
        <div className="lib-intro-actions">
          <button type="button" className="btn btn-primary" onClick={openForm} data-tip="library-add">＋ 添加视频</button>
          {onGoTraining ? (
            <button type="button" className="btn btn-secondary" onClick={onGoTraining}>去专业培训</button>
          ) : null}
        </div>
        <p>
          粘贴 B 站、抖音、YouTube 的分享文案，只保存链接和编号，不占手机空间；也可以从手机选一段视频，会复制一份存在本机。
        </p>
        {onOpenStorage ? (
          <button type="button" className="lib-text-link" onClick={onOpenStorage}>
            视频存在哪？看本机数据说明 →
          </button>
        ) : null}
      </section>

      <section className="lib-filter">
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
        {filter !== 'all' ? (
          <p className="lib-filter-note">
            {filter} · {skillPlainName(filter) || '技能示范视频'}
          </p>
        ) : null}
      </section>

      {formOpen ? (
        <section className="lib-form">
          <h2>添加视频</h2>
          <label>
            标题（可不填）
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
            备注（可不填，写一句好在哪）
            <input
              type="text"
              maxLength={100}
              value={form.note}
              onChange={(event) => setForm((prev) => ({ ...prev, note: event.target.value }))}
            />
          </label>
          <label>
            粘贴视频链接或分享文案（B 站 / 抖音 / YouTube）
            <input
              type="text"
              inputMode="url"
              placeholder="例如：【标题】 https://b23.tv/xxxx"
              value={form.url}
              onChange={(event) => handleUrlChange(event.target.value)}
            />
          </label>
          {form.url && !form.local ? (
            <p className={`lib-link-preview${linkPreview ? '' : ' is-bad'}`} role="status">
              {linkPreview
                ? `已识别：${linkPreview.platformLabel}${linkPreview.videoId ? ` · ${linkPreview.videoId}` : ''}${linkPreview.canEmbed ? ' · 可在软件内播放' : ' · 播放时用浏览器打开'}`
                : '没找到网址：把整段分享文案贴进来，里面要有 http:// 或 https:// 开头的链接。'}
            </p>
          ) : null}
          {nativePick ? (
            <div className="lib-pick">
              <span className="lib-pick-label">或从手机选一个视频</span>
              <button
                type="button"
                className="lib-pick-btn"
                disabled={picking || busy}
                onClick={handlePickNative}
              >
                {picking ? '正在导入视频…' : form.local ? '重新选一个视频' : '从手机选一个视频'}
              </button>
              {form.local ? (
                <p className="lib-meta lib-pick-file">
                  <span>
                    已选：{form.local.name}
                    {form.local.size ? `（${formatSize(form.local.size)}）` : ''}
                  </span>
                  <button
                    type="button"
                    className="lib-pick-clear"
                    disabled={picking || busy}
                    onClick={clearLocal}
                  >
                    移除
                  </button>
                </p>
              ) : null}
            </div>
          ) : (
            <label>
              或从手机选一个视频（网页预览上限 {MAX_VIDEO_MB}MB）
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                onChange={handleFileChange}
              />
            </label>
          )}
          <div className="lib-form-actions">
            <button type="button" className="btn btn-primary" disabled={busy || picking} onClick={handleSave}>
              {busy ? '正在保存…' : '保存到视频库'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || picking}
              onClick={() => { setFormOpen(false); resetForm(true); }}
            >
              取消
            </button>
          </div>
        </section>
      ) : null}

      {notice ? <p className="lib-notice" role="status">{notice}</p> : null}

      <div className="lib-list-head">
        <h2>{filter === 'all' ? '全部视频' : `${filter} 的视频`}（{shown.length}）</h2>
        <a href={bilibiliUrl} target="_blank" rel="noopener noreferrer">去 B 站找示范</a>
      </div>

      {loading ? (
        <div className="state-card" role="status"><span className="spinner" aria-hidden="true" /><strong>正在读取本机视频库…</strong></div>
      ) : shown.length === 0 ? (
        <section className="empty-card">
          <h2>这一类还没有视频</h2>
          <p>点「＋ 添加视频」，把找到的好示范存进来，之后可以反复对照。</p>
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
                  ? (video.size ? ` · ${formatSize(video.size)} · 存在本机` : ' · 存在本机')
                  : ' · 只存链接，播放需联网'}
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
                {onOpenShadow ? (
                  <button
                    type="button"
                    className="lib-play"
                    onClick={() => onOpenShadow(video.id)}
                  >
                    影子跟读
                  </button>
                ) : null}
                <ConfirmInline
                  className="lib-del"
                  label="删除"
                  confirmText={
                    video.kind === 'file'
                      ? `删除后同时清除本机保存的视频文件${video.size ? `，可释放约 ${formatSize(video.size)}` : ''}，无法恢复。`
                      : '只删除这条链接记录，不影响原网页。'
                  }
                  onConfirm={() => handleRemove(video)}
                />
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
                    内嵌播放需要联网；打不开就点「在浏览器打开」。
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

      <ContextTip
        tipKey="library-add"
        target='[data-tip="library-add"]'
        text="贴一条 B 站分享文案，或选手机里的视频，存进来随时对照。"
        ready={!formOpen}
        placement="below"
      />
    </main>
  );
}
