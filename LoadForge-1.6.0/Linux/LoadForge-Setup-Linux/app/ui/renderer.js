// `api` is provided by preload.js.
const $ = (id) => document.getElementById(id);

const state = {
  kind: 'video', info: null, url: '', parts: [], active: 0, trimming: false, request: 0, sources: [],
  browser: '', settings: {}, retry: null, err: null, errQueue: [], jobs: [], selected: new Set(),
  lastOffered: '', filmSrc: '', offer: null, ov: new Map(), plBoxes: new Map(), upd: { phase: 'idle' }, updHidden: '',
};
const AUDIO = ['mp3', 'm4a', 'wav'];

// A file size people can read: 812 KB, 14 MB, 1.2 GB.
function humanSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1048576) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1073741824) return `${Math.round(bytes / 1048576)} MB`;
  return `${(bytes / 1073741824).toFixed(1)} GB`;
}

// ---------- icons ----------
const ICONS = {
  pause: '<rect x="6.5" y="5" width="3.5" height="14" rx="1"/><rect x="14" y="5" width="3.5" height="14" rx="1"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',
  stop: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  retry: '<path d="M20 12a8 8 0 1 1-2.34-5.66M20 4.5v5h-5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  again: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.6v.2"/>',
  grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3.2"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  update: '<path d="M12 16V5m0 0-4.5 4.5M12 5l4.5 4.5"/><path d="M5 19h14"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  warn: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17.3v.2"/>',
  film: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M3.5 9h17M3.5 15h17M8 5v4M16 5v4M8 15v4M16 15v4"/>',
  note: '<path d="M9 17V6l10-2v11"/><circle cx="6.5" cy="17" r="2.5"/><circle cx="16.5" cy="15" r="2.5"/>',
  clipforge: '<circle cx="6" cy="7" r="2.6"/><circle cx="6" cy="17" r="2.6"/><path d="M8.2 8.4 20 17M8.2 15.6 20 7"/>',
  link: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
};
function svgIcon(name) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('class', 'ico');
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = ICONS[name] || '';
  return el;
}
// A small round button with only an icon; the label shows as a tooltip and is read out by screen readers.
function ibtn(name, label, fn, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `ibtn ${cls}`.trim();
  b.title = label;
  b.setAttribute('aria-label', label);
  b.append(svgIcon(name));
  b.onclick = (e) => { e.stopPropagation(); fn(e); };
  return b;
}
function setIcon(el, name) { el.replaceChildren(svgIcon(name)); }

