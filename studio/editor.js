/* Framecut Studio v1.0 — Mobile-First PWA Browser Video Editor */
(() => {
  'use strict';

  const ASPECTS = {
    '16:9': { w: 1280, h: 720 },
    '9:16': { w: 720, h: 1280 },
    '1:1':  { w: 960, h: 960 },
    '4:5':  { w: 864, h: 1080 },
  };
  let aspectKey = '16:9';
  let W = 1280, H = 720;
  const FPS = 30;
  const SAVE_KEY = 'framecut-studio-v1-autosave';

  const LOOKS = [
    { id: 'normal', label: 'Normal', brightness: 100, contrast: 100, saturate: 100, sepia: 0, blur: 0 },
    { id: 'vivid', label: 'Vivid', brightness: 104, contrast: 118, saturate: 142, sepia: 0, blur: 0 },
    { id: 'warm', label: 'Warm 35mm', brightness: 103, contrast: 108, saturate: 120, sepia: 24, blur: 0 },
    { id: 'noir', label: 'Noir B&W', brightness: 98, contrast: 128, saturate: 0, sepia: 0, blur: 0 },
    { id: 'fade', label: 'Matte Film', brightness: 108, contrast: 90, saturate: 85, sepia: 12, blur: 0 },
    { id: 'dream', label: 'Soft Glow', brightness: 108, contrast: 98, saturate: 125, sepia: 8, blur: 0.6 },
  ];

  const media = new Map();
  let clips = [];
  let selectedId = null;
  let playhead = 0;
  let playing = false;
  let lastFrameTs = 0;
  let pxPerSec = 84;
  let snapEnabled = true;
  let undoStack = [];
  let redoStack = [];
  let nextUid = 1;
  let audioCtx = null;
  let activeSynth = null;
  let exportCancelled = false;
  let deferredInstall = null;

  const $ = (id) => document.getElementById(id);
  const canvas = $('previewCanvas');
  const ctx = canvas.getContext('2d');
  const uid = (p) => `${p}_${nextUid++}`;
  const isMobile = () => window.innerWidth <= 820;

  /* ── PWA Service Worker & Install Prompt ─────────────────────── */
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstall = e;
    $('btnInstallPwa').hidden = false;
  });
  $('btnInstallPwa').addEventListener('click', async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    await deferredInstall.userChoice.catch(() => {});
    deferredInstall = null;
    $('btnInstallPwa').hidden = true;
  });

  /* ── Toast & Undo/Redo & Autosave ────────────────────────────── */
  const toastEl = $('toast');
  let toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2100);
  }

  function persistAutosave() {
    try {
      const serializable = clips.filter((c) => c.track !== 'video' || !media.get(c.mediaId)?.ephemeral);
      localStorage.setItem(SAVE_KEY, JSON.stringify({ name: $('projectName').value, aspectKey, clips: serializable }));
    } catch {}
  }

  function snapshotUndo() {
    undoStack.push(JSON.stringify(clips));
    if (undoStack.length > 50) undoStack.shift();
    redoStack = [];
    updateHistoryBtns();
    persistAutosave();
  }
  function updateHistoryBtns() {
    $('btnUndo').disabled = undoStack.length === 0;
    $('btnRedo').disabled = redoStack.length === 0;
  }

  function setAspect(key) {
    const dim = ASPECTS[key] || ASPECTS['16:9'];
    aspectKey = key;
    W = dim.w; H = dim.h;
    canvas.width = W; canvas.height = H;
    $('aspectSelect').value = key;
    $('resPill').textContent = `${W} × ${H} · ${FPS}fps`;
    renderPreview();
    persistAutosave();
  }

  function totalDuration() {
    const maxEnd = clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
    return Math.max(6, maxEnd);
  }
  function fmtTime(sec) {
    const s = Math.max(0, sec);
    const mm = Math.floor(s / 60);
    const ss = Math.floor(s % 60);
    const cs = Math.floor((s - Math.floor(s)) * 100);
    return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  /* ── Media Import ────────────────────────────────────────────── */
  function registerImage(name, url, duration = 4, ephemeral = false, fixedId = null) {
    const id = fixedId || uid('m');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => { renderPreview(); renderMediaBin(); renderLooks(); };
    img.src = url;
    media.set(id, { id, name, kind: 'image', url, el: img, duration, ephemeral });
    return id;
  }

  function registerVideo(name, url) {
    const id = uid('m');
    const vid = document.createElement('video');
    vid.src = url; vid.playsInline = true; vid.preload = 'auto';
    const entry = { id, name, kind: 'video', url, el: vid, duration: 6, ephemeral: true };
    vid.addEventListener('loadedmetadata', () => {
      if (isFinite(vid.duration) && vid.duration > 0) entry.duration = vid.duration;
      renderMediaBin(); renderTimeline();
    });
    media.set(id, entry);
    return id;
  }

  function registerAudio(name, url) {
    const id = uid('m');
    const aud = new Audio(url);
    aud.preload = 'auto';
    const entry = { id, name, kind: 'audio', url, el: aud, duration: 10, ephemeral: true };
    aud.addEventListener('loadedmetadata', () => {
      if (isFinite(aud.duration) && aud.duration > 0) entry.duration = aud.duration;
      renderMediaBin();
    });
    media.set(id, entry);
    return id;
  }

  function handleFiles(fileList) {
    for (const file of fileList) {
      const url = URL.createObjectURL(file);
      if (file.type.startsWith('image/')) addMediaClip(registerImage(file.name, url, 4, true));
      else if (file.type.startsWith('video/')) addMediaClip(registerVideo(file.name, url));
      else if (file.type.startsWith('audio/')) addMediaClip(registerAudio(file.name, url));
    }
    renderMediaBin();
    toast(`Imported ${fileList.length} file${fileList.length > 1 ? 's' : ''}`);
  }

  function addMediaClip(mediaId) {
    const m = media.get(mediaId);
    if (!m) return;
    snapshotUndo();
    const track = m.kind === 'audio' ? 'audio' : 'video';
    const end = clips.filter((c) => c.track === track).reduce((mx, c) => Math.max(mx, c.start + c.duration), 0);
    const clip = {
      id: uid('c'), track, mediaId, name: m.name,
      start: end, duration: Math.min(m.duration || 4, m.kind === 'image' ? 4 : m.duration || 6),
      offset: 0, scale: 1, opacity: 1, speed: 1, volume: 1,
      rotate: 0, flipX: false, transition: 'fade',
      brightness: 100, contrast: 100, saturate: 100, sepia: 0, blur: 0, vignette: 10,
      kenBurns: m.kind === 'image',
    };
    clips.push(clip);
    selectedId = clip.id;
    renderTimeline(); renderInspector(); renderPreview();
    if (isMobile()) closeDrawer();
  }

  function addTextClip(preset = 'title') {
    snapshotUndo();
    const defs = {
      title:   { text: 'COAST DIARIES', fontSize: 78, color: '#ffffff', bg: 'none', y: 50, duration: 4, bold: true },
      caption: { text: 'Every frame stays yours.', fontSize: 40, color: '#111111', bg: '#e4ff57', y: 82, duration: 3.5, bold: true },
      lower:   { text: 'Episode 01 — Shot on 4K', fontSize: 32, color: '#ffffff', bg: 'rgba(16,16,20,0.82)', y: 84, duration: 4, bold: false },
      cta:     { text: 'Follow for Part 2 →', fontSize: 44, color: '#e4ff57', bg: 'rgba(16,16,20,0.86)', y: 52, duration: 3, bold: true },
    };
    const d = defs[preset] || defs.title;
    const clip = { id: uid('c'), track: 'text', name: d.text, start: playhead, opacity: 1, ...d };
    clips.push(clip);
    selectedId = clip.id;
    renderTimeline(); renderInspector(); renderPreview();
    toast('Added text overlay');
    if (isMobile()) closeDrawer();
  }

  function addSynthClip() {
    snapshotUndo();
    const clip = {
      id: uid('c'), track: 'audio', mediaId: 'synth_pad',
      name: 'Golden Hour Pad (Synth)', start: 0, duration: Math.max(8, totalDuration()),
      offset: 0, volume: 0.4, opacity: 1,
    };
    clips.push(clip);
    selectedId = clip.id;
    renderTimeline(); renderInspector();
    toast('Added ambient synth bed');
    if (isMobile()) closeDrawer();
  }

  /* ── Demo Project ────────────────────────────────────────────── */
  function seedDemoMedia() {
    registerImage('coast_aerial.webp', './demo/hero.webp', 4, false, 'demo_hero');
    registerImage('tokyo_neon.webp', './demo/broll.webp', 4, false, 'demo_broll');
    registerImage('ridge_sunrise.webp', './demo/make-travel.webp', 4, false, 'demo_travel');
  }

  function loadDemo() {
    media.clear();
    seedDemoMedia();
    clips = [
      { id: uid('c'), track: 'video', mediaId: 'demo_hero', name: 'coast_aerial.webp', start: 0, duration: 4, offset: 0, scale: 1, opacity: 1, speed: 1, volume: 1, rotate: 0, flipX: false, transition: 'fade', brightness: 102, contrast: 110, saturate: 118, sepia: 4, blur: 0, vignette: 16, kenBurns: true },
      { id: uid('c'), track: 'video', mediaId: 'demo_broll', name: 'tokyo_neon.webp', start: 4, duration: 4, offset: 0, scale: 1, opacity: 1, speed: 1, volume: 1, rotate: 0, flipX: false, transition: 'zoom', brightness: 100, contrast: 116, saturate: 128, sepia: 0, blur: 0, vignette: 22, kenBurns: true },
      { id: uid('c'), track: 'video', mediaId: 'demo_travel', name: 'ridge_sunrise.webp', start: 8, duration: 4, offset: 0, scale: 1, opacity: 1, speed: 1, volume: 1, rotate: 0, flipX: false, transition: 'dip', brightness: 104, contrast: 108, saturate: 122, sepia: 10, blur: 0, vignette: 14, kenBurns: true },
      { id: uid('c'), track: 'text', name: 'COAST DIARIES', text: 'COAST DIARIES', fontSize: 78, color: '#ffffff', bg: 'none', y: 50, start: 0.3, duration: 3.4, offset: 0, opacity: 1, bold: true },
      { id: uid('c'), track: 'text', name: 'Free. Private. Zero Watermark.', text: 'Free. Private. Zero Watermark.', fontSize: 38, color: '#111111', bg: '#e4ff57', y: 82, start: 4.4, duration: 3.2, offset: 0, opacity: 1, bold: true },
      { id: uid('c'), track: 'audio', mediaId: 'synth_pad', name: 'Golden Hour Pad (Synth)', start: 0, duration: 12, offset: 0, volume: 0.36, opacity: 1 },
    ];
    undoStack = []; redoStack = [];
    updateHistoryBtns();
    playhead = 0.6;
    selectedId = clips[0].id;
    renderMediaBin(); renderLooks(); renderTimeline(); renderInspector(); renderPreview();
    persistAutosave();
  }

  /* ── Render Media Bin & Looks ────────────────────────────────── */
  function renderMediaBin() {
    const grid = $('mediaGrid');
    grid.innerHTML = '';
    for (const m of media.values()) {
      const card = document.createElement('div');
      card.className = 'media-card';
      if (m.kind === 'image') {
        card.innerHTML = `<img class="media-thumb" src="${m.url}" alt=""><div class="media-meta"><strong>${m.name}</strong><span>IMG · ${m.duration.toFixed(1)}s</span></div>`;
      } else if (m.kind === 'video') {
        card.innerHTML = `<div class="media-thumb" style="display:grid;place-items:center;color:#3ec3d5;font-family:var(--mono);font-size:11px;">VIDEO</div><div class="media-meta"><strong>${m.name}</strong><span>VID · ${m.duration.toFixed(1)}s</span></div>`;
      } else {
        card.innerHTML = `<div class="media-thumb" style="display:grid;place-items:center;color:#5e9bff;font-family:var(--mono);font-size:11px;">AUDIO</div><div class="media-meta"><strong>${m.name}</strong><span>AUD · ${m.duration.toFixed(1)}s</span></div>`;
      }
      card.addEventListener('click', () => addMediaClip(m.id));
      grid.appendChild(card);
    }
  }

  function renderLooks() {
    const grid = $('looksGrid');
    const firstImg = [...media.values()].find((m) => m.kind === 'image')?.url || './demo/hero.webp';
    grid.innerHTML = LOOKS.map((l) => `
      <button type="button" class="look-card" data-look="${l.id}">
        <img src="${firstImg}" alt="${l.label}" style="filter:brightness(${l.brightness}%) contrast(${l.contrast}%) saturate(${l.saturate}%) sepia(${l.sepia}%) blur(${l.blur}px)">
        <span>${l.label}</span>
      </button>
    `).join('');
    grid.querySelectorAll('[data-look]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lk = LOOKS.find((x) => x.id === btn.dataset.look);
        const target = clips.find((c) => c.id === selectedId && c.track === 'video') || clips.find((c) => c.track === 'video');
        if (!target || !lk) { toast('Add a video or photo first'); return; }
        snapshotUndo();
        Object.assign(target, { brightness: lk.brightness, contrast: lk.contrast, saturate: lk.saturate, sepia: lk.sepia, blur: lk.blur });
        selectedId = target.id;
        renderInspector(); renderPreview();
        toast(`Applied ${lk.label}`);
      });
    });
  }

  /* ── Canvas Compositor (Transitions, Rotate, Flip, Scale, Looks) ─ */
  function drawFrameAt(t, targetCtx, w = W, h = H, syncVideo = true) {
    targetCtx.save();
    targetCtx.fillStyle = '#050507';
    targetCtx.fillRect(0, 0, w, h);

    const activeV = clips.filter((c) => c.track === 'video' && t >= c.start && t < c.start + c.duration);
    for (const c of activeV) {
      const m = media.get(c.mediaId);
      if (!m) continue;
      const elapsed = t - c.start;
      const remain = (c.start + c.duration) - t;
      const localT = elapsed * (c.speed || 1) + (c.offset || 0);
      const prog = Math.min(1, Math.max(0, elapsed / Math.max(0.01, c.duration)));
      let alpha = c.opacity ?? 1;
      let trZoom = 1;
      const trLen = Math.min(0.45, c.duration * 0.25);

      if (c.transition === 'fade') {
        alpha *= Math.min(1, elapsed / trLen) * Math.min(1, remain / trLen);
      } else if (c.transition === 'dip') {
        alpha *= Math.min(1, elapsed / trLen);
      } else if (c.transition === 'zoom') {
        if (elapsed < trLen) trZoom = 1 + (1 - elapsed / trLen) * 0.14;
      }

      const kbZoom = c.kenBurns ? 1 + prog * 0.055 : 1;
      const scale = (c.scale || 1) * kbZoom * trZoom;

      targetCtx.save();
      targetCtx.globalAlpha = Math.max(0, Math.min(1, alpha));
      targetCtx.filter = `brightness(${c.brightness ?? 100}%) contrast(${c.contrast ?? 100}%) saturate(${c.saturate ?? 100}%) sepia(${c.sepia ?? 0}%) blur(${c.blur ?? 0}px)`;
      targetCtx.translate(w / 2, h / 2);
      if (c.rotate) targetCtx.rotate((c.rotate * Math.PI) / 180);
      if (c.flipX) targetCtx.scale(-1, 1);

      if (m.kind === 'image' && m.el.complete && m.el.naturalWidth > 0) {
        drawCoverCentered(targetCtx, m.el, m.el.naturalWidth, m.el.naturalHeight, w, h, scale);
      } else if (m.kind === 'video') {
        if (syncVideo && Math.abs(m.el.currentTime - localT) > 0.12 && !playing) {
          try { m.el.currentTime = Math.min(m.duration - 0.02, Math.max(0, localT)); } catch {}
        }
        if (m.el.readyState >= 2) {
          drawCoverCentered(targetCtx, m.el, m.el.videoWidth, m.el.videoHeight, w, h, scale);
        }
      }
      targetCtx.restore();

      if (c.vignette > 0) {
        const g = targetCtx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.max(w, h) * 0.72);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, `rgba(0,0,0,${(c.vignette / 100) * 0.82})`);
        targetCtx.fillStyle = g;
        targetCtx.fillRect(0, 0, w, h);
      }
    }

    const activeT = clips.filter((c) => c.track === 'text' && t >= c.start && t < c.start + c.duration);
    for (const c of activeT) {
      const fadeIn = Math.min(1, (t - c.start) / 0.2);
      const fadeOut = Math.min(1, (c.start + c.duration - t) / 0.2);
      targetCtx.save();
      targetCtx.globalAlpha = (c.opacity ?? 1) * Math.min(fadeIn, fadeOut);
      const scaleFactor = Math.min(w, h) / 720;
      const fs = (c.fontSize || 48) * scaleFactor;
      targetCtx.font = `${c.bold ? '700' : '500'} ${fs}px "Space Grotesk", Inter, sans-serif`;
      targetCtx.textAlign = 'center';
      targetCtx.textBaseline = 'middle';
      const y = ((c.y ?? 50) / 100) * h;
      const metrics = targetCtx.measureText(c.text || '');
      const padX = fs * 0.42, padY = fs * 0.28;
      if (c.bg && c.bg !== 'none') {
        targetCtx.fillStyle = c.bg;
        roundRect(targetCtx, w / 2 - metrics.width / 2 - padX, y - fs / 2 - padY, metrics.width + padX * 2, fs + padY * 2, fs * 0.24);
        targetCtx.fill();
      } else {
        targetCtx.shadowColor = 'rgba(0,0,0,0.68)';
        targetCtx.shadowBlur = fs * 0.26;
      }
      targetCtx.fillStyle = c.color || '#ffffff';
      targetCtx.fillText(c.text || '', w / 2, y);
      targetCtx.restore();
    }
    targetCtx.restore();
  }

  function drawCoverCentered(c, el, iw, ih, w, h, scale) {
    const r = Math.max(w / iw, h / ih) * scale;
    const dw = iw * r, dh = ih * r;
    c.drawImage(el, -dw / 2, -dh / 2, dw, dh);
  }
  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  function renderPreview() {
    $('canvasEmpty').hidden = clips.some((c) => c.track === 'video');
    drawFrameAt(playhead, ctx, W, H, true);
    $('timecode').textContent = `${fmtTime(playhead)} / ${fmtTime(totalDuration())}`;
    $('tlPlayhead').style.left = `${playhead * pxPerSec}px`;
  }

  /* ── Audio Engine (Live + Export Muxing) ─────────────────────── */
  function ensureAudioCtx() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function startSynth(destNode, vol = 0.35) {
    stopSynth();
    const ac = ensureAudioCtx();
    const master = ac.createGain();
    master.gain.setValueAtTime(0.001, ac.currentTime);
    master.gain.exponentialRampToValueAtTime(Math.max(0.01, vol * 0.24), ac.currentTime + 0.55);
    const filter = ac.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 680;
    const freqs = [174.61, 220.0, 261.63, 329.63];
    const oscs = freqs.map((f, i) => {
      const o = ac.createOscillator();
      o.type = i % 2 === 0 ? 'sine' : 'triangle';
      o.frequency.value = f;
      o.detune.value = (i - 1.5) * 6;
      o.connect(filter);
      o.start();
      return o;
    });
    filter.connect(master);
    master.connect(destNode || ac.destination);
    activeSynth = { oscs, master };
  }
  function stopSynth() {
    if (!activeSynth) return;
    try { activeSynth.oscs.forEach((o) => o.stop()); activeSynth.master.disconnect(); } catch {}
    activeSynth = null;
  }

  function syncMediaPlayback(run) {
    for (const m of media.values()) {
      if (m.kind === 'video' || m.kind === 'audio') {
        const clip = clips.find((c) => c.mediaId === m.id && playhead >= c.start && playhead < c.start + c.duration);
        if (run && clip) {
          const targetT = (playhead - clip.start) * (clip.speed || 1) + (clip.offset || 0);
          if (Math.abs(m.el.currentTime - targetT) > 0.2) try { m.el.currentTime = targetT; } catch {}
          m.el.playbackRate = clip.speed || 1;
          m.el.volume = Math.min(1, Math.max(0, clip.volume ?? 1));
          if (m.el.paused) m.el.play().catch(() => {});
        } else {
          if (!m.el.paused) m.el.pause();
        }
      }
    }
    const synthClip = clips.find((c) => c.mediaId === 'synth_pad' && playhead >= c.start && playhead < c.start + c.duration);
    if (run && synthClip) {
      if (!activeSynth) startSynth(null, synthClip.volume ?? 0.35);
    } else stopSynth();
  }

  function setPlaying(next) {
    playing = next;
    $('btnPlay').innerHTML = playing
      ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>'
      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
    if (playing) {
      if (playhead >= totalDuration() - 0.05) playhead = 0;
      lastFrameTs = 0;
      syncMediaPlayback(true);
      requestAnimationFrame(tick);
    } else syncMediaPlayback(false);
  }
  function tick(ts) {
    if (!playing) return;
    if (!lastFrameTs) lastFrameTs = ts;
    playhead += (ts - lastFrameTs) / 1000;
    lastFrameTs = ts;
    if (playhead >= totalDuration()) { playhead = 0; setPlaying(false); }
    syncMediaPlayback(playing);
    renderPreview();
    if (playing) requestAnimationFrame(tick);
  }

  /* ── Timeline Render & Touch Drag/Trim ───────────────────────── */
  function waveHtml(duration) {
    const count = Math.max(10, Math.min(64, Math.floor(duration * 4.5)));
    let out = '<div class="clip-wave" aria-hidden="true">';
    for (let i = 0; i < count; i++) {
      const h = Math.round(22 + Math.abs(Math.sin(i * 0.55) * 52 + Math.cos(i * 1.2) * 22));
      out += `<i style="height:${Math.min(92, h)}%"></i>`;
    }
    return out + '</div>';
  }

  function renderTimeline() {
    const dur = totalDuration() + 4;
    const width = Math.max($('tlScroll').clientWidth, Math.ceil(dur * pxPerSec));
    $('tlCanvas').style.width = `${width}px`;

    const ruler = $('tlRuler');
    ruler.innerHTML = '';
    for (let s = 0; s <= Math.ceil(dur); s++) {
      const t = document.createElement('div');
      t.className = `ruler-tick ${s % 2 === 0 ? 'major' : ''}`;
      t.style.left = `${s * pxPerSec}px`;
      ruler.appendChild(t);
      if (s % 2 === 0) {
        const lbl = document.createElement('span');
        lbl.className = 'ruler-lbl'; lbl.style.left = `${s * pxPerSec}px`;
        lbl.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
        ruler.appendChild(lbl);
      }
    }

    ['text', 'video', 'audio'].forEach((t) => { $(`track-${t}`).innerHTML = ''; });
    for (const c of clips) {
      const lane = $(`track-${c.track}`);
      if (!lane) continue;
      const el = document.createElement('div');
      el.className = `tl-clip ${c.track} ${c.id === selectedId ? 'selected' : ''}`;
      el.style.left = `${c.start * pxPerSec}px`;
      el.style.width = `${Math.max(26, c.duration * pxPerSec)}px`;
      const m = media.get(c.mediaId);
      if (m?.kind === 'image') el.style.backgroundImage = `url(${m.url})`;
      el.innerHTML = `${c.track === 'audio' ? waveHtml(c.duration) : ''}<div class="trim-handle left"></div><span class="clip-label">${c.name || c.text}</span><div class="trim-handle right"></div>`;
      el.addEventListener('pointerdown', (e) => onClipPointerDown(e, c));
      lane.appendChild(el);
    }
    $('tlPlayhead').style.left = `${playhead * pxPerSec}px`;
  }

  function snapTime(t, ignoreId) {
    if (!snapEnabled) return Math.max(0, t);
    const pts = [0, playhead];
    for (const c of clips) { if (c.id !== ignoreId) pts.push(c.start, c.start + c.duration); }
    for (const p of pts) { if (Math.abs(t - p) < 0.16) return Math.max(0, p); }
    return Math.max(0, t);
  }

  function onClipPointerDown(e, clip) {
    e.stopPropagation();
    selectedId = clip.id;
    renderInspector();
    const isLeft = e.target.classList.contains('left');
    const isRight = e.target.classList.contains('right');
    const startX = e.clientX;
    const origStart = clip.start, origDur = clip.duration, origOff = clip.offset || 0;
    snapshotUndo();
    renderTimeline();

    const move = (ev) => {
      const dx = (ev.clientX - startX) / pxPerSec;
      if (isLeft) {
        const nextStart = Math.min(origStart + origDur - 0.3, Math.max(0, snapTime(origStart + dx, clip.id)));
        const delta = nextStart - origStart;
        clip.start = nextStart; clip.duration = Math.max(0.3, origDur - delta); clip.offset = Math.max(0, origOff + delta);
      } else if (isRight) {
        clip.duration = Math.max(0.3, origDur + dx);
      } else {
        clip.start = snapTime(origStart + dx, clip.id);
      }
      renderTimeline(); renderPreview();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      persistAutosave(); renderInspector();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  $('tlRuler').addEventListener('pointerdown', (e) => {
    const scrub = (ev) => {
      const rect = $('tlCanvas').getBoundingClientRect();
      playhead = Math.max(0, Math.min(totalDuration(), (ev.clientX - rect.left) / pxPerSec));
      renderPreview();
    };
    scrub(e);
    const up = () => { window.removeEventListener('pointermove', scrub); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', scrub);
    window.addEventListener('pointerup', up);
  });

  /* ── Synced Desktop + Mobile Inspector ───────────────────────── */
  function buildInspectorHtml(c) {
    if (!c) {
      return `<div class="insp-group"><h4>Canvas</h4>
        <div class="ctrl-row"><span>Aspect</span><b>${aspectKey} (${W}×${H})</b></div>
        <div class="ctrl-row"><span>Frame rate</span><b>${FPS} fps</b></div>
        <div class="ctrl-row"><span>Duration</span><b>${fmtTime(totalDuration())}</b></div>
        <div class="ctrl-row"><span>Clips</span><b>${clips.length}</b></div></div>
        <p class="hint">Tap any clip on the timeline to edit color, transitions, rotate, flip, speed, volume, or text.</p>`;
    }
    const slider = (key, label, min, max, step = 1, unit = '') => `
      <label class="ctrl"><div class="ctrl-row"><span>${label}</span><b data-val="${key}">${c[key]}${unit}</b></div>
      <input type="range" data-k="${key}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${c[key]}"></label>`;

    if (c.track === 'video') {
      return `<div class="insp-group"><h4>Transform &amp; Transition</h4>
        <label class="ctrl"><div class="ctrl-row"><span>Transition</span></div>
          <select data-k="transition">
            <option value="none" ${c.transition === 'none' ? 'selected' : ''}>None</option>
            <option value="fade" ${c.transition === 'fade' ? 'selected' : ''}>Crossfade</option>
            <option value="dip" ${c.transition === 'dip' ? 'selected' : ''}>Fade In</option>
            <option value="zoom" ${c.transition === 'zoom' ? 'selected' : ''}>Zoom In</option>
          </select>
        </label>
        <div class="toggle-row">
          <button type="button" data-act="rotate">Rotate 90° (${c.rotate || 0}°)</button>
          <button type="button" data-act="flip" class="${c.flipX ? 'active' : ''}">Flip H</button>
        </div>
        ${slider('duration', 'Duration', 0.4, 30, 0.1, 's')}
        ${slider('scale', 'Zoom', 0.6, 2.2, 0.02, '×')}
        ${slider('speed', 'Speed', 0.5, 2.5, 0.1, '×')}
        ${slider('opacity', 'Opacity', 0.1, 1, 0.05, '')}
      </div>
      <div class="insp-group"><h4>Color Grade</h4>
        ${slider('brightness', 'Exposure', 50, 160, 1, '%')}
        ${slider('contrast', 'Contrast', 50, 180, 1, '%')}
        ${slider('saturate', 'Saturation', 0, 220, 1, '%')}
        ${slider('sepia', 'Warmth', 0, 100, 1, '%')}
        ${slider('vignette', 'Vignette', 0, 100, 1, '%')}
        ${slider('blur', 'Soft Blur', 0, 8, 0.2, 'px')}
      </div>`;
    }
    if (c.track === 'text') {
      return `<div class="insp-group"><h4>Text Style</h4>
        <label class="ctrl"><div class="ctrl-row"><span>Text</span></div>
          <input type="text" data-k="text" value="${(c.text || '').replace(/"/g, '&quot;')}">
        </label>
        ${slider('fontSize', 'Size', 20, 120, 1, 'px')}
        ${slider('y', 'Vertical Pos', 12, 92, 1, '%')}
        ${slider('duration', 'Duration', 0.5, 20, 0.1, 's')}
        <label class="ctrl"><div class="ctrl-row"><span>Color</span></div><input type="color" data-k="color" value="${c.color || '#ffffff'}"></label>
        <label class="ctrl"><div class="ctrl-row"><span>Background</span></div>
          <select data-k="bg">
            <option value="none" ${c.bg === 'none' ? 'selected' : ''}>None (shadow)</option>
            <option value="#e4ff57" ${c.bg === '#e4ff57' ? 'selected' : ''}>Electric Lime</option>
            <option value="rgba(16,16,20,0.82)" ${c.bg === 'rgba(16,16,20,0.82)' ? 'selected' : ''}>Dark Glass</option>
            <option value="#ffffff" ${c.bg === '#ffffff' ? 'selected' : ''}>Clean White</option>
          </select>
        </label>
      </div>`;
    }
    return `<div class="insp-group"><h4>Audio</h4>
      ${slider('volume', 'Volume', 0, 1, 0.05, '')}
      ${slider('duration', 'Duration', 0.5, 60, 0.1, 's')}
    </div>`;
  }

  function wireInspector(container, c) {
    if (!c) return;
    container.querySelectorAll('[data-k]').forEach((inp) => {
      const ev = ['range', 'text', 'color'].includes(inp.type) ? 'input' : 'change';
      inp.addEventListener(ev, () => {
        const k = inp.dataset.k;
        const val = inp.type === 'range' ? parseFloat(inp.value) : inp.value;
        c[k] = val;
        if (k === 'text') c.name = val || 'Text';
        const lbl = container.querySelector(`[data-val="${k}"]`);
        if (lbl) lbl.textContent = `${val}${inp.dataset.unit || ''}`;
        if (k === 'duration' || k === 'text') renderTimeline();
        renderPreview();
        persistAutosave();
      });
    });
    container.querySelectorAll('[data-act="rotate"]').forEach((b) => b.addEventListener('click', () => {
      snapshotUndo(); c.rotate = ((c.rotate || 0) + 90) % 360; renderInspector(); renderPreview();
    }));
    container.querySelectorAll('[data-act="flip"]').forEach((b) => b.addEventListener('click', () => {
      snapshotUndo(); c.flipX = !c.flipX; renderInspector(); renderPreview();
    }));
  }

  function renderInspector() {
    const c = clips.find((x) => x.id === selectedId);
    const label = !c ? 'Project Settings' : c.track === 'text' ? 'Text Style' : c.track === 'audio' ? 'Audio' : 'Clip Edit';
    $('inspTitle').textContent = label;
    $('mobileInspTitle').textContent = label;
    $('btnDelClip').hidden = !c;
    $('btnMobileDel').hidden = !c;
    const html = buildInspectorHtml(c);
    $('inspBody').innerHTML = html;
    $('mobileInspMount').innerHTML = html;
    wireInspector($('inspBody'), c);
    wireInspector($('mobileInspMount'), c);
  }

  /* ── Editing Actions ─────────────────────────────────────────── */
  function splitSelected() {
    const c = clips.find((x) => x.id === selectedId) || clips.find((x) => x.track === 'video' && playhead > x.start + 0.2 && playhead < x.start + x.duration - 0.2);
    if (!c || playhead <= c.start + 0.2 || playhead >= c.start + c.duration - 0.2) {
      toast('Move playhead inside a clip'); return;
    }
    snapshotUndo();
    const cut = playhead - c.start;
    const second = { ...c, id: uid('c'), start: playhead, duration: c.duration - cut, offset: (c.offset || 0) + cut };
    c.duration = cut;
    clips.push(second);
    selectedId = second.id;
    renderTimeline(); renderInspector(); toast('Split clip');
  }

  function deleteSelected() {
    if (!selectedId) return;
    snapshotUndo();
    clips = clips.filter((c) => c.id !== selectedId);
    selectedId = null;
    renderTimeline(); renderInspector(); renderPreview(); toast('Deleted clip');
  }

  function duplicateSelected() {
    const c = clips.find((x) => x.id === selectedId);
    if (!c) return;
    snapshotUndo();
    const copy = { ...c, id: uid('c'), start: c.start + c.duration + 0.05 };
    clips.push(copy); selectedId = copy.id;
    renderTimeline(); renderInspector(); toast('Duplicated clip');
  }

  function closeGaps() {
    snapshotUndo();
    const vids = clips.filter((c) => c.track === 'video').sort((a, b) => a.start - b.start);
    let cursor = 0;
    for (const v of vids) { v.start = cursor; cursor += v.duration; }
    renderTimeline(); renderPreview(); toast('Trimmed all gaps');
  }

  /* ── Quick Edit Assistant ────────────────────────────────────── */
  function runAiCommand(raw) {
    const cmd = raw.trim().toLowerCase();
    if (!cmd) return;
    const chat = $('aiChat');
    chat.innerHTML += `<div class="ai-msg you">${raw}</div>`;
    let reply = 'Try: “9:16 reels”, “vivid”, “noir”, “fade transition”, “add caption”, “split”, or “close gaps”.';
    const v = clips.find((c) => c.id === selectedId && c.track === 'video') || clips.find((c) => c.track === 'video');
    if (cmd.includes('9:16') || cmd.includes('reel') || cmd.includes('short') || cmd.includes('tiktok')) {
      setAspect('9:16'); reply = 'Switched canvas & export to 9:16 vertical Reels/Shorts (720×1280).';
    } else if (cmd.includes('16:9')) {
      setAspect('16:9'); reply = 'Switched canvas to 16:9 widescreen (1280×720).';
    } else if (cmd.includes('vivid') && v) {
      snapshotUndo(); Object.assign(v, LOOKS[1]); reply = `Applied Vivid look to ${v.name}.`;
    } else if ((cmd.includes('noir') || cmd.includes('black')) && v) {
      snapshotUndo(); Object.assign(v, LOOKS[3]); reply = `Switched ${v.name} to Noir B&W.`;
    } else if (cmd.includes('fade') && v) {
      snapshotUndo(); v.transition = 'fade'; reply = `Added Crossfade transition to ${v.name}.`;
    } else if (cmd.includes('title')) {
      addTextClip('title'); reply = 'Added centered title at playhead.';
    } else if (cmd.includes('caption')) {
      addTextClip('caption'); reply = 'Added highlight caption pill at playhead.';
    } else if (cmd.includes('split')) {
      splitSelected(); reply = `Split attempt at ${fmtTime(playhead)}.`;
    } else if (cmd.includes('gap') || cmd.includes('close')) {
      closeGaps(); reply = 'Closed empty gaps on Video track.';
    }
    chat.innerHTML += `<div class="ai-msg bot">${reply}</div>`;
    chat.scrollTop = chat.scrollHeight;
    renderInspector(); renderPreview();
  }

  /* ── Real WebM Export with Muxed Web Audio ───────────────────── */
  async function exportWebM() {
    if (typeof MediaRecorder === 'undefined') {
      toast('Export requires a modern browser (Chrome, Edge, Firefox, Safari 17+)'); return;
    }
    setPlaying(false);
    exportCancelled = false;
    const dur = totalDuration();
    $('exportModal').hidden = false;
    $('exportFill').style.width = '0%';
    $('exportPct').textContent = '0%';

    const off = document.createElement('canvas');
    off.width = W; off.height = H;
    const octx = off.getContext('2d');
    const vStream = off.captureStream(FPS);

    // Mux synthesized ambient pad if present
    let dest = null;
    const hasSynth = clips.some((c) => c.mediaId === 'synth_pad');
    if (hasSynth) {
      try {
        const ac = ensureAudioCtx();
        dest = ac.createMediaStreamDestination();
        const sc = clips.find((c) => c.mediaId === 'synth_pad');
        startSynth(dest, sc?.volume ?? 0.35);
      } catch {}
    }
    const combined = new MediaStream([
      ...vStream.getVideoTracks(),
      ...(dest ? dest.stream.getAudioTracks() : []),
    ]);

    const preferred = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
    const mime = preferred.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const recorder = mime ? new MediaRecorder(combined, { mimeType: mime, videoBitsPerSecond: 3_500_000 }) : new MediaRecorder(combined);
    const ext = mime.includes('mp4') ? 'mp4' : 'webm';
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    recorder.onstop = () => {
      stopSynth();
      if (exportCancelled) { $('exportModal').hidden = true; toast('Export cancelled'); return; }
      const blob = new Blob(chunks, { type: mime || 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${($('projectName').value || 'framecut').replace(/\s+/g, '-').toLowerCase()}-${aspectKey.replace(':', 'x')}.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 6000);
      $('exportModal').hidden = true;
      toast(`Exported ${(blob.size / 1024 / 1024).toFixed(2)} MB .${ext}!`);
    };

    recorder.start();
    const startWall = performance.now();
    const step = () => {
      if (exportCancelled) { recorder.stop(); return; }
      const t = Math.min(dur, (performance.now() - startWall) / 1000);
      drawFrameAt(t, octx, W, H, true);
      const pct = Math.min(100, Math.round((t / dur) * 100));
      $('exportFill').style.width = `${pct}%`;
      $('exportPct').textContent = `${pct}%`;
      if (t >= dur) setTimeout(() => recorder.stop(), 180);
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* ── Drawer Controls (Mobile Sheet) ──────────────────────────── */
  const drawer = $('drawer');
  function closeDrawer() { drawer.classList.remove('open'); }
  document.querySelectorAll('.rail-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = `panel-${btn.dataset.panel}`;
      const alreadyActive = btn.classList.contains('active') && drawer.classList.contains('open');
      document.querySelectorAll('.rail-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.panel-view').forEach((p) => p.classList.toggle('active', p.id === targetId));
      if (isMobile()) {
        if (alreadyActive) closeDrawer();
        else drawer.classList.add('open');
      }
    });
  });
  $('btnCloseDrawer').addEventListener('click', closeDrawer);

  /* ── Event Wiring ────────────────────────────────────────────── */
  $('aspectSelect').addEventListener('change', (e) => setAspect(e.target.value));
  $('fileInput').addEventListener('change', (e) => { handleFiles(e.target.files); e.target.value = ''; });
  $('audioOnlyInput').addEventListener('change', (e) => { handleFiles(e.target.files); e.target.value = ''; });

  const dz = $('dropZone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('over'); if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); });

  document.querySelectorAll('[data-add-text]').forEach((b) => b.addEventListener('click', () => addTextClip(b.dataset.addText)));
  $('btnAddSynth').addEventListener('click', addSynthClip);
  $('btnPlay').addEventListener('click', () => setPlaying(!playing));
  $('btnPrev').addEventListener('click', () => { playhead = 0; renderPreview(); });
  $('btnNext').addEventListener('click', () => { playhead = totalDuration(); renderPreview(); });
  $('btnSplit').addEventListener('click', splitSelected);
  $('btnDelete').addEventListener('click', deleteSelected);
  $('btnDelClip').addEventListener('click', deleteSelected);
  $('btnMobileDel').addEventListener('click', deleteSelected);
  $('btnDuplicate').addEventListener('click', duplicateSelected);
  $('btnCloseGaps').addEventListener('click', closeGaps);
  $('btnSnap').addEventListener('click', () => { snapEnabled = !snapEnabled; $('btnSnap').classList.toggle('active', snapEnabled); });
  $('tlZoom').addEventListener('input', (e) => { pxPerSec = parseInt(e.target.value, 10); renderTimeline(); });
  $('btnExport').addEventListener('click', exportWebM);
  $('btnCancelExport').addEventListener('click', () => { exportCancelled = true; });
  $('btnLoadDemo').addEventListener('click', () => { setPlaying(false); loadDemo(); toast('Demo loaded'); });
  $('btnMobileDemo').addEventListener('click', () => { setPlaying(false); loadDemo(); closeDrawer(); toast('Demo loaded'); });

  const saveProjectJson = () => {
    const blob = new Blob([JSON.stringify({ name: $('projectName').value, aspectKey, clips }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${($('projectName').value || 'project').toLowerCase().replace(/\s+/g, '-')}.fcut.json`;
    a.click(); toast('Saved .fcut.json');
  };
  $('btnSaveJson').addEventListener('click', saveProjectJson);
  $('btnMobileSave').addEventListener('click', saveProjectJson);

  $('loadJsonInput').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (Array.isArray(data.clips)) {
        snapshotUndo();
        clips = data.clips;
        if (data.name) $('projectName').value = data.name;
        if (data.aspectKey) setAspect(data.aspectKey);
        selectedId = clips[0]?.id || null;
        renderTimeline(); renderInspector(); renderPreview();
        toast('Opened project');
      }
    } catch { toast('Invalid project file'); }
    e.target.value = '';
  });

  $('btnSnapshot').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `framecut-${Math.round(playhead * 100)}.png`;
    a.click(); toast('Saved PNG snapshot');
  });

  $('btnUndo').addEventListener('click', () => {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify(clips));
    clips = JSON.parse(undoStack.pop());
    updateHistoryBtns(); renderTimeline(); renderInspector(); renderPreview(); persistAutosave(); toast('Undid');
  });
  $('btnRedo').addEventListener('click', () => {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify(clips));
    clips = JSON.parse(redoStack.pop());
    updateHistoryBtns(); renderTimeline(); renderInspector(); renderPreview(); persistAutosave(); toast('Redid');
  });

  $('aiForm').addEventListener('submit', (e) => { e.preventDefault(); runAiCommand($('aiInput').value); $('aiInput').value = ''; });
  document.querySelectorAll('[data-ai-cmd]').forEach((b) => b.addEventListener('click', () => runAiCommand(b.dataset.aiCmd)));
  $('projectName').addEventListener('change', persistAutosave);

  window.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
    else if (e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey) splitSelected();
    else if (e.key.toLowerCase() === 'd' && !e.ctrlKey && !e.metaKey) duplicateSelected();
    else if (e.key === 'Delete' || e.key === 'Backspace') deleteSelected();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $('btnUndo').click(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); $('btnRedo').click(); }
  });

  window.addEventListener('resize', renderTimeline);

  // Restore autosave if valid demo clips exist, else load demo
  seedDemoMedia();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      if (Array.isArray(saved.clips) && saved.clips.length) {
        clips = saved.clips;
        if (saved.name) $('projectName').value = saved.name;
        if (saved.aspectKey) setAspect(saved.aspectKey);
        selectedId = clips[0]?.id || null;
        renderMediaBin(); renderLooks(); renderTimeline(); renderInspector(); renderPreview();
        return;
      }
    }
  } catch {}
  loadDemo();
})();
