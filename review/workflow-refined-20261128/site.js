'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const PAGE_SIZE = 2;
  const LOAD_TIMEOUT_MS = 12000;
  const DATASET = 'wt-workflow-refined-20261128-v2';
  const STORE = `wt-release:${DATASET}:feedback:v1`;
  const RATINGS = [['good', '好'], ['okay', '一般'], ['bad', '不好']];
  const TAGS = [['face', '脸'], ['identity', '身份'], ['motion', '动作'], ['geometry', '3D'], ['camera', '运镜'], ['transition', '过渡'], ['pacing', '节奏'], ['points', '点云质感'], ['clarity', '讲解逻辑'], ['style', '风格'], ['lighting', '灯光'], ['background', '背景'], ['layout', '多人布局'], ['ui', '界面与字体'], ['music', '配乐'], ['sound', '音效']];
  const NOTE_LIMIT = 240;
  const MAX_PAYLOAD = 64000;
  let manifest, page = 0, active = null, token = 0;
  let feedback = new Map();
  const players = new Set();
  const mediaPath = /^media\/[a-f0-9]{64}\.(mp4|jpg|png|webp)$/;
  const releaseVideoPath = /^https:\/\/github\.com\/haoz19\/world-tracing-page\/releases\/download\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.mp4$/;
  const playbackVideoPath = /^https:\/\/haoz19\.github\.io\/world-tracing-internal-tests\/review-media\/workflow-refined-20261128\/([a-f0-9]{64})\.mp4$/;
  const SOUND_HINT = '浏览器已改为静音播放，点“开启声音”恢复声音。';
  function boundPlaybackPath(url, hash) {
    return typeof url === 'string' && typeof hash === 'string' &&
      /^[a-f0-9]{64}$/.test(hash) && playbackVideoPath.exec(url)?.[1] === hash;
  }
  function playbackAsset(item) { return item.playback || item; }
  function boundVideoPath(item) {
    if (typeof item.video !== 'string' || typeof item.video_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.video_sha256)) return false;
    return item.video === `media/${item.video_sha256}.mp4` ||
      (releaseVideoPath.test(item.video) && item.video.split('/').pop().includes(item.video_sha256.slice(0, 16))) ||
      boundPlaybackPath(item.video, item.video_sha256);
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function duration(seconds) {
    const rounded = Math.round(seconds);
    return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`;
  }
  function size(bytes) { return `${(bytes / 1048576).toFixed(1)} MB`; }
  function tell(text) { $('feedback-status').textContent = text; }
  function emptyFeedback(item) {
    return {id: item.id, video_sha256: item.video_sha256, rating: '', tags: [], note: ''};
  }
  function payload() {
    return {schema_version: 1, dataset_id: DATASET, page, feedback: [...feedback.values()]};
  }
  function keysExactly(value, allowed) {
    return value && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === allowed.length && allowed.every(k => Object.hasOwn(value, k));
  }
  function validateFeedback(data) {
    if (!keysExactly(data, ['schema_version', 'dataset_id', 'page', 'feedback']) ||
        data.schema_version !== 1 || data.dataset_id !== DATASET ||
        !Number.isInteger(data.page) || data.page < 0 || data.page >= Math.ceil(manifest.shots.length / PAGE_SIZE) ||
        !Array.isArray(data.feedback) || data.feedback.length > manifest.shots.length + 1) throw Error('Wrong feedback envelope');
    const items = new Map([manifest.film, ...manifest.shots].map(item => [item.id, item]));
    const checked = new Map();
    for (const value of data.feedback) {
      if (!keysExactly(value, ['id', 'video_sha256', 'rating', 'tags', 'note']) ||
          !items.has(value.id) || checked.has(value.id) ||
          value.video_sha256 !== items.get(value.id).video_sha256 ||
          !['', ...RATINGS.map(x => x[0])].includes(value.rating) ||
          !Array.isArray(value.tags) || value.tags.length > TAGS.length ||
          new Set(value.tags).size !== value.tags.length ||
          !value.tags.every(tag => TAGS.some(x => x[0] === tag)) ||
          typeof value.note !== 'string' || value.note.length > NOTE_LIMIT ||
          /[\u0000-\u0008\u000b-\u001f\u007f]/.test(value.note)) throw Error('Wrong item, hash or feedback');
      checked.set(value.id, {id: value.id, video_sha256: value.video_sha256,
        rating: value.rating, tags: [...value.tags], note: value.note});
    }
    return {entries: checked, page: data.page};
  }
  function saveFeedback() {
    try { localStorage.setItem(STORE, JSON.stringify(payload())); return true; }
    catch { tell('当前浏览器无法保存，请复制反馈链接或导出 JSON。'); return false; }
  }
  function loadFeedback() {
    try {
      const raw = localStorage.getItem(STORE);
      if (!raw) return;
      if (raw.length > MAX_PAYLOAD) throw Error('Storage too large');
      const checked = validateFeedback(JSON.parse(raw));
      feedback = checked.entries; page = checked.page;
    } catch { tell('已忽略不属于当前视频版本的本地反馈。'); }
  }
  function encodeFeedback(data) {
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }
  function decodeFeedback(encoded) {
    if (!encoded || encoded.length > MAX_PAYLOAD || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw Error('Invalid share encoding');
    const standard = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(standard + '='.repeat((4 - standard.length % 4) % 4));
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Uint8Array.from(raw, x => x.charCodeAt(0))));
  }
  function importPayload(data) {
    // Validate the complete payload before any state/storage change.
    const checked = validateFeedback(data);
    for (const [id, value] of checked.entries) feedback.set(id, value);
    page = checked.page;
    return {count: checked.entries.size, persisted: saveFeedback()};
  }
  function importHash() {
    const shared = new URLSearchParams(location.hash.slice(1)).get('feedback');
    if (!shared) return false;
    try {
      const result = importPayload(decodeFeedback(shared));
      if (result.persisted) {
        const url = new URL(location.href); const parts = new URLSearchParams(url.hash.slice(1));
        parts.delete('feedback'); url.hash = parts.toString();
        history.replaceState(history.state, '', url.href);
      }
      tell(result.persisted ? `已导入并保存 ${result.count} 条本轮反馈。` :
        `已导入 ${result.count} 条反馈，但当前浏览器未能保存。请立即复制反馈链接或导出 JSON；刷新会丢失后续修改。`);
      return true;
    } catch { tell('反馈链接未导入：数据集、视频版本或内容不匹配。'); return false; }
  }
  function makeFeedback(item, isFilm = false) {
    const section = node('section', 'item-feedback'); section.dataset.feedbackId = item.id;
    section.setAttribute('aria-label', `${item.title} · 反馈`);
    const value = feedback.get(item.id) || emptyFeedback(item);
    const ratings = node('fieldset', 'rating-field');
    ratings.append(node('legend', '', isFilm ? '这支成片感觉如何？' : '这个镜头感觉如何？'));
    const buttons = [];
    const status = node('span', 'saved-status'); status.setAttribute('role', 'status');
    function changed() {
      if (value.rating || value.tags.length || value.note) feedback.set(item.id, value);
      else feedback.delete(item.id);
      status.textContent = saveFeedback() ? '已保存' : '尚未保存';
    }
    for (const [key, label] of RATINGS) {
      const button = node('button', 'rating-button', label); button.type = 'button';
      button.dataset.rating = key; button.setAttribute('aria-pressed', String(value.rating === key));
      button.addEventListener('click', () => {
        value.rating = value.rating === key ? '' : key;
        for (const other of buttons) other.setAttribute('aria-pressed', String(other.dataset.rating === value.rating));
        changed();
      });
      buttons.push(button); ratings.append(button);
    }
    const tags = node('fieldset', 'tag-field'); tags.append(node('legend', '', '哪里需要改？可多选'));
    for (const [key, label] of TAGS) {
      const wrap = node('label', 'issue-tag'); const input = node('input');
      input.type = 'checkbox'; input.dataset.issue = key; input.checked = value.tags.includes(key);
      input.addEventListener('change', () => {
        const selected = new Set(value.tags);
        if (input.checked) selected.add(key); else selected.delete(key);
        value.tags = TAGS.map(x => x[0]).filter(x => selected.has(x)); changed();
      });
      wrap.append(input, node('span', '', label)); tags.append(wrap);
    }
    const label = node('label', 'note-label', '简短备注');
    const note = node('textarea', 'feedback-note'); note.rows = 3; note.maxLength = NOTE_LIMIT;
    note.dataset.note = ''; note.value = value.note; note.placeholder = '例如：0:42 转身时脸变了；1:05 换角色音效太响';
    note.id = `note-${item.id}`; label.htmlFor = note.id;
    note.addEventListener('input', () => { value.note = note.value; changed(); });
    section.append(ratings, tags, label, note, status);
    return section;
  }
  function refreshFeedback() {
    $('film-feedback').replaceChildren(makeFeedback(manifest.film, true)); renderShots();
  }
  function assetLink(item, label, className, online = false) {
    const a = node('a', className, label);
    a.href = online ? playbackAsset(item).video : item.video;
    a.download = `World-Tracing-${item.id}${online && playbackAsset(item).video_sha256 !== item.video_sha256 ? '-online' : ''}.mp4`;
    return a;
  }
  function clearLoadingTimer(player) {
    if (player.loadingTimer !== null) clearTimeout(player.loadingTimer);
    player.loadingTimer = null;
  }
  function currentPlay(player, operation) { return active === player && token === operation; }
  function playbackProblem(player, message) {
    clearLoadingTimer(player);
    player.message.textContent = message;
    player.recovery.hidden = false;
  }
  function watchLoading(player, operation) {
    if (player.loadingTimer !== null) return;
    player.loadingTimer = setTimeout(() => {
      player.loadingTimer = null;
      if (currentPlay(player, operation)) {
        playbackProblem(player, '加载超过 12 秒。可以重试，或直接打开视频播放。');
      }
    }, LOAD_TIMEOUT_MS);
  }
  function playbackStarted(player) {
    clearLoadingTimer(player);
    player.recovery.hidden = true;
    player.sound.hidden = !player.needsSound;
    player.message.textContent = player.needsSound ? SOUND_HINT : '';
  }
  function release(player) {
    if (!player) return;
    if (active === player) { active = null; token += 1; }
    clearLoadingTimer(player);
    player.needsSound = false;
    player.video.pause();
    if (player.video.hasAttribute('src')) {
      player.video.removeAttribute('src');
      player.video.load();
    }
    player.video.controls = false;
    player.video.hidden = true;
    player.image.hidden = false;
    player.play.hidden = false;
    player.stop.hidden = true;
    player.recovery.hidden = true;
    player.sound.hidden = true;
    player.message.textContent = '';
  }
  function releaseAll() { for (const player of players) release(player); }
  async function activate(player) {
    if (active !== player) {
      releaseAll();
      active = player;
      player.video.muted = false;
      player.video.src = playbackAsset(player.item).video;
      player.video.preload = 'auto';
    }
    const operation = ++token;
    player.video.hidden = false;
    player.video.controls = true;
    player.image.hidden = true;
    player.play.hidden = true;
    player.stop.hidden = false;
    player.recovery.hidden = true;
    player.message.textContent = '正在加载…';
    clearLoadingTimer(player);
    watchLoading(player, operation);
    try {
      try {
        // A user click first requests normal audible playback. Only the browser's
        // autoplay-policy rejection enables the explicit muted fallback.
        await player.video.play();
      } catch (error) {
        if (!currentPlay(player, operation)) return false;
        if (error.name !== 'NotAllowedError') throw error;
        player.needsSound = true;
        player.video.muted = true;
        player.sound.hidden = false;
        player.message.textContent = SOUND_HINT;
        await player.video.play();
      }
      if (!currentPlay(player, operation)) {
        // A delayed play promise must never reactivate a released card.
        if (active !== player) release(player);
        return false;
      }
      playbackStarted(player);
      return true;
    } catch (error) {
      if (!currentPlay(player, operation)) return false;
      playbackProblem(player, '未能开始播放。可以重试，或直接打开视频播放。');
      return false;
    }
  }
  function makePlayer(item, isFilm = false) {
    const container = node('div', 'player');
    container.dataset.testid = isFilm ? 'film-player' : 'shot-player';
    container.dataset.id = item.id;
    const shell = node('div', 'media-shell');
    shell.style.aspectRatio = `${item.width} / ${item.height}`;
    const image = node('img', 'poster');
    image.src = item.poster; image.alt = `${item.title} · 视频封面`;
    image.loading = isFilm ? 'eager' : 'lazy'; image.decoding = 'async';
    if (isFilm) image.fetchPriority = 'high';
    image.width = item.width; image.height = item.height;
    const video = node('video', 'media-video');
    video.dataset.testid = 'media-video';
    video.preload = 'none'; video.playsInline = true;
    video.setAttribute('playsinline', ''); video.setAttribute('webkit-playsinline', '');
    video.muted = false; video.hidden = true;
    video.setAttribute('aria-label', item.title);
    const play = node('button', 'play-overlay');
    play.type = 'button'; play.dataset.testid = 'play';
    play.setAttribute('aria-label', `播放${item.title}`);
    const icon = node('span', 'play-circle', '▶'); icon.setAttribute('aria-hidden', 'true');
    play.append(icon, node('span', '', isFilm ? '播放完整评审版' : '播放案例'));
    shell.append(image, video, play);
    const toolbar = node('div', 'player-toolbar');
    const online = playbackAsset(item);
    const resolution = node('span', '', `在线播放 · ${online.width} × ${online.height} · ${duration(online.duration_seconds)}`);
    resolution.dataset.testid = 'online-resolution'; toolbar.append(resolution);
    const stop = node('button', 'release-button', '停止播放');
    stop.type = 'button'; stop.hidden = true; stop.dataset.testid = 'release';
    toolbar.append(stop);
    const message = node('p', 'player-message'); message.setAttribute('role', 'status');
    message.dataset.testid = 'player-status';
    const recovery = node('div', 'playback-recovery'); recovery.hidden = true;
    recovery.dataset.testid = 'playback-recovery';
    const retry = node('button', 'playback-action', '重试播放'); retry.type = 'button';
    retry.dataset.testid = 'retry-playback';
    const direct = node('a', 'playback-action', '直接打开视频 ↗');
    direct.dataset.testid = 'direct-video';
    direct.href = online.video; direct.target = '_blank'; direct.rel = 'noopener';
    recovery.append(retry, direct);
    const sound = node('button', 'playback-action sound-button', '开启声音');
    sound.dataset.testid = 'enable-sound';
    sound.type = 'button'; sound.hidden = true;
    container.append(shell, toolbar, message, sound, recovery);
    const player = {item, container, video, image, play, stop, message, recovery, sound,
      loadingTimer: null, needsSound: false};
    players.add(player);
    play.addEventListener('click', () => activate(player));
    stop.addEventListener('click', () => release(player));
    retry.addEventListener('click', () => { release(player); activate(player); });
    sound.addEventListener('click', async () => {
      if (active !== player) return;
      const operation = token;
      video.muted = false;
      try {
        await video.play();
        if (!currentPlay(player, operation)) return;
        player.needsSound = false; playbackStarted(player);
      } catch {
        if (!currentPlay(player, operation)) return;
        player.needsSound = true; video.muted = true;
        sound.hidden = false; message.textContent = '请使用播放器的音量按钮开启声音，或直接打开视频。';
        recovery.hidden = false;
      }
    });
    if (isFilm) {
      const chapters = item.chapters || [];
      const nav = node('nav', 'chapter-nav'); nav.setAttribute('aria-label', '视频章节');
      player.seekSequence = 0;
      const buttons = chapters.map(([frame, label]) => {
        const button = node('button', 'chapter-button', label);
        button.type = 'button'; button.dataset.chapterFrame = String(frame);
        button.addEventListener('click', async () => {
          const request = ++player.seekSequence;
          const activation = activate(player);
          const generation = token;
          const started = await activation;
          // Stop, changing cards, or restarting this same player invalidates the
          // old seek even when its delayed play promise resolves successfully.
          if (!started || active !== player || generation !== token || request !== player.seekSequence) return;
          video.currentTime = frame / item.fps;
        });
        nav.append(button); return button;
      });
      video.addEventListener('timeupdate', () => {
        const frame = video.currentTime * item.fps;
        buttons.forEach((button, i) => button.setAttribute('aria-current',
          String(frame >= chapters[i][0] && (i === chapters.length - 1 || frame < chapters[i + 1][0]))));
      });
      container.append(nav);
    }
    video.addEventListener('play', () => {
      if (active !== player) release(player);
      else watchLoading(player, token);
    });
    video.addEventListener('error', () => {
      if (active === player) playbackProblem(player, '视频加载失败。可以重试，或直接打开视频播放。');
    });
    video.addEventListener('playing', () => {
      if (active === player) playbackStarted(player);
    });
    for (const event of ['waiting', 'stalled']) video.addEventListener(event, () => {
      if (active === player && !video.paused && recovery.hidden) {
        message.textContent = '正在缓冲…'; watchLoading(player, token);
      }
    });
    video.addEventListener('pause', () => {
      clearLoadingTimer(player);
      if (active === player && recovery.hidden) message.textContent = player.needsSound ? SOUND_HINT : '';
    });
    video.addEventListener('ended', () => clearLoadingTimer(player));
    video.addEventListener('volumechange', () => {
      if (!video.muted && player.needsSound) {
        player.needsSound = false; sound.hidden = true;
        if (message.textContent === SOUND_HINT) message.textContent = '';
      }
    });
    return player;
  }
  function renderShots() {
    releaseAll();
    for (const player of players) {
      if (player.container.dataset.testid === 'shot-player') players.delete(player);
    }
    const grid = $('shot-grid'); grid.replaceChildren();
    const start = page * PAGE_SIZE;
    for (const [offset, item] of manifest.shots.slice(start, start + PAGE_SIZE).entries()) {
      const article = node('article', 'shot-card'); article.dataset.testid = 'shot-card';
      article.dataset.id = item.id;
      article.append(makePlayer(item).container);
      const heading = node('div', 'shot-heading');
      heading.append(node('h3', '', item.title), node('span', 'shot-index', String(start + offset + 1).padStart(2, '0')));
      article.append(heading, node('p', 'shot-description', item.description || ''));
      if (item.playback && item.playback.video_sha256 !== item.video_sha256) {
        const downloads = node('div', 'shot-downloads');
        downloads.append(
          assetLink(item, `下载在线播放版 · ${item.playback.width} × ${item.playback.height} · ${size(item.playback.bytes)}`, 'shot-download', true),
          assetLink(item, `下载高码率原版 · ${item.width} × ${item.height} · ${size(item.bytes)}`, 'shot-download')
        );
        article.append(downloads);
      } else {
        article.append(assetLink(item, `下载原片 · ${item.width} × ${item.height} · ${size(item.bytes)}`, 'shot-download', true));
      }
      article.append(makeFeedback(item));
      grid.append(article);
    }
    const pages = Math.ceil(manifest.shots.length / PAGE_SIZE);
    $('previous-page').disabled = page === 0;
    $('next-page').disabled = page + 1 === pages;
    $('page-label').textContent = `第 ${page + 1} / ${pages} 页 · ${manifest.shots.length} 个镜头`;
  }
  function validate(data) {
    if (!data || data.schema_version !== 1 || data.dataset_id !== DATASET || typeof data.title !== 'string' ||
        !Array.isArray(data.shots) || data.shots.length < 1 || data.shots.length > 16 || !data.film) throw Error('Invalid manifest');
    const ids = new Set();
    for (const item of [data.film, ...data.shots]) {
      if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) ||
          ids.has(item.id) || typeof item.title !== 'string' || !item.title ||
          !boundVideoPath(item) ||
          typeof item.video_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.video_sha256) ||
          typeof item.poster !== 'string' || !mediaPath.test(item.poster) || item.poster.endsWith('.mp4') ||
          !Number.isInteger(item.width) || item.width < 1 || !Number.isInteger(item.height) || item.height < 1 ||
          !Number.isFinite(item.duration_seconds) || item.duration_seconds <= 0 ||
          !Number.isFinite(item.fps) || item.fps <= 0 || item.fps > 60 || !Number.isInteger(item.frames) || item.frames < 2 ||
          Math.abs(item.duration_seconds - item.frames / item.fps) > .06 ||
          !Number.isSafeInteger(item.bytes) || item.bytes < 1 || item.visual_approved !== true ||
          (item.description !== undefined && typeof item.description !== 'string')) throw Error('Invalid media item');
      if (item.chapters !== undefined && (!Array.isArray(item.chapters) || item.chapters.length > 24 || item.chapters.some((c, i) => !Array.isArray(c) || c.length !== 2 || !Number.isInteger(c[0]) || c[0] < 0 || c[0] >= item.frames || (i > 0 && c[0] <= item.chapters[i - 1][0]) || typeof c[1] !== 'string' || !c[1] || c[1].length > 60))) throw Error('Invalid chapters');
      if (item.playback !== undefined) {
        const p = item.playback;
        if (!keysExactly(p, ['video', 'video_sha256', 'bytes', 'width', 'height', 'frames', 'fps', 'duration_seconds']) ||
            !boundPlaybackPath(p.video, p.video_sha256) ||
            !Number.isSafeInteger(p.bytes) || p.bytes < 1 ||
            !Number.isInteger(p.width) || p.width < 1 || !Number.isInteger(p.height) || p.height < 1 ||
            p.width * item.height !== p.height * item.width || p.frames !== item.frames || p.fps !== item.fps ||
            (p.video_sha256 === item.video_sha256 && ['width', 'height', 'bytes'].some(key => p[key] !== item[key])) ||
            !Number.isFinite(p.duration_seconds) || Math.abs(p.duration_seconds - item.duration_seconds) > .001) {
          throw Error('Invalid playback asset');
        }
      }
      ids.add(item.id);
    }
    if (data.master !== undefined) {
      const m = data.master;
      if (!m || typeof m.url !== 'string' ||
          typeof m.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(m.sha256) ||
          !((releaseVideoPath.test(m.url) && m.url.split('/').pop().includes(m.sha256.slice(0, 16))) ||
            boundPlaybackPath(m.url, m.sha256)) ||
          (m.mirror_url !== undefined && !boundPlaybackPath(m.mirror_url, m.sha256)) ||
          !Number.isSafeInteger(m.bytes) || m.bytes < 1 ||
          ['width', 'height', 'frames', 'fps'].some(key => m[key] !== data.film[key])) throw Error('Invalid master download');
    }
    return data;
  }
  function changePage(next) {
    if (!manifest || next < 0 || next >= Math.ceil(manifest.shots.length / PAGE_SIZE)) return;
    page = next; saveFeedback(); renderShots();
    // On a phone the cards are taller than a screen. Bring the newly displayed
    // page into view and move keyboard/screen-reader focus with it.
    const heading = $('shots-heading');
    heading.focus({preventScroll: true});
    heading.scrollIntoView({block: 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }
  $('previous-page').addEventListener('click', () => changePage(page - 1));
  $('next-page').addEventListener('click', () => changePage(page + 1));
  $('share-feedback').addEventListener('click', async () => {
    if (!manifest) return;
    const url = new URL(location.href); url.hash = `feedback=${encodeFeedback(payload())}`;
    $('feedback-url').value = url.href; $('share-result').hidden = false;
    try { await navigator.clipboard.writeText(url.href); tell('反馈链接已复制，包含当前视频版本和中文备注。'); }
    catch { $('feedback-url').focus(); $('feedback-url').select(); tell('请复制下方已选中的反馈链接。'); }
  });
  $('export-feedback').addEventListener('click', () => {
    if (!manifest) return;
    const blob = new Blob([JSON.stringify(payload(), null, 2) + '\n'], {type: 'application/json;charset=utf-8'});
    const url = URL.createObjectURL(blob); const link = node('a');
    link.href = url; link.download = `${DATASET}-feedback.json`; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000); tell('已导出本轮反馈 JSON。');
  });
  $('import-feedback').addEventListener('change', async event => {
    const file = event.target.files[0]; if (!file || !manifest) return;
    try {
      if (file.size > MAX_PAYLOAD) throw Error('Too large');
      const result = importPayload(JSON.parse(await file.text())); refreshFeedback();
      tell(result.persisted ? `已导入并保存 ${result.count} 条本轮反馈。` :
        `已导入 ${result.count} 条反馈，但当前浏览器未能保存。请立即复制反馈链接或导出 JSON；刷新会丢失后续修改。`);
    } catch { tell('JSON 未导入：数据集、视频版本或内容不匹配。'); }
    finally { event.target.value = ''; }
  });
  window.addEventListener('hashchange', () => { if (manifest && importHash()) refreshFeedback(); });
  window.addEventListener('pagehide', releaseAll);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAll();
  });
  fetch('manifest.json', {cache: 'no-cache'})
    .then(response => { if (!response.ok) throw Error('Manifest unavailable'); return response.json(); })
    .then(data => {
      manifest = validate(data);
      loadFeedback(); importHash();
      document.title = `${manifest.title.replace(/\n/g, ' ')} — World Tracing`;
      $('film-heading').textContent = manifest.title;
      $('film-subtitle').textContent = manifest.subtitle || '';
      $('film-description').textContent = manifest.film.description || '';
      $('film-description').hidden = !manifest.film.description;
      document.querySelector('.hero').classList.toggle('hero--wide', manifest.film.width > manifest.film.height);
      $('film-player').append(makePlayer(manifest.film, true).container);
      const filmFeedback = node('div'); filmFeedback.id = 'film-feedback';
      filmFeedback.append(makeFeedback(manifest.film, true)); $('film-player').append(filmFeedback);
      if (manifest.master) {
        const link = node('a', 'download-button', '下载高码率完整版 ↓');
        link.href = manifest.master.mirror_url || manifest.master.url;
        link.download = 'World-Tracing-full-quality-master.mp4';
        link.rel = 'noopener';
        $('film-download').append(link, node('span', 'download-meta',
          `${manifest.master.width} × ${manifest.master.height} · ${size(manifest.master.bytes)} · H3 原生生成 704 × 1248`));
      }
      const online = playbackAsset(manifest.film);
      $('film-download').append(
        assetLink(manifest.film, '下载在线播放版 ↓', manifest.master ? 'outline-button' : 'download-button', true),
        node('span', 'download-meta', `${online.width} × ${online.height} · ${size(online.bytes)} · 完整在线播放版`)
      );
      renderShots();
      $('page-status').hidden = true;
      $('content').hidden = false;
    })
    .catch(() => {
      $('page-status').textContent = '本轮短片清单暂时无法读取，请稍后刷新。';
      $('page-status').classList.add('error');
    });
})();