const fmt = (s) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = (s % 60).toFixed(1).padStart(4, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const clock = (s) => {
  const t = Math.round(s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const parse = (text) => {
  const bits = text.trim().split(':');
  if (bits.length > 3 || bits.some((b) => !/^\d+(\.\d+)?$/.test(b))) return NaN;
  return bits.reduce((acc, n) => acc * 60 + Number(n), 0);
};
let names;
const langName = (code) => {
  const base = code.replace(/-orig$/, '');
  try { names ||= new Intl.DisplayNames(['en'], { type: 'language' }); return names.of(base) || base; } catch { return base; }
};

// The theme is chosen by the app: dark, light, or whatever the computer uses.
const lightQuery = window.matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const choice = state.settings.theme || 'dark';
  const light = choice === 'light' || (choice === 'system' && lightQuery.matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
}
lightQuery.addEventListener('change', applyTheme);

// idle: only the link bar. loading: looking up the video. ready: everything else appears.
function setPhase(phase) {
  document.body.className = phase;
  $('loading').hidden = phase !== 'loading';
  $('reveal').hidden = phase !== 'ready';
  $('load').disabled = phase === 'loading';
}

// ---------- small messages ----------
function toast(text, { action, onAction, sticky = false, onDismiss, kind = '' } = {}) {
  const el = document.createElement('div');
  el.className = `toast${kind ? ` ${kind}` : ''}`;
  if (kind) {
    const ic = document.createElement('span');
    ic.className = 't-ico';
    ic.append(svgIcon({ ok: 'check', bad: 'warn', info: 'info' }[kind] || 'info'));
    el.append(ic);
  }
  const msg = document.createElement('span');
  msg.className = 'msg';
  msg.textContent = text;
  el.append(msg);
  const close = () => el.remove();
  if (action) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'link'; b.textContent = action;
    b.onclick = () => { close(); if (onAction) onAction(); };
    el.append(b);
  }
  if (sticky) {
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Dismiss');
    x.onclick = () => { close(); if (onDismiss) onDismiss(); };
    el.append(x);
  } else setTimeout(close, 4500);
  while ($('toasts').children.length >= 3) $('toasts').firstChild.remove();
  $('toasts').append(el);
  return { close };
}

// ---------- error popups (shown one after another) ----------
function presentError(error, retry) {
  state.retry = retry || null;
  state.err = error;
  $('errTitle').textContent = error.title;
  $('errMsg').textContent = error.message;
  $('errRaw').textContent = error.detail || '';
  $('errDetails').hidden = !error.detail;
  $('errDetails').open = !!error.open;
  $('errCopy').textContent = 'Copy details';
  $('errBrowserRow').hidden = !error.signin;
  $('errBrowser').value = state.browser;
  $('errUpdate').hidden = !error.update;
  $('errRetry').hidden = !retry;
  $('error').showModal();
}
function showError(error, retry) {
  if ($('error').open) state.errQueue.push([error, retry]);
  else presentError(error, retry);
}
const oops = (title, message) => showError({ title, message });
$('error').addEventListener('close', () => {
  const next = state.errQueue.shift();
  if (next) presentError(...next);
});
$('errClose').onclick = () => $('error').close();
$('errBrowser').onchange = () => { state.browser = $('errBrowser').value; };
$('errRetry').onclick = () => { const retry = state.retry; $('error').close(); if (retry) retry(); };
$('errUpdate').onclick = async () => {
  const retry = state.retry;
  $('error').close();
  const r = await updateTool();
  if (!r.ok) return showError(r.error);
  if (retry) retry(); else toast('Downloader updated');
};
$('errCopy').onclick = async () => {
  const v = await api.call('versions');
  const e = state.err;
  const text = `${e.title}\n${e.message}\n\n${e.detail || ''}\n\nLoadForge ${v.ok ? v.data.app : ''} · downloader ${v.ok ? v.data.downloader : ''} · ${navigator.platform}`;
  await api.call('copy', text);
  $('errCopy').textContent = 'Copied ✓';
};

// ---------- first-run setup and updates ----------
function overlay(title, note) {
  $('setupTitle').textContent = title;
  $('setupNote').textContent = note;
  $('setup').hidden = false;
}
api.on('setup-progress', (s) => {
  if ($('setup').hidden) overlay('Getting LoadForge ready', 'This happens once and needs an internet connection.');
  $('setupText').textContent = `Downloading ${s.name} (${s.index} of ${s.count})`;
  $('setupFill').style.width = `${s.pct}%`;
});
async function setup() {
  const r = await api.call('setup');
  $('setup').hidden = true;
  if (!r.ok) showError(r.error, setup);
  return r.ok;
}
async function updateTool() {
  overlay('Updating the downloader', 'Getting the newest version. This only takes a moment.');
  $('setupText').textContent = 'Starting…';
  $('setupFill').style.width = '0%';
  const r = await api.call('update');
  $('setup').hidden = true;
  return r;
}
api.on('toast', (t) => toast(t.text));

// ---------- link and preview ----------
function reset() {
  state.info = null;
  state.url = '';
  state.filmSrc = '';
  state.request += 1;
  api.call('cancel', 'probe');
  api.call('cancel', 'preview');
  $('video').removeAttribute('src');
  $('video').load();
  $('go').disabled = true;
  setPhase('idle');
}

async function load() {
  const url = $('url').value.trim();
  if (!/^https?:\/\/\S+$/i.test(url)) return oops('That is not a link', 'Copy the full address of the video, starting with http:// or https://, and paste it here.');
  reset();
  const request = state.request;
  if (!(await setup()) || request !== state.request) return;
  setPhase('loading');
  const r = await api.call('probe', { url, browser: state.browser });
  if (request !== state.request) return;
  if (r.cancelled) return setPhase('idle');
  if (!r.ok) { setPhase('idle'); return showError(r.error, load); }
  show(r.data, url);
  setPhase('ready');
}

function show(info, url) {
  state.info = info;
  state.url = url;
  state.kind = info.kind;
  state.parts = [];
  state.active = 0;
  state.selected = new Set();
  const playlist = info.kind === 'playlist';
  $('previewBox').hidden = $('clipBox').hidden = playlist;
  $('playlistBox').hidden = !playlist;
  const heights = playlist ? [2160, 1440, 1080, 720, 480, 360] : info.heights;
  const sz = (!playlist && info.sizes) || {};
  const est = (b) => (b ? ` · about ${humanSize(b)}` : '');
  const best = heights.length ? sz[heights[0]] : 0;
  $('quality').replaceChildren(new Option(`Best available${est(best)}`, ''), ...heights.map((h) => new Option(`${h}p${h >= 2160 ? ' (4K)' : h >= 1080 ? ' (HD)' : ''}${est(sz[h])}`, h)));
  state.audioSize = sz.audio || 0;
  $('go').disabled = false;
  if (playlist) showPlaylist(info); else showVideo(info);
  updateGo();
  folderHint();
  syncOptions();
}

function showVideo(info) {
  $('title').textContent = info.title;
  $('meta').textContent = [info.uploader, info.duration ? clock(info.duration) : ''].filter(Boolean).join('  ·  ');
  $('fname').value = info.title;
  $('some').disabled = !info.duration;
  $('endTick').textContent = clock(info.duration);
  state.parts = [{ start: 0, end: info.duration }];
  $('subLang').replaceChildren(...info.subs.map((s) => new Option(`${langName(s.lang)}${s.auto ? ' (automatic)' : ''}`, s.lang)));
  $('subMode').value = 'none';
  setMode(false);
  renderParts();

  state.sources = [...info.preview];
  $('video').poster = info.thumbnail;
  $('video').hidden = false;
  $('thumb').hidden = $('previewNote').hidden = true;
  nextSource();
}

function nextSource() {
  const src = state.sources.shift();
  if (src) { $('video').src = src; return; }
  noStream();
}

function noStream() {
  const { info } = state;
  if (info.thumbnail) { $('thumb').src = info.thumbnail; $('thumb').hidden = false; $('video').hidden = true; }
  $('previewNote').hidden = false;
  $('previewText').textContent = 'This site does not allow direct playback.';
  $('makePreview').hidden = false;
  // Short videos: fetch a small preview copy straight away.
  if (info.duration && info.duration <= 900) makePreview();
}

async function makePreview() {
  const request = state.request;
  $('makePreview').hidden = true;
  $('previewText').textContent = 'Preparing a preview…';
  const r = await api.call('preview-file', { url: state.url, browser: state.browser });
  if (request !== state.request || r.cancelled) return;
  if (!r.ok) {
    $('previewText').textContent = 'A playable preview could not be made. Check the title and picture above.';
    $('makePreview').hidden = false;
    return showError(r.error);
  }
  $('video').src = r.data;
  $('video').hidden = false;
  $('thumb').hidden = $('previewNote').hidden = true;
}
api.on('preview-progress', (pct) => { $('previewText').textContent = `Preparing a preview… ${Math.round(pct)}%`; });
$('video').addEventListener('error', () => { if ($('video').getAttribute('src') && state.info) nextSource(); });
$('makePreview').onclick = makePreview;

// Some sites do not report a length, so read it from the preview itself.
$('video').addEventListener('loadedmetadata', () => {
  const d = $('video').duration;
  if (state.kind !== 'video' || !state.info) return;
  if (!state.info.duration && Number.isFinite(d)) {
    state.info.duration = d;
    state.parts = [{ start: 0, end: d }];
    $('some').disabled = false;
    $('endTick').textContent = clock(d);
    $('meta').textContent = [state.info.uploader, clock(d)].filter(Boolean).join('  ·  ');
    renderParts();
  }
  buildFilmstrip();
});

// ---------- playlists ----------
// Where a video already stands in the downloads list: 'queued' (waiting, running or paused), 'done' or ''.
function knownJob(key) {
  const mine = state.jobs.filter((j) => j.key === key);
  if (mine.some((j) => ['queued', 'running', 'paused'].includes(j.status))) return 'queued';
  if (mine.some((j) => j.status === 'done' && !j.missing)) return 'done';
  return '';
}

function showPlaylist(info) {
  $('plTitle').textContent = info.title;
  $('plMeta').textContent = [info.uploader, `${info.count} video${info.count === 1 ? '' : 's'}`].filter(Boolean).join('  ·  ');
  $('plThumb').hidden = !info.thumbnail;
  if (info.thumbnail) $('plThumb').src = info.thumbnail;
  const notes = [];
  if (info.count > info.entries.length + (info.duplicates || 0)) notes.push(`Showing the first ${info.entries.length}`);
  if (info.duplicates) notes.push(`${info.duplicates} repeated video${info.duplicates === 1 ? '' : 's'} left out`);
  $('plNote').textContent = notes.join(' · ');
  state.selected = new Set();
  state.ov = new Map();
  state.plBoxes = new Map();
  $('plList').replaceChildren(...info.entries.map((e) => {
    const have = knownJob(e.key);
    const on = !e.problem && !have;
    if (on) state.selected.add(e.index);
    const li = document.createElement('li');
    li.className = `pl-item${e.problem ? ' unavailable' : ''}`;
    const line = document.createElement('div');
    line.className = 'pl-line';
    const label = document.createElement('label');
    label.className = 'pl-main';
    const box = document.createElement('input');
    box.type = 'checkbox'; box.checked = on; box.disabled = !!e.problem;
    box.onchange = () => { if (box.checked) state.selected.add(e.index); else state.selected.delete(e.index); updateGo(); };
    state.plBoxes.set(e.index, box);
    const n = document.createElement('span'); n.className = 'n'; n.textContent = e.index;
    label.append(box, n);
    const img = document.createElement('img');
    img.loading = 'lazy'; img.alt = '';
    if (e.thumbnail) img.src = e.thumbnail; else img.className = 'blank';
    label.append(img);
    const txt = document.createElement('span'); txt.className = 'pl-txt';
    const t = document.createElement('span'); t.className = 't'; t.textContent = e.title; t.title = e.title;
    txt.append(t);
    const why = document.createElement('span'); why.className = 'pl-why';
    if (e.problem) { why.textContent = `Can't be downloaded: ${e.problem}`; why.classList.add('bad'); } else if (have === 'done') why.textContent = 'Already downloaded'; else if (have) why.textContent = 'Already in your downloads';
    why.hidden = !why.textContent;
    txt.append(why);
    label.append(txt);
    if (e.duration) { const d = document.createElement('span'); d.className = 'd'; d.textContent = clock(e.duration); label.append(d); }
    const more = ibtn('chevron', 'Settings for this video', () => toggleEntry(e, li, more, why), 'pl-more');
    more.setAttribute('aria-expanded', 'false');
    line.append(label, more);
    li.append(line);
    return li;
  }));
  updateGo();
}
function setAll(on) {
  state.selected = new Set();
  for (const e of state.info.entries) {
    const box = state.plBoxes.get(e.index);
    if (box.disabled) continue;
    box.checked = on;
    if (on) state.selected.add(e.index);
  }
  updateGo();
}
$('plAll').onclick = () => setAll(true);
$('plNone').onclick = () => setAll(false);
function updateGo() {
  if (state.kind !== 'playlist') { $('goText').textContent = 'Download'; return; }
  const n = state.selected.size;
  $('goText').textContent = n ? `Download ${n} video${n === 1 ? '' : 's'}` : 'Download';
  $('go').disabled = n === 0;
  $('plCount').textContent = `${n} of ${state.info.entries.length} selected`;
}

// The arrow on a playlist video opens that video's own settings: format, quality, subtitles, name and parts.
function toggleEntry(e, li, btn, why) {
  let ov = state.ov.get(e.index);
  if (!ov) {
    ov = { open: false, format: '', height: '', subMode: 'none', subLang: '', filename: '', trimming: false, parts: [], active: 0, join: true, info: null, panel: null };
    state.ov.set(e.index, ov);
  }
  ov.open = !ov.open;
  btn.classList.toggle('open', ov.open);
  btn.setAttribute('aria-expanded', String(ov.open));
  li.classList.toggle('expanded', ov.open);
  if (!ov.panel) {
    ov.panel = document.createElement('div');
    ov.panel.className = 'pl-panel';
    li.append(ov.panel);
    loadEntry(e, ov, why);
  }
  ov.panel.hidden = !ov.open;
}

async function loadEntry(e, ov, why) {
  const request = state.request;
  const spin = document.createElement('div');
  spin.className = 'status';
  spin.innerHTML = '<div class="spinner"></div><span>Getting this video\'s details…</span>';
  ov.panel.replaceChildren(spin);
  const r = await api.call('probe-entry', { url: e.url, browser: state.browser, index: e.index });
  if (request !== state.request) return;
  if (!r.ok) {
    const err = r.error || { title: 'Could not load this video', message: '' };
    const box = document.createElement('div');
    box.className = 'pl-err';
    const head = document.createElement('b'); head.textContent = `Can't download this video: ${err.title}`;
    const msg = document.createElement('span'); msg.textContent = err.message;
    const again = action('Try again', () => loadEntry(e, ov, why));
    box.append(head, msg);
    if (err.reason) { const said = document.createElement('span'); said.className = 'said'; said.textContent = `The website said: ${err.reason}`; box.append(said); }
    box.append(again);
    ov.panel.replaceChildren(box);
    // Leave it out of the download, and say why on its row too.
    const tick = state.plBoxes.get(e.index);
    if (tick && tick.checked) { tick.checked = false; state.selected.delete(e.index); updateGo(); }
    why.textContent = `Can't be downloaded: ${err.title}`;
    why.classList.add('bad');
    why.hidden = false;
    return;
  }
  ov.info = r.data;
  if (!ov.info.duration && e.duration) ov.info.duration = e.duration;
  ov.parts = ov.info.duration ? [{ start: 0, end: ov.info.duration }] : [];
  buildEntryPanel(e, ov);
}

function field(labelText, control) {
  const wrap = document.createElement('div');
  wrap.className = 'pl-field';
  const l = document.createElement('label');
  l.className = 'lbl';
  l.textContent = labelText;
  wrap.append(l, control);
  return wrap;
}

function buildEntryPanel(e, ov) {
  const info = ov.info;
  const fmtSel = document.createElement('select');
  fmtSel.append(new Option('Same as the playlist', ''));
  for (const [v, t] of [['mp4', 'MP4'], ['mkv', 'MKV'], ['webm', 'WebM'], ['mp3', 'MP3 (audio)'], ['m4a', 'M4A (audio)'], ['wav', 'WAV (audio)']]) fmtSel.append(new Option(t, v));
  fmtSel.value = ov.format;
  const qSel = document.createElement('select');
  qSel.append(new Option('Same as the playlist', ''), new Option('Best available', '0'), ...(info.heights || []).map((h) => new Option(`${h}p`, String(h))));
  qSel.value = ov.height;
  const name = document.createElement('input');
  name.placeholder = info.title || e.title;
  name.value = ov.filename;
  name.spellcheck = false;
  name.oninput = () => { ov.filename = name.value.trim() === name.placeholder ? '' : name.value.trim(); };

  const subMode = document.createElement('select');
  subMode.append(new Option('None', 'none'), new Option('Save as a separate file', 'file'), new Option('Build into the video', 'embed'));
  subMode.value = ov.subMode;
  const subLang = document.createElement('select');
  subLang.className = 'below';
  subLang.append(...(info.subs || []).map((s) => new Option(`${langName(s.lang)}${s.auto ? ' (automatic)' : ''}`, s.lang)));
  if (ov.subLang) subLang.value = ov.subLang; else ov.subLang = subLang.value;
  const subWrap = field('Subtitles', subMode);
  subWrap.append(subLang);

  const seg = document.createElement('div');
  seg.className = 'segmented small';
  const whole = document.createElement('button'); whole.type = 'button'; whole.textContent = 'Whole video';
  const some = document.createElement('button'); some.type = 'button'; some.textContent = 'Only parts';
  some.disabled = !info.duration;
  if (!info.duration) some.title = 'This video does not say how long it is, so parts cannot be chosen.';
  seg.append(whole, some);
  const editor = info.duration ? partsEditor(ov, info.duration) : document.createElement('div');

  const grid = document.createElement('div');
  grid.className = 'pl-grid';
  const qWrap = field('Quality', qSel);
  grid.append(field('File type', fmtSel), qWrap, subWrap, field('File name', name));
  const keep = document.createElement('div');
  keep.className = 'pl-keep';
  const keepLbl = document.createElement('span'); keepLbl.className = 'lbl'; keepLbl.textContent = 'What to keep';
  keep.append(keepLbl, seg, editor);

  const sync = () => {
    const f = ov.format || $('format').value;
    const audio = AUDIO.includes(f);
    qWrap.hidden = audio;
    const hasSubs = !audio && (info.subs || []).length > 0;
    subWrap.hidden = !hasSubs;
    if (ov.trimming) { subMode.value = 'none'; ov.subMode = 'none'; }
    subMode.disabled = ov.trimming;
    subLang.hidden = subMode.value === 'none';
    whole.classList.toggle('on', !ov.trimming);
    some.classList.toggle('on', ov.trimming);
    editor.hidden = !ov.trimming;
  };
  fmtSel.onchange = () => { ov.format = fmtSel.value; sync(); };
  qSel.onchange = () => { ov.height = qSel.value; };
  subMode.onchange = () => { ov.subMode = subMode.value; sync(); };
  subLang.onchange = () => { ov.subLang = subLang.value; };
  whole.onclick = () => { ov.trimming = false; sync(); };
  some.onclick = () => { ov.trimming = true; sync(); };
  ov.sync = sync;
  sync();
  ov.panel.replaceChildren(grid, keep);
}

// A compact timeline for choosing parts of one playlist video.
function partsEditor(ov, duration) {
  const wrap = document.createElement('div');
  wrap.className = 'pe';
  const tl = document.createElement('div'); tl.className = 'pe-tl';
  const track = document.createElement('div'); track.className = 'pe-track';
  const bands = document.createElement('div'); bands.className = 'pe-bands';
  const hs = document.createElement('div'); hs.className = 'handle'; hs.tabIndex = 0; hs.setAttribute('role', 'slider'); hs.setAttribute('aria-label', 'Start of part');
  const he = document.createElement('div'); he.className = 'handle'; he.tabIndex = 0; he.setAttribute('role', 'slider'); he.setAttribute('aria-label', 'End of part');
  tl.append(track, bands, hs, he);
  const ticks = document.createElement('div'); ticks.className = 'ticks';
  ticks.innerHTML = '<span>0:00</span><span></span>';
  ticks.lastChild.textContent = clock(duration);
  const times = document.createElement('div'); times.className = 'times';
  const mk = (txt) => {
    const f = document.createElement('div'); f.className = 'field';
    const l = document.createElement('label'); l.textContent = txt;
    const i = document.createElement('input'); i.className = 'time'; i.autocomplete = 'off';
    f.append(l, i);
    times.append(f);
    return i;
  };
  const sIn = mk('Start');
  const eIn = mk('End');
  const add = document.createElement('button'); add.type = 'button'; add.className = 'btn small secondary'; add.textContent = '+ Add another part';
  const row = document.createElement('div'); row.className = 'row'; row.append(add);
  const chips = document.createElement('ul'); chips.className = 'chips';
  const joinRow = document.createElement('label'); joinRow.className = 'check';
  const join = document.createElement('input'); join.type = 'checkbox'; join.checked = ov.join;
  join.onchange = () => { ov.join = join.checked; };
  const jt = document.createElement('span'); jt.textContent = 'Join the parts into one file';
  joinRow.append(join, jt);
  wrap.append(tl, ticks, times, row, chips, joinRow);

  const cur = () => ov.parts[ov.active];
  const pos = (t) => `${(t / duration) * 100}%`;
  function render() {
    bands.replaceChildren(...ov.parts.map((p, i) => {
      const b = document.createElement('div');
      b.className = `band${i === ov.active ? ' active' : ''}`;
      b.style.left = pos(p.start);
      b.style.width = pos(p.end - p.start);
      return b;
    }));
    hs.style.left = pos(cur().start);
    he.style.left = pos(cur().end);
    sIn.value = fmt(cur().start);
    eIn.value = fmt(cur().end);
    chips.replaceChildren(...ov.parts.map((p, i) => {
      const li = document.createElement('li');
      li.className = i === ov.active ? 'active' : '';
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.textContent = `Part ${i + 1}: ${fmt(p.start)} – ${fmt(p.end)}`;
      pick.onclick = () => { ov.active = i; render(); };
      li.append(pick);
      if (ov.parts.length > 1) {
        const del = document.createElement('button');
        del.type = 'button'; del.textContent = '✕'; del.setAttribute('aria-label', `Remove part ${i + 1}`);
        del.onclick = () => { ov.parts.splice(i, 1); ov.active = 0; render(); };
        li.append(del);
      }
      return li;
    }));
    joinRow.hidden = ov.parts.length < 2;
  }
  function setEdge(edge, t) {
    const p = cur();
    const gap = Math.min(0.5, duration);
    if (edge === 'start') p.start = Math.max(0, Math.min(t, p.end - gap));
    else p.end = Math.min(duration, Math.max(t, p.start + gap));
    render();
  }
  const timeAt = (x) => {
    const box = tl.getBoundingClientRect();
    return Math.min(1, Math.max(0, (x - box.left) / box.width)) * duration;
  };
  let dragging = null;
  tl.addEventListener('pointerdown', (ev) => {
    if (ev.target === hs) dragging = 'start';
    else if (ev.target === he) dragging = 'end';
    else {
      // A click on the track moves the nearest edge there.
      const t = timeAt(ev.clientX);
      dragging = Math.abs(t - cur().start) <= Math.abs(t - cur().end) ? 'start' : 'end';
      setEdge(dragging, t);
    }
    tl.setPointerCapture(ev.pointerId);
  });
  tl.addEventListener('pointermove', (ev) => { if (dragging) setEdge(dragging, timeAt(ev.clientX)); });
  tl.addEventListener('pointerup', () => { dragging = null; });
  tl.addEventListener('pointercancel', () => { dragging = null; });
  for (const [h, edge] of [[hs, 'start'], [he, 'end']]) {
    h.addEventListener('keydown', (ev) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
      if (!step) return;
      ev.preventDefault();
      setEdge(edge, cur()[edge] + step * (ev.shiftKey ? 10 : 1));
    });
  }
  for (const [input, edge] of [[sIn, 'start'], [eIn, 'end']]) {
    input.addEventListener('change', () => {
      const t = parse(input.value);
      const p = cur();
      if (Number.isNaN(t) || t > duration + 0.1) { oops('That time does not work', `Type a time like 1:30, no later than ${fmt(duration)}.`); return render(); }
      if (edge === 'start' ? t >= p.end : t <= p.start) { oops('That time does not work', 'The end of a part has to come after its start.'); return render(); }
      setEdge(edge, t);
    });
  }
  add.onclick = () => {
    const last = ov.parts[ov.parts.length - 1];
    const start = last && last.end < duration - 1 ? last.end : 0;
    ov.parts.push({ start, end: Math.min(duration, start + Math.max(5, duration / 10)) });
    ov.active = ov.parts.length - 1;
    render();
  };
  render();
  return wrap;
}

// ---------- choosing parts ----------
function setMode(trimming) {
  state.trimming = trimming;
  $('trim').hidden = !trimming;
  $('some').classList.toggle('on', trimming);
  $('whole').classList.toggle('on', !trimming);
  updateSelection();
  syncOptions();
  if (trimming) requestAnimationFrame(buildFilmstrip);
}
$('whole').onclick = () => setMode(false);
$('some').onclick = () => setMode(true);

function updateSelection() {
  const { info } = state;
  if (!info || state.kind !== 'video' || !info.duration) { $('selLen').textContent = ''; return; }
  if (!state.trimming) { $('selLen').textContent = `Entire video · ${clock(info.duration)}`; return; }
  const total = state.parts.reduce((sum, p) => sum + (p.end - p.start), 0);
  $('selLen').textContent = `${state.parts.length} ${state.parts.length === 1 ? 'part' : 'parts'} · ${clock(total)} selected`;
}

const current = () => state.parts[state.active];
const pos = (t) => `${(t / state.info.duration) * 100}%`;

function renderTimeline() {
  $('bands').replaceChildren(...state.parts.map((p, i) => {
    const band = document.createElement('div');
    band.className = `band${i === state.active ? ' active' : ''}`;
    band.style.left = pos(p.start);
    band.style.width = pos(p.end - p.start);
    return band;
  }));
  const p = current();
  $('hStart').style.left = pos(p.start);
  $('hEnd').style.left = pos(p.end);
  $('start').value = fmt(p.start);
  $('end').value = fmt(p.end);
}

function renderParts() {
  updateSelection();
  if (!state.info.duration) return;
  renderTimeline();
  $('parts').replaceChildren(...state.parts.map((p, i) => {
    const li = document.createElement('li');
    li.className = i === state.active ? 'active' : '';
    const pick = document.createElement('button');
    pick.textContent = `Part ${i + 1}: ${fmt(p.start)} – ${fmt(p.end)}`;
    pick.onclick = () => { state.active = i; seek(p.start); renderParts(); };
    li.append(pick);
    if (state.parts.length > 1) {
      const del = document.createElement('button');
      del.textContent = '✕';
      del.setAttribute('aria-label', `Remove part ${i + 1}`);
      del.onclick = () => { state.parts.splice(i, 1); state.active = 0; renderParts(); };
      li.append(del);
    }
    return li;
  }));
  $('joinRow').hidden = state.parts.length < 2;
}

function seek(t) { if ($('video').readyState > 0) $('video').currentTime = t; }

function setEdge(edge, t) {
  const p = current();
  const gap = Math.min(0.5, state.info.duration);
  if (edge === 'start') p.start = Math.max(0, Math.min(t, p.end - gap));
  else p.end = Math.min(state.info.duration, Math.max(t, p.start + gap));
  renderParts();
}

const timeAt = (x) => {
  const box = $('timeline').getBoundingClientRect();
  return Math.min(1, Math.max(0, (x - box.left) / box.width)) * state.info.duration;
};
let dragging = null;
$('timeline').addEventListener('pointerdown', (e) => {
  dragging = e.target.id === 'hStart' ? 'start' : e.target.id === 'hEnd' ? 'end' : 'seek';
  $('timeline').setPointerCapture(e.pointerId);
  if (dragging === 'seek') seek(timeAt(e.clientX));
});
$('timeline').addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const t = timeAt(e.clientX);
  if (dragging !== 'seek') setEdge(dragging, t);
  seek(dragging === 'start' ? current().start : dragging === 'end' ? current().end : t);
});
$('timeline').addEventListener('pointerup', () => { dragging = null; });
$('timeline').addEventListener('pointercancel', () => { dragging = null; });
for (const [id, edge] of [['hStart', 'start'], ['hEnd', 'end']]) {
  $(id).addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    setEdge(edge, current()[edge] + step * (e.shiftKey ? 10 : 1));
    seek(current()[edge]);
  });
}
for (const edge of ['start', 'end']) {
  $(edge).addEventListener('change', () => {
    const t = parse($(edge).value);
    if (Number.isNaN(t) || t > state.info.duration + 0.1) {
      oops('That time does not work', `Type a time like 1:30, no later than ${fmt(state.info.duration)}.`);
      return renderTimeline();
    }
    const p = current();
    if (edge === 'start' ? t >= p.end : t <= p.start) {
      oops('That time does not work', 'The end of a part has to come after its start.');
      return renderTimeline();
    }
    setEdge(edge, t);
    seek(t);
  });
}
for (const [id, edge] of [['markStart', 'start'], ['markEnd', 'end']]) {
  $(id).onclick = () => {
    if ($('video').readyState === 0) return oops('No playable preview yet', 'Drag the timeline handles or type the time instead.');
    setEdge(edge, $('video').currentTime);
  };
}
$('addPart').onclick = () => {
  const d = state.info.duration;
  const now = $('video').currentTime || 0;
  const start = now < d - 1 ? now : 0;
  state.parts.push({ start, end: Math.min(d, start + Math.max(5, d / 10)) });
  state.active = state.parts.length - 1;
  renderParts();
};
let stopAt = null;
$('playPart').onclick = () => {
  if ($('video').readyState === 0) return oops('No playable preview yet', 'A preview is needed to play a part.');
  seek(current().start);
  stopAt = current().end;
  $('video').play();
};
$('video').addEventListener('timeupdate', () => {
  if (!state.info?.duration || state.kind !== 'video') return;
  $('playhead').style.left = pos(Math.min($('video').currentTime, state.info.duration));
  if (stopAt !== null && $('video').currentTime >= stopAt) { $('video').pause(); stopAt = null; }
});
$('video').addEventListener('pause', () => { stopAt = null; });

// A strip of small pictures behind the timeline, taken from the preview, so you can see where to cut.
async function buildFilmstrip() {
  const video = $('video');
  const src = video.currentSrc;
  const width = $('timeline').clientWidth;
  if (!state.trimming || !src || !state.info?.duration || state.filmSrc === src || !width) return;
  state.filmSrc = src;
  const request = state.request;
  const h = 54;
  const tile = Math.round((h * 16) / 9);
  const n = Math.max(4, Math.ceil(width / tile));
  const canvas = $('film');
  canvas.width = n * tile;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, h);
  const v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.src = src;
  const wait = (ev, ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    v.addEventListener(ev, () => { clearTimeout(timer); resolve(); }, { once: true });
    v.addEventListener('error', () => { clearTimeout(timer); reject(new Error('error')); }, { once: true });
  });
  try {
    await wait('loadeddata', 10000);
    for (let i = 0; i < n; i++) {
      if (request !== state.request || state.filmSrc !== src) return;
      const seeked = wait('seeked', 6000);
      v.currentTime = Math.min(state.info.duration - 0.1, ((i + 0.5) / n) * state.info.duration);
      await seeked;
      const scale = Math.max(tile / v.videoWidth, h / v.videoHeight);
      const dw = v.videoWidth * scale;
      const dh = v.videoHeight * scale;
      ctx.drawImage(v, i * tile + (tile - dw) / 2, (h - dh) / 2, dw, dh);
    }
  } catch { if (state.filmSrc === src) state.filmSrc = ''; } finally { v.removeAttribute('src'); v.load(); }
}

// ---------- format, folder, options ----------
function syncOptions() {
  const f = $('format').value;
  const audio = AUDIO.includes(f);
  const playlist = state.kind === 'playlist';
  $('quality').disabled = audio;
  $('mp3Row').hidden = f !== 'mp3';
  $('tagsRow').hidden = !(f === 'mp3' || f === 'm4a');
  const hasSubs = !playlist && !audio && !!state.info?.subs?.length;
  $('subsRow').hidden = !hasSubs;
  if (hasSubs) {
    const blocked = state.trimming;
    if (blocked) $('subMode').value = 'none';
    $('subMode').disabled = blocked;
    $('subLang').hidden = $('subMode').value === 'none';
    $('subHint').hidden = !blocked;
    $('subHint').textContent = blocked ? 'Subtitles are not available when you keep only parts.' : '';
  }
  $('nameRow').hidden = playlist;
  if (playlist) for (const ov of state.ov.values()) if (ov.sync) ov.sync();
  $('plFolderRow').hidden = !playlist;
}
function folderHint() {
  const org = state.settings.organize;
  const info = state.info;
  let text = '';
  if (org === 'site' && info?.site) text = `A subfolder named “${info.site}” will be used.`;
  if (org === 'channel' && info?.uploader) text = `A subfolder named “${info.uploader}” will be used.`;
  $('orgHint').hidden = !text;
  $('orgHint').textContent = text;
}
$('format').onchange = syncOptions;
$('subMode').onchange = syncOptions;
$('choose').onclick = async () => {
  const r = await api.call('choose-folder');
  if (!r.ok) return showError(r.error);
  if (r.data) { $('folder').value = r.data; state.settings.folder = r.data; }
};

// ---------- adding to the downloads list ----------
const activeJobs = () => state.jobs.filter((j) => j.status === 'queued' || j.status === 'running').length;

async function download() {
  if (!state.info) return;
  const info = state.info;
  const format = $('format').value;
  const audio = AUDIO.includes(format);
  const common = {
    format, height: Number($('quality').value) || 0, folder: $('folder').value, browser: state.browser,
    site: info.site, uploader: info.uploader,
    audio: { bitrate: $('mp3q').value, tags: $('tags').checked && (format === 'mp3' || format === 'm4a') },
  };
  let specs;
  if (state.kind === 'playlist') {
    const picked = info.entries.filter((e) => state.selected.has(e.index));
    if (!picked.length) return oops('Nothing selected', 'Tick at least one video to download.');
    specs = picked.map((e) => {
      // A video's own settings (from its arrow) win over the playlist's.
      const ov = state.ov.get(e.index) || {};
      const f = ov.format || format;
      const isAudio = AUDIO.includes(f);
      const trimmed = !!(ov.trimming && ov.parts && ov.parts.length);
      return {
        ...common,
        format: f,
        height: ov.height === '' || ov.height == null ? common.height : Number(ov.height) || 0,
        audio: { bitrate: $('mp3q').value, tags: $('tags').checked && (f === 'mp3' || f === 'm4a') },
        url: e.url, key: e.key, title: e.title, thumbnail: e.thumbnail, duration: (ov.info && ov.info.duration) || e.duration,
        parts: trimmed ? [...ov.parts].sort((a, b) => a.start - b.start) : [],
        join: ov.join !== false,
        subs: !isAudio && !trimmed && ov.subMode && ov.subMode !== 'none' && ov.subLang ? { mode: ov.subMode, lang: ov.subLang } : null,
        filename: ov.filename || '',
        playlistTitle: $('plFolder').checked ? info.title : '',
      };
    });
  } else {
    const name = $('fname').value.trim();
    const mode = $('subMode').value;
    specs = [{
      ...common, url: state.url, key: info.key, title: info.title, thumbnail: info.thumbnail, duration: info.duration,
      parts: state.trimming ? [...state.parts].sort((a, b) => a.start - b.start) : [], join: $('join').checked,
      subs: !audio && !state.trimming && mode !== 'none' ? { mode, lang: $('subLang').value } : null,
      filename: name && name !== info.title ? name : '',
    }];
  }
  const busyBefore = activeJobs() > 0;
  $('go').disabled = true;
  const r = await api.call('jobs-add', specs);
  $('go').disabled = false;
  if (!r.ok) return showError(r.error);
  const { ids, skipped } = r.data;
  if (!ids.length) {
    return oops('Already in your downloads', specs.length === 1
      ? 'This video is already waiting or downloading with the same settings, so it was not added again.'
      : 'All of these videos are already waiting or downloading with the same settings, so none were added again.');
  }
  reset();
  $('url').value = '';
  $('url').focus();
  const n = ids.length;
  const added = n === 1 ? 'Added to your downloads' : `Added ${n} videos to your downloads`;
  toast(skipped ? `${added}. ${skipped} already there ${skipped === 1 ? 'was' : 'were'} skipped.` : added, { action: 'View', onAction: openDrawer, kind: 'ok' });
  if (!busyBefore) openDrawer();
}
$('go').onclick = download;

// ---------- the downloads panel ----------
const fmtLabel = (j) => [j.format.toUpperCase(), j.height ? `${j.height}p` : '', j.parts && j.parts.length ? `${j.parts.length} ${j.parts.length === 1 ? 'part' : 'parts'}` : ''].filter(Boolean).join(' · ');
const when = (t) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const rows = new Map(); // job id -> row parts
const isActive = (j) => ['queued', 'running', 'paused'].includes(j.status);
const movable = (j) => j.status === 'queued' || j.status === 'paused';
const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd']; const v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const jobById = (id) => state.jobs.find((j) => j.id === id);

function action(label, fn) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'link'; b.textContent = label; b.onclick = fn;
  return b;
}

// Asks before something that cannot be undone. Resolves true when the person goes ahead.
function confirmBox({ title, message, yes }) {
  return new Promise((resolve) => {
    $('cfTitle').textContent = title;
    $('cfMsg').textContent = message;
    $('cfYes').textContent = yes;
    const done = (v) => { $('confirm').close(); resolve(v); };
    $('cfYes').onclick = () => done(true);
    $('cfNo').onclick = () => done(false);
    $('confirm').oncancel = (e) => { e.preventDefault(); done(false); };
    $('confirm').showModal();
    $('cfNo').focus();
  });
}

const callJob = (name, id) => api.call(name, id).then((x) => { if (!x.ok && x.error) showError(x.error); });

async function stopJob(id) {
  const j = jobById(id);
  if (!j) return;
  const started = j.status === 'running' || !!j.stage || (j.pct > 0);
  const ok = await confirmBox({
    title: 'Stop and delete this download?',
    message: started
      ? `You are about to delete “${j.title}”. It will stop downloading, and the part already downloaded will be deleted. This cannot be undone.`
      : `You are about to delete “${j.title}” from your downloads before it starts.`,
    yes: 'Stop and delete',
  });
  if (ok) callJob('job-cancel', id);
}

function buildRow(id) {
  const el = document.createElement('li');
  el.className = 'job';
  el.dataset.id = id;
  const grip = document.createElement('span'); grip.className = 'grip'; grip.title = 'Hold and drag to change the order'; grip.append(svgIcon('grip'));
  const tile = document.createElement('div'); tile.className = 'tile';
  const pic = document.createElement('img'); pic.alt = ''; pic.loading = 'lazy'; pic.hidden = true; pic.draggable = false;
  const ph = document.createElement('span'); ph.className = 'ph';
  tile.append(pic, ph);
  const body = document.createElement('div'); body.className = 'body';
  const name = document.createElement('div'); name.className = 'name';
  const sub = document.createElement('div'); sub.className = 'sub';
  const err = document.createElement('div'); err.className = 'why'; err.hidden = true;
  const bar = document.createElement('div'); bar.className = 'bar'; const fill = document.createElement('div'); bar.append(fill);
  body.append(name, sub, err, bar);
  const acts = document.createElement('div'); acts.className = 'acts';
  el.append(grip, tile, body, acts);
  return { el, pic, ph, name, sub, err, bar, fill, acts, key: '', thumb: '', phKind: '' };
}

function updateRow(r, j) {
  r.name.textContent = j.title; r.name.title = j.title;
  // No picture available: keep an empty grey tile so the rows still line up.
  if (j.thumbnail && r.thumb !== j.thumbnail) { r.thumb = j.thumbnail; r.pic.src = j.thumbnail; }
  r.pic.hidden = !j.thumbnail;
  // No picture: show what kind of file it is instead of an empty grey box.
  const kind = AUDIO.includes(j.format) ? 'note' : 'film';
  r.ph.hidden = !!j.thumbnail;
  if (!j.thumbnail && r.phKind !== kind) { r.phKind = kind; r.ph.replaceChildren(svgIcon(kind)); }
  const running = j.status === 'running';
  const paused = j.status === 'paused';
  r.el.classList.toggle('movable', movable(j));
  r.el.classList.toggle('is-paused', paused);
  r.el.classList.toggle('is-failed', j.status === 'failed');
  r.bar.hidden = !(running || (paused && j.pct > 0));
  r.bar.classList.toggle('busy', running && j.pct == null);
  r.bar.classList.toggle('still', paused);
  r.fill.style.width = (running || paused) && j.pct != null ? `${j.pct}%` : '';
  r.sub.className = 'sub';
  r.err.hidden = true;
  if (j.status === 'queued') r.sub.textContent = `Waiting · ${ordinal(j.order + 1)} in line · ${fmtLabel(j)}`;
  else if (paused) r.sub.textContent = `Paused${j.pct > 0 ? ` at ${Math.round(j.pct)}%` : ''} · ${fmtLabel(j)}`;
  else if (running) r.sub.textContent = `${j.label}${j.pct != null ? ` · ${Math.round(j.pct)}%` : ''}${j.detail ? ` · ${j.detail}` : ''}`;
  else if (j.status === 'done') { r.sub.textContent = `Saved · ${fmtLabel(j)} · ${when(j.finishedAt)}${j.missing ? ' · file not found' : ''}`; r.sub.classList.add(j.missing ? 'bad' : 'ok'); }
  else if (j.status === 'failed') {
    const e = j.error || { title: 'Failed', message: '' };
    r.sub.textContent = `Can't download: ${e.title}`;
    r.sub.classList.add('bad');
    r.err.textContent = (e.message || '').split(/(?<=\.) /)[0]; // the first sentence; the info button shows the rest
    r.err.hidden = !r.err.textContent;
  } else r.sub.textContent = 'Stopped and deleted';

  const key = `${j.status}${j.missing ? 'm' : ''}${state.clipforge ? 'c' : ''}`;
  if (r.key === key) return;
  r.key = key;
  const id = j.id;
  const btns = [];
  if (running || j.status === 'queued') btns.push(ibtn('pause', 'Pause', () => callJob('job-pause', id)));
  if (paused) btns.push(ibtn('play', 'Resume', () => callJob('job-resume', id), 'go'));
  if (isActive(j)) btns.push(ibtn('stop', 'Stop and delete', () => stopJob(id), 'danger'));
  if (j.status === 'done') {
    if (!j.missing) btns.push(ibtn('folder', 'Show in folder', () => callJob('job-reveal', id)), ibtn('open', 'Open', () => callJob('job-open', id)));
    if (!j.missing && state.clipforge) {
      btns.push(ibtn('clipforge', 'Open in ClipForge', async () => {
        const x = await api.call('clipforge-send', id);
        if (!x.ok) return showError(x.error);
        toast('Sent to ClipForge', { kind: 'ok' });
      }, 'go'));
    }
    btns.push(ibtn('again', 'Download again', () => { const x = jobById(id); closeDrawer(); $('url').value = x.url; load(); }));
  }
  if (j.status === 'failed') {
    btns.push(ibtn('info', 'Why it failed', () => { const x = jobById(id); showError({ ...x.error, message: `“${x.title}” can't be downloaded. ${x.error.message}` }, () => api.call('job-retry', id)); }));
  }
  if (j.status === 'failed' || j.status === 'cancelled') btns.push(ibtn('retry', 'Try again', () => callJob('job-retry', id)));
  if (!isActive(j)) btns.push(ibtn('trash', j.status === 'done' ? 'Remove from the list (keeps the file)' : 'Remove from the list', () => callJob('job-remove', id)));
  r.acts.replaceChildren(...btns);
}

function renderJobs() {
  const running = state.jobs.filter((j) => j.status === 'running');
  const waiting = state.jobs.filter(movable).sort((a, b) => a.order - b.order);
  const done = state.jobs.filter((j) => !isActive(j)).sort((a, b) => b.finishedAt - a.finishedAt);
  const list = [...running, ...waiting, ...done];
  const ids = new Set(list.map((j) => j.id));
  const failed = done.filter((j) => j.status === 'failed');
  const counts = { all: list.length, active: running.length + waiting.length, done: done.filter((j) => j.status === 'done').length, failed: failed.length };
  for (const b of $('dlTabs').children) {
    b.querySelector('b').textContent = counts[b.dataset.f] || '';
    b.classList.toggle('on', b.dataset.f === state.filter);
    b.setAttribute('aria-selected', String(b.dataset.f === state.filter));
  }
  const q = $('jobSearch').value.trim().toLowerCase();
  const shows = (j) => {
    const f = state.filter;
    if (f === 'active' && !isActive(j)) return false;
    if (f === 'done' && j.status !== 'done') return false;
    if (f === 'failed' && j.status !== 'failed') return false;
    return !q || String(j.title).toLowerCase().includes(q);
  };
  for (const [id, r] of rows) if (!ids.has(id)) { r.el.remove(); rows.delete(id); }
  list.forEach((j, i) => {
    let r = rows.get(j.id);
    if (!r) { r = buildRow(j.id); rows.set(j.id, r); }
    updateRow(r, j);
    r.el.hidden = !shows(j);
    if (drag && drag.active) return; // keep the order steady while something is being dragged
    if ($('jobList').children[i] !== r.el) $('jobList').insertBefore(r.el, $('jobList').children[i] || null);
  });
  $('jobEmpty').hidden = list.length > 0;
  $('jobNoMatch').hidden = !list.length || list.some(shows);
  $('retryAll').hidden = failed.length < 2;
  $('dlTabs').parentElement.hidden = list.length < 4;
  // One line with the overall speed and time left while things download.
  const speeds = running.map((j) => parseRate(j.detail)).filter(Boolean);
  const lefts = running.map((j) => parseLeft(j.detail)).filter((x) => x != null);
  $('dlSummary').hidden = !running.length;
  if (running.length) {
    const parts = [`${running.length} downloading`];
    if (waiting.filter((j) => j.status === 'queued').length) parts.push(`${waiting.filter((j) => j.status === 'queued').length} waiting`);
    if (speeds.length) parts.push(`${humanSize(speeds.reduce((a, b) => a + b, 0))}/s`);
    if (lefts.length) parts.push(`about ${clock(Math.max(...lefts))} left`);
    $('dlSummaryText').textContent = parts.join(' · ');
  }
  $('clearDone').hidden = done.length === 0;
  $('pauseAll').hidden = !state.jobs.some((j) => j.status === 'running' || j.status === 'queued');
  $('resumeAll').hidden = !state.jobs.some((j) => j.status === 'paused');
  $('dragHint').hidden = waiting.length < 2;

  const n = running.length + waiting.length;
  $('dlBadge').hidden = n === 0;
  $('dlBadge').textContent = n;
  $('dlBadge').classList.toggle('paused', !running.length && waiting.every((j) => j.status === 'paused'));
  const known = running.filter((j) => j.pct != null);
  $('dlMini').hidden = !running.length;
  $('dlMini').classList.toggle('busy', running.length > 0 && !known.length);
  $('dlMiniFill').style.width = known.length ? `${known.reduce((a, j) => a + j.pct, 0) / known.length}%` : '';
}
// "1.32MiB/s · 00:17 left" -> bytes per second, seconds left.
function parseRate(detail) {
  const m = /([\d.]+)\s*([KMG]i?)B\/s/.exec(detail || '');
  if (!m) return 0;
  return Number(m[1]) * { K: 1024, Ki: 1024, M: 1048576, Mi: 1048576, G: 1073741824, Gi: 1073741824 }[m[2]];
}
function parseLeft(detail) {
  const m = /(\d+(?::\d+){1,2}) left/.exec(detail || '');
  return m ? m[1].split(':').reduce((a, n) => a * 60 + Number(n), 0) : null;
}
state.filter = 'all';
for (const b of $('dlTabs').children) b.onclick = () => { state.filter = b.dataset.f; renderJobs(); };
$('jobSearch').addEventListener('input', renderJobs);
setIcon($('retryAll'), 'retry');
$('retryAll').onclick = () => api.call('jobs-retry-failed');

api.on('jobs', (list) => {
  const missing = new Map(state.jobs.map((j) => [j.id, j.missing]));
  state.jobs = list.map((j) => (j.status === 'done' ? { ...j, missing: missing.get(j.id) } : j));
  renderJobs();
});

// Hold a waiting download (or grab its handle) and drag it up or down to change which one goes first.
let drag = null;
function clearDropMarks() { for (const el of $('jobList').querySelectorAll('.drop-before, .drop-after')) el.classList.remove('drop-before', 'drop-after'); }
$('jobList').addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.job.movable');
  if (!el || e.button !== 0 || e.target.closest('button')) return;
  const d = { id: el.dataset.id, el, y: e.clientY, pointer: e.pointerId, active: false, before: null };
  drag = d;
  const begin = () => {
    if (drag !== d) return;
    d.active = true;
    el.classList.add('dragging');
    $('jobList').classList.add('sorting');
    try { el.setPointerCapture(d.pointer); } catch { /* pointer already gone */ }
  };
  if (e.target.closest('.grip')) { e.preventDefault(); begin(); } else d.timer = setTimeout(begin, 300);
});
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.active) {
    if (Math.abs(e.clientY - drag.y) > 8) { clearTimeout(drag.timer); drag = null; } // that was a scroll, not a hold
    return;
  }
  e.preventDefault();
  drag.el.style.transform = `translateY(${e.clientY - drag.y}px)`;
  const others = [...$('jobList').querySelectorAll('.job.movable')].filter((x) => x !== drag.el);
  let before = null;
  for (const o of others) {
    const r = o.getBoundingClientRect();
    if (e.clientY < r.top + r.height / 2) { before = o; break; }
  }
  clearDropMarks();
  if (before) before.classList.add('drop-before');
  else if (others.length) others[others.length - 1].classList.add('drop-after');
  drag.before = before ? before.dataset.id : '';
});
function endDrag() {
  if (!drag) return;
  clearTimeout(drag.timer);
  const d = drag;
  drag = null;
  if (!d.active) return;
  d.el.classList.remove('dragging');
  d.el.style.transform = '';
  $('jobList').classList.remove('sorting');
  clearDropMarks();
  if (d.before !== null) api.call('job-move', { id: d.id, before: d.before });
  renderJobs();
}
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);

async function openDrawer() {
  const r = await api.call('jobs-get');
  if (r.ok) { state.jobs = r.data; renderJobs(); }
  $('drawer').classList.add('open');
}
function closeDrawer() { $('drawer').classList.remove('open'); }
$('btnDownloads').onclick = () => ($('drawer').classList.contains('open') ? closeDrawer() : openDrawer());
$('closeDrawer').onclick = closeDrawer;
$('clearDone').onclick = () => api.call('jobs-clear');
setIcon($('pauseAll'), 'pause');
setIcon($('resumeAll'), 'play');
$('pauseAll').onclick = () => api.call('jobs-pause-all');
$('resumeAll').onclick = () => api.call('jobs-resume-all');
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closeDrawer();
});
// Clicking anywhere outside the panel closes it.
document.addEventListener('pointerdown', (e) => {
  if (!$('drawer').classList.contains('open') || document.querySelector('dialog[open]')) return;
  const t = e.target;
  if ($('drawer').contains(t) || $('btnDownloads').contains(t) || t.closest('#toasts') || t.closest('#updCard')) return;
  closeDrawer();
}, true);

async function chooseParallel(value) {
  await save({ parallel: Number(value) });
  $('parallelSel').value = String(state.settings.parallel);
  $('setParallel').value = String(state.settings.parallel);
}
$('parallelSel').onchange = () => chooseParallel($('parallelSel').value);
$('setParallel').onchange = () => chooseParallel($('setParallel').value);

// ---------- updating LoadForge itself ----------
const mb = (n) => `${(n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0)} MB`;
const plainNotes = (t) => String(t || '').replace(/^#+\s*/gm, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').trim();
function updButton(icon, label, fn, cls = 'secondary') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn small ${cls}`;
  if (icon) b.append(svgIcon(icon));
  b.append(document.createTextNode(label));
  b.onclick = fn;
  return b;
}
function renderUpdate(st) {
  state.upd = st || { phase: 'idle' };
  const card = $('updCard');
  const phase = state.upd.phase;
  const visible = ['available', 'downloading', 'installing', 'ready', 'failed', 'manual'].includes(phase) && state.updHidden !== `${phase}:${st.version}`;
  card.hidden = !visible;
  if (!visible) return;
  card.dataset.phase = phase;
  $('updBar').hidden = true;
  $('updBar').classList.remove('busy');
  $('updNotes').hidden = true;
  const acts = [];
  const v = st.version;
  const notes = plainNotes(st.notes);
  if (phase === 'available') {
    setIcon($('updIcon'), 'update');
    $('updTitle').textContent = 'Update available';
    $('updMsg').textContent = `LoadForge ${v} is out. You have ${state.settings.appVersion}.${st.size ? ` The update is ${mb(st.size)}.` : ''}`;
    $('updNotes').hidden = !notes;
    $('updNotesText').textContent = notes;
    acts.push(action('Skip this version', () => api.call('app-update-skip', v)));
    acts.push(Object.assign(document.createElement('span'), { className: 'spacer' }));
    acts.push(updButton('', 'Later', () => api.call('app-update-dismiss')));
    acts.push(updButton('again', 'Update', () => api.call('app-update-start'), 'primary'));
  } else if (phase === 'downloading') {
    setIcon($('updIcon'), 'again');
    $('updTitle').textContent = `Downloading update ${v}`;
    $('updMsg').textContent = st.pct != null ? `${Math.round(st.pct)}%${st.total ? ` · ${mb(st.got)} of ${mb(st.total)}` : ''}` : `${mb(st.got || 0)} so far`;
    $('updBar').hidden = false;
    $('updBar').classList.toggle('busy', st.pct == null);
    $('updFill').style.width = st.pct != null ? `${st.pct}%` : '';
    acts.push(Object.assign(document.createElement('span'), { className: 'spacer' }));
    acts.push(ibtn('stop', 'Cancel the update', () => api.call('app-update-cancel'), 'danger'));
  } else if (phase === 'installing') {
    setIcon($('updIcon'), 'again');
    $('updTitle').textContent = `Installing update ${v}`;
    $('updMsg').textContent = 'Checking and unpacking the new files…';
    $('updBar').hidden = false;
    $('updBar').classList.add('busy');
  } else if (phase === 'ready') {
    setIcon($('updIcon'), 'check');
    $('updTitle').textContent = 'Update ready';
    const busy = activeJobs();
    $('updMsg').textContent = `Restart LoadForge to finish installing version ${v}.${busy ? ' Your downloads pause and continue by themselves after the restart.' : ''}`;
    acts.push(Object.assign(document.createElement('span'), { className: 'spacer' }));
    acts.push(updButton('', 'Later', () => {
      state.updHidden = `ready:${v}`;
      renderUpdate(state.upd);
      toast('The update installs by itself the next time you open LoadForge.');
    }));
    acts.push(updButton('retry', 'Restart now', () => api.call('app-update-restart'), 'primary'));
  } else if (phase === 'failed') {
    setIcon($('updIcon'), 'warn');
    $('updTitle').textContent = 'The update did not finish';
    $('updMsg').textContent = `${st.error || 'Something went wrong.'} LoadForge still works as before.`;
    acts.push(Object.assign(document.createElement('span'), { className: 'spacer' }));
    acts.push(updButton('', 'Close', () => api.call('app-update-dismiss')));
    acts.push(updButton('retry', 'Try again', () => api.call('app-update-start'), 'primary'));
  } else if (phase === 'manual') {
    setIcon($('updIcon'), 'update');
    $('updTitle').textContent = `LoadForge ${v} is out`;
    $('updMsg').textContent = st.reason === 'runtime'
      ? 'This version needs a fresh install. Download the new Setup file from the download page and run it. Your settings and videos are kept.'
      : 'This version can only be installed with its Setup file. Download it from the download page and run it. Your settings and videos are kept.';
    acts.push(Object.assign(document.createElement('span'), { className: 'spacer' }));
    acts.push(updButton('', 'Later', () => api.call('app-update-dismiss')));
    acts.push(updButton('link', 'Open download page', () => api.call('app-update-page'), 'primary'));
  }
  card.classList.toggle('compact', phase === 'downloading' || phase === 'installing');
  $('updActs').replaceChildren(...acts);
  $('updActs').hidden = !acts.length;
}
api.on('app-update', renderUpdate);
$('updX').onclick = () => {
  const st = state.upd;
  if (st.phase === 'available' || st.phase === 'failed' || st.phase === 'manual') api.call('app-update-dismiss');
  else { state.updHidden = `${st.phase}:${st.version}`; renderUpdate(st); }
};

// A failed download explains why. One popup at a time; when several fail together the rest are counted in a note.
let failCount = 0;
let failNote = null;
api.on('job-failed', ({ id, title, error }) => {
  if (!error) return;
  if ($('drawer').classList.contains('open')) return; // the row in the panel already says why
  const named = { ...error, message: `“${title}” can't be downloaded. ${error.message}` };
  if (!$('error').open && !failCount) { showError(named, () => api.call('job-retry', id)); return; }
  failCount += 1;
  if (failNote) failNote.close();
  failNote = toast(`${failCount} more download${failCount === 1 ? '' : 's'} could not finish. Open Downloads to see why.`, {
    action: 'View', sticky: true, kind: 'bad',
    onAction: () => { failCount = 0; failNote = null; openDrawer(); },
    onDismiss: () => { failCount = 0; failNote = null; },
  });
});
$('error').addEventListener('close', () => { if (!state.errQueue.length && failNote === null) failCount = 0; });

// ---------- settings ----------
async function save(patch) {
  const r = await api.call('settings-set', patch);
  if (!r.ok) return showError(r.error);
  Object.assign(state.settings, r.data);
}
function fillSettings() {
  const s = state.settings;
  $('setFolder').value = s.folder;
  $('setFormat').value = s.format;
  $('setOrganize').value = s.organize;
  $('setSpeed').value = s.speedLimit;
  $('setTheme').value = s.theme;
  $('setOffer').checked = s.offerLinks;
  $('setNotify').checked = s.notify;
  $('setAuto').checked = s.autoUpdate;
  $('setAfter').value = s.afterDone;
  $('setParallel').value = String(s.parallel);
  $('setAppUpd').checked = s.appUpdates;
  $('setClip').checked = s.sendToClipForge;
  $('clipRow').hidden = !state.clipforge;
  $('shortcutRow').hidden = !s.canShortcut;
}
async function aboutText() {
  const v = await api.call('versions');
  $('aboutText').textContent = v.ok ? `LoadForge ${v.data.app}${v.data.publisher ? ` by ${v.data.publisher}` : ''} · downloader ${v.data.downloader || 'not installed yet'}` : '';
}
$('btnSettings').onclick = () => { fillSettings(); aboutText(); $('settings').showModal(); };
$('closeSettings').onclick = () => $('settings').close();
$('setChoose').onclick = async () => {
  const r = await api.call('choose-folder');
  if (!r.ok) return showError(r.error);
  if (r.data) { state.settings.folder = r.data; $('setFolder').value = r.data; $('folder').value = r.data; }
};
$('setFormat').onchange = () => { save({ format: $('setFormat').value }); $('format').value = $('setFormat').value; syncOptions(); };
$('setOrganize').onchange = async () => { await save({ organize: $('setOrganize').value }); folderHint(); };
$('setSpeed').onchange = () => save({ speedLimit: $('setSpeed').value });
$('setTheme').onchange = async () => { await save({ theme: $('setTheme').value }); applyTheme(); };
$('setOffer').onchange = () => save({ offerLinks: $('setOffer').checked });
$('setNotify').onchange = () => save({ notify: $('setNotify').checked });
$('setAuto').onchange = () => save({ autoUpdate: $('setAuto').checked });
$('setAppUpd').onchange = () => save({ appUpdates: $('setAppUpd').checked });
$('setClip').onchange = () => save({ sendToClipForge: $('setClip').checked });

// ---------- ClipForge ----------
// The "Open in ClipForge" buttons only show when an installed ClipForge has said where it is.
async function refreshClipForge() {
  const r = await api.call('clipforge-state');
  const on = !!(r.ok && r.data);
  if (on === !!state.clipforge) return;
  state.clipforge = on;
  for (const row of rows.values()) row.key = '';
  renderJobs();
}
api.on('window-focus', refreshClipForge);

// ---------- links sent from other apps, such as ThatsQuiteTRENDY ----------
function openSent(link) {
  if (!link) return;
  if ($('settings').open) $('settings').close();
  state.lastOffered = link;
  if (state.offer) state.offer.close();
  $('url').value = link;
  load();
}
api.on('incoming-link', openSent);
$('checkApp').onclick = async () => {
  $('checkApp').textContent = 'Checking…';
  const r = await api.call('app-update-check');
  $('checkApp').textContent = 'Check for updates';
  if (!r.ok) return showError(r.error);
  const st = r.data;
  state.updHidden = '';
  if (st.phase === 'none') toast(`You have the newest version of LoadForge (${st.version}).`);
  else if (st.phase === 'check-failed') toast(`Could not check for updates. ${st.error}`);
  else if (st.phase === 'off') toast('Update checks are not set up in this copy of LoadForge.');
  else { $('settings').close(); renderUpdate(st); }
};

// ---------- what happens when every download is done ----------
async function chooseAfter(value) {
  await save({ afterDone: value });
  $('afterSel').value = state.settings.afterDone;
  $('setAfter').value = state.settings.afterDone;
}
$('setAfter').onchange = () => chooseAfter($('setAfter').value);
$('afterSel').onchange = () => chooseAfter($('afterSel').value);

let afterTick = null;
function showCountdown(info) {
  clearInterval(afterTick);
  if (!info) { if ($('after').open) $('after').close(); return; }
  const shut = info.action === 'shutdown';
  $('afterTitle').textContent = shut ? 'Shutting down your computer' : 'Closing LoadForge';
  $('afterNow').textContent = shut ? 'Shut down now' : 'Close now';
  const total = info.seconds * 1000;
  const tick = () => {
    const left = Math.max(0, info.until - Date.now());
    const secs = Math.ceil(left / 1000);
    $('afterMsg').textContent = `All downloads are finished. ${shut ? 'Your computer will shut down' : 'LoadForge will close'} in ${secs} second${secs === 1 ? '' : 's'}.`;
    $('afterFill').style.width = `${Math.min(100, (1 - left / total) * 100)}%`;
  };
  tick();
  afterTick = setInterval(tick, 250);
  if (!$('after').open) $('after').showModal();
}
api.on('after-countdown', showCountdown);
$('afterCancel').onclick = () => api.call('after-cancel');
$('afterNow').onclick = () => api.call('after-now');
$('after').addEventListener('cancel', (e) => { e.preventDefault(); api.call('after-cancel'); }); // Esc cancels the countdown
$('makeShortcut').onclick = async () => {
  const r = await api.call('shortcut');
  if (!r.ok) return showError(r.error);
  $('makeShortcut').textContent = 'Added ✓';
};
$('updateNow').onclick = async () => {
  $('settings').close();
  const r = await updateTool();
  if (!r.ok) return showError(r.error);
  toast(`Downloader is up to date${r.data ? ` (${r.data})` : ''}`);
};

// ---------- offering a link you just copied ----------
async function checkClipboard() {
  if (!state.settings.offerLinks || $('error').open || $('settings').open || !$('setup').hidden) return;
  const r = await api.call('paste');
  if (!r.ok) return;
  const text = (r.data || '').trim();
  if (!/^https?:\/\/\S+$/i.test(text) || text.length > 1500) return;
  if (text === state.lastOffered || text === state.url || text === $('url').value.trim()) return;
  state.lastOffered = text;
  if (state.offer) state.offer.close();
  let shown;
  try { const u = new URL(text); shown = `${u.host}${u.pathname}${u.search}`; } catch { shown = text; }
  state.offer = toast(`Link copied: ${shown.length > 46 ? `${shown.slice(0, 45)}…` : shown}`, {
    action: 'Find video', sticky: true,
    onAction: () => { $('url').value = text; load(); },
  });
}
api.on('window-focus', checkClipboard);

// ---------- shortcuts and dropping links ----------
const typing = (el) => el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
window.addEventListener('keydown', async (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod || e.altKey || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (k === 'j') { e.preventDefault(); if ($('drawer').classList.contains('open')) closeDrawer(); else openDrawer(); }
  else if (k === 'l') { e.preventDefault(); closeDrawer(); $('url').focus(); $('url').select(); }
  else if (k === ',') { e.preventDefault(); $('btnSettings').click(); }
  else if (k === 'enter' && !$('go').disabled && !$('reveal').hidden) { e.preventDefault(); download(); }
  else if (k === 'v' && !typing(document.activeElement)) {
    // Paste works anywhere: no need to click the link bar first.
    e.preventDefault();
    const r = await api.call('paste');
    const text = r.ok ? (r.data || '').trim() : '';
    if (!/^https?:\/\/\S+$/i.test(text)) return toast('There is no link to paste. Copy a video link first.', { kind: 'info' });
    closeDrawer();
    $('url').value = text;
    load();
  }
});
function droppedLink(dt) {
  const raw = dt.getData('text/uri-list') || dt.getData('text/plain') || '';
  return raw.split(/\r?\n/).map((l) => l.trim()).find((l) => /^https?:\/\/\S+$/i.test(l)) || '';
}
let dragDepth = 0;
const hasLink = (e) => [...(e.dataTransfer?.types || [])].some((t) => t === 'text/uri-list' || t === 'text/plain');
window.addEventListener('dragenter', (e) => { if (!hasLink(e)) return; dragDepth += 1; $('dropZone').hidden = false; });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('dropZone').hidden = true; });
window.addEventListener('dragover', (e) => { if (hasLink(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('dropZone').hidden = true;
  const link = droppedLink(e.dataTransfer);
  if (!link) return toast('That was not a web link. Drag the address of a video page.', { kind: 'info' });
  closeDrawer();
  $('url').value = link;
  load();
});

// ---------- the link bar ----------
$('linkForm').addEventListener('submit', (e) => { e.preventDefault(); load(); });
$('stopProbe').onclick = () => reset();
$('url').addEventListener('paste', () => setTimeout(load, 0));
$('url').addEventListener('input', () => { if (state.info && $('url').value.trim() !== state.url) reset(); });
$('paste').onclick = async () => {
  const r = await api.call('paste');
  if (!r.ok || !r.data.trim()) return oops('Nothing to paste', 'Copy a video link first, then press Paste.');
  $('url').value = r.data.trim();
  load();
};

(async () => {
  setPhase('idle');
  const r = await api.call('init');
  if (r.ok) {
    state.settings = r.data;
    applyTheme();
    $('folder').value = r.data.folder;
    $('format').value = r.data.format;
    $('afterSel').value = r.data.afterDone;
    $('parallelSel').value = String(r.data.parallel);
    if (r.data.afterDone === 'shutdown') toast('LoadForge will shut down this computer when downloads finish.');
    state.browser = r.data.browser;
    if (!r.data.mac) document.querySelector('option.mac').remove();
  }
  syncOptions();
  const cf = await api.call('clipforge-state');
  state.clipforge = !!(cf.ok && cf.data);
  const j = await api.call('jobs-get');
  if (j.ok) { state.jobs = j.data; renderJobs(); }
  const u = await api.call('app-update-state');
  if (u.ok) renderUpdate(u.data);
  if (state.jobs.some((x) => x.status === 'paused')) {
    toast('Some downloads are paused from last time.', { action: 'Resume all', onAction: () => api.call('jobs-resume-all') });
  }
  $('url').focus();
  const sent = await api.call('incoming');
  if (sent.ok && sent.data) return openSent(sent.data); // load() runs setup itself
  await setup();
  checkClipboard();
})();
