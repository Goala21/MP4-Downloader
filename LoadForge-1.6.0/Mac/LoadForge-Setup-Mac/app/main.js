// Show a message instead of failing silently if something goes wrong at startup.
process.on('uncaughtException', (err) => {
  try { require('electron').dialog.showErrorBox('LoadForge hit a problem', String((err && err.stack) || err)); } catch { /* nothing more to do */ }
});

const { app, BrowserWindow, ipcMain, dialog, shell, net, session, clipboard, Menu, nativeTheme, Notification } = require('electron');
const fs = require('fs');
const os = require('os');
const { execFile, spawn } = require('child_process');
const path = require('path');
const { pathToFileURL } = require('url');
const { ensureTools, exe } = require('./lib/tools');
const engine = require('./lib/engine');
const { explain } = require('./lib/errors');
const { Jobs } = require('./lib/jobs');
const updater = require('./lib/updater');
const { AppUpdater } = require('./lib/appupdate');

const PKG = require('./package.json');
const VERSION = PKG.version; // app.getVersion() names the installed copy, which can be older than this one
const boot = global.downloadMe || { installedDir: __dirname, installedVersion: VERSION };

let win;
let jobs;
let quitting = false;
let updating = null; // while the downloader replaces itself, other work waits
let ytdlpVersion = '';
const previewHeaders = new Map(); // host -> headers the site expects
const toolDir = () => process.env.DOWNLOADME_TOOLS || path.join(app.getPath('userData'), 'tools');
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

const FORMATS = ['mp4', 'mkv', 'webm', 'mp3', 'm4a', 'wav'];
const DEFAULTS = {
  folder: '', format: 'mp4', browser: '', organize: 'none', speedLimit: '', theme: 'dark',
  offerLinks: true, autoUpdate: true, notify: true, afterDone: 'keep', lastUpdateCheck: 0,
  parallel: 1, appUpdates: true, skipVersion: '', sendToClipForge: false,
};
const CHECKS = {
  folder: (v) => typeof v === 'string' && path.isAbsolute(v) && fs.existsSync(v),
  format: (v) => FORMATS.includes(v),
  browser: (v) => ['', 'firefox', 'chrome', 'edge', 'safari', 'brave'].includes(v),
  organize: (v) => ['none', 'site', 'channel'].includes(v),
  speedLimit: (v) => v === '' || /^\d+(\.\d+)?[KM]$/.test(v),
  theme: (v) => ['dark', 'light', 'system'].includes(v),
  offerLinks: (v) => typeof v === 'boolean',
  autoUpdate: (v) => typeof v === 'boolean',
  notify: (v) => typeof v === 'boolean',
  afterDone: (v) => ['keep', 'close', 'shutdown'].includes(v),
  parallel: (v) => Number.isInteger(v) && v >= 1 && v <= 5,
  appUpdates: (v) => typeof v === 'boolean',
  skipVersion: (v) => typeof v === 'string' && v.length < 40,
  sendToClipForge: (v) => typeof v === 'boolean',
};

function settings() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { /* first start */ }
  return { ...DEFAULTS, ...saved };
}
function saveSettings(patch) {
  fs.writeFileSync(settingsFile(), JSON.stringify({ ...settings(), ...patch }));
}
// The installer leaves a small text file next to the app with the videos folder the person chose.
function installerFolder() {
  try {
    const raw = fs.readFileSync(path.join(process.resourcesPath, 'videos-folder.txt'));
    const text = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le') : raw.toString('utf8');
    const dir = text.replace(/^\uFEFF/, '').trim();
    return path.isAbsolute(dir) ? path.normalize(dir) : '';
  } catch { return ''; }
}
// Where videos go until the person picks another folder: the folder from the installer,
// otherwise a "LoadForge" folder inside Videos (made if it does not exist yet).
function defaultFolder() {
  for (const dir of [installerFolder(), path.join(app.getPath('videos'), 'LoadForge')].filter(Boolean)) {
    try { fs.mkdirSync(dir, { recursive: true }); return dir; } catch { /* try the next place */ }
  }
  return app.getPath('downloads');
}
const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };

function validUrl(value) {
  const url = new URL(String(value).trim());
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported URL');
  return url.href;
}

// Every request from the window returns { ok, data } or { ok: false, error }.
function handle(name, fn) {
  ipcMain.handle(name, async (_e, arg) => {
    try { return { ok: true, data: await fn(arg) }; }
    catch (err) {
      if (err.message === 'CANCELLED') return { ok: false, cancelled: true };
      return { ok: false, error: explain(err) };
    }
  });
}

// ---------- downloads ----------
function destination(spec, s) {
  let dir = spec.folder;
  if (s.organize === 'site' && spec.site) dir = path.join(dir, engine.safeName(spec.site));
  else if (s.organize === 'channel' && spec.uploader) dir = path.join(dir, engine.safeName(spec.uploader));
  if (spec.playlistTitle) dir = path.join(dir, engine.safeName(spec.playlistTitle) || 'Playlist');
  return dir;
}

function cleanSpec(raw, s) {
  const spec = raw || {};
  if (!FORMATS.includes(spec.format)) throw new Error(`Unknown format: ${spec.format}`);
  if (typeof spec.folder !== 'string' || !path.isAbsolute(spec.folder)) throw new Error('ENOENT: choose a destination folder');
  const parts = (spec.parts || []).map((p) => ({ start: Number(p.start), end: Number(p.end) }));
  if (parts.some((p) => !(p.start >= 0 && p.end > p.start))) throw new Error('Each part needs an end time after its start time.');
  const subs = spec.subs && ['file', 'embed'].includes(spec.subs.mode) && /^[\w.-]{1,24}$/.test(spec.subs.lang || '')
    ? { mode: spec.subs.mode, lang: spec.subs.lang } : null;
  const audio = {
    bitrate: ['0', '320K', '256K', '192K', '128K'].includes(spec.audio && spec.audio.bitrate) ? spec.audio.bitrate : '0',
    tags: !!(spec.audio && spec.audio.tags),
  };
  const text = (v, n) => String(v || '').slice(0, n);
  const url = validUrl(spec.url);
  const key = text(spec.key, 600) || engine.videoKey('', '', url);
  return {
    url,
    key,
    // The same video with the same choices is never queued twice.
    dedupe: [key, spec.format, Number(spec.height) || 0, parts.map((p) => `${p.start}-${p.end}`).join(','), spec.join ? 'j' : ''].join('|'),
    title: text(spec.title, 300) || 'Video',
    uploader: text(spec.uploader, 200),
    site: text(spec.site, 100),
    thumbnail: /^https?:\/\//i.test(spec.thumbnail || '') ? text(spec.thumbnail, 1000) : '',
    duration: Number(spec.duration) || 0,
    format: spec.format,
    height: Number(spec.height) || 0,
    parts,
    join: !!spec.join,
    browser: CHECKS.browser(spec.browser) ? spec.browser : '',
    subs,
    audio,
    filename: text(spec.filename, 200),
    folder: destination({ ...spec, folder: spec.folder }, s),
  };
}

// The speed limit is shared by the downloads that run at the same time.
function shareLimit(limit, n) {
  const m = /^(\d+(?:\.\d+)?)([KM])$/.exec(limit || '');
  if (!m || n <= 1) return limit || '';
  const kb = (Number(m[1]) * (m[2] === 'M' ? 1024 : 1)) / n;
  return `${Math.max(50, Math.round(kb))}K`;
}

function runJob(job, onProgress, hooks) {
  return Promise.resolve(updating).then(() => {
    const s = settings();
    const rateLimit = shareLimit(s.speedLimit, Math.max(1, s.parallel));
    return engine.download(toolDir(), { ...job, rateLimit }, onProgress, hooks);
  });
}

function onJobsChange(list) {
  send('jobs', list);
  // The title shows progress too, so it can be seen on the taskbar.
  if (win && !win.isDestroyed()) {
    const n = list.filter((j) => j.status === 'running').length;
    const known = list.filter((j) => j.status === 'running' && j.pct != null);
    const pct = known.length ? Math.round(known.reduce((a, j) => a + j.pct, 0) / known.length) : null;
    win.setTitle(n ? `${pct != null ? `${pct}% · ` : ''}${n} downloading · LoadForge` : 'LoadForge');
  }
  const run = list.filter((j) => j.status === 'running');
  let value = -1;
  if (run.length) {
    const known = run.filter((j) => j.pct != null);
    value = known.length ? known.reduce((a, j) => a + j.pct, 0) / known.length / 100 : 2;
  }
  if (win && !win.isDestroyed()) win.setProgressBar(value);
}

// ---------- what to do when every download is done ----------
// "keep" does nothing. "close" and "shutdown" first show a countdown that can be cancelled.
// Nothing happens unless at least one download finished and none of that batch failed or was cancelled.
const COUNTDOWN = { close: 10, shutdown: 60 };
let pendingAfter = null; // { action, until, timer }
let batchStart = 0; // when the current run of downloads began
const dryActions = () => !!process.env.DOWNLOADME_DRY_ACTIONS; // test mode: record the action instead of doing it

function cancelAfter() {
  if (!pendingAfter) return;
  clearTimeout(pendingAfter.timer);
  pendingAfter = null;
  send('after-countdown', null);
}
function newWork() { // called whenever downloads are added or retried
  cancelAfter();
  if (!jobs.activeCount()) batchStart = Date.now();
}

function shutDown() {
  const run = (cmd, args) => new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 30000 }, (err) => (err ? reject(err) : resolve()));
  });
  if (process.platform === 'win32') return run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'shutdown.exe'), ['/s', '/t', '0']);
  if (process.platform === 'darwin') return run('/usr/bin/osascript', ['-e', 'tell application "System Events" to shut down']);
  return run('systemctl', ['poweroff']).catch(() => run('loginctl', ['poweroff'])).catch(() => run('shutdown', ['-h', 'now']));
}

function runAfter(action) {
  pendingAfter = null;
  send('after-countdown', null);
  if (dryActions()) { (global.__afterDone ||= []).push(action); return; }
  if (action === 'close') { app.quit(); return; }
  shutDown().catch(() => send('toast', { text: 'LoadForge could not shut the computer down. Please shut it down yourself.' }));
}

function startAfter(action) {
  cancelAfter();
  const seconds = (dryActions() && Number(process.env.DOWNLOADME_AFTER_SECONDS)) || COUNTDOWN[action];
  pendingAfter = { action, until: Date.now() + seconds * 1000, timer: setTimeout(() => runAfter(action), seconds * 1000) };
  send('after-countdown', { action, seconds, until: pendingAfter.until });
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    if (process.platform === 'win32') win.flashFrame(true);
  }
  if (Notification.isSupported() && !dryActions()) {
    const note = new Notification({
      title: action === 'shutdown' ? 'Shutting down soon' : 'Closing LoadForge soon',
      body: `All downloads are finished. Open LoadForge within ${seconds} seconds to cancel.`,
    });
    note.on('click', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
    note.show();
  }
}

function afterAll() {
  const action = settings().afterDone;
  if (action === 'keep') return;
  if (jobs.pausedCount()) return; // something is only paused: not finished yet
  const batch = jobs.snapshot().filter((j) => j.addedAt >= batchStart);
  const done = batch.filter((j) => j.status === 'done').length;
  const bad = batch.filter((j) => j.status === 'failed' || j.status === 'cancelled').length;
  if (!done) return;
  if (bad) {
    send('toast', { text: `${bad === 1 ? 'One download' : `${bad} downloads`} did not finish, so LoadForge stayed open.` });
    return;
  }
  startAfter(action);
}

function onJobFinish(job) {
  if (job.status === 'done' && settings().sendToClipForge && clipForge()) {
    try { sendToClipForge(job.files); } catch { /* the file is still saved; nothing else to do */ }
  }
  if (!jobs.activeCount()) { try { afterAll(); } catch { /* never let this stop the queue */ } }
  if (job.status === 'failed') send('job-failed', { id: job.id, title: job.title, error: job.error });
  if (job.status === 'cancelled' || !win || win.isDestroyed()) return;
  if (win.isFocused()) return;
  if (process.platform === 'win32') win.flashFrame(true);
  if (!settings().notify || !Notification.isSupported()) return;
  const ok = job.status === 'done';
  const note = new Notification({ title: ok ? 'Download finished' : 'Download failed', body: job.title, silent: false });
  note.on('click', () => {
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
    if (ok && job.files[0]) shell.showItemInFolder(job.files[0]);
  });
  note.show();
}

// ---------- keeping the downloader current ----------
function maybeAutoUpdate() {
  const s = settings();
  const due = Date.now() - (s.lastUpdateCheck || 0) > 20 * 3600 * 1000;
  if (!s.autoUpdate || !due || updating || (jobs && jobs.activeCount())) return;
  const bin = path.join(toolDir(), exe('yt-dlp'));
  if (!fs.existsSync(bin)) return;
  updating = updater.selfUpdate(bin).then((r) => {
    if (r.ok) saveSettings({ lastUpdateCheck: Date.now() });
    if (r.after) ytdlpVersion = r.after;
    if (r.changed) send('toast', { text: `Downloader updated to ${r.after}` });
  }).catch(() => {}).finally(() => { updating = null; });
}

async function currentVersion() {
  if (!ytdlpVersion) ytdlpVersion = await updater.version(path.join(toolDir(), exe('yt-dlp')));
  return ytdlpVersion;
}

// ---------- requests from the window ----------
let setup;
handle('setup', async () => {
  setup ||= ensureTools(toolDir(), (u) => net.fetch(u), (s) => send('setup-progress', s))
    .finally(() => { setup = null; });
  await setup;
  maybeAutoUpdate();
});

handle('init', () => {
  const s = settings();
  const folder = CHECKS.folder(s.folder) ? s.folder : defaultFolder();
  return {
    ...s, folder,
    mac: process.platform === 'darwin',
    canShortcut: canShortcut(),
    appVersion: VERSION,
    updatesConfigured: appUpdater.configured(),
  };
});

handle('settings-set', (patch) => {
  const clean = {};
  for (const [key, value] of Object.entries(patch || {})) {
    if (!CHECKS[key]) throw new Error(`Unknown setting: ${key}`);
    if (!CHECKS[key](value)) throw new Error(`Invalid value for ${key}`);
    clean[key] = value;
  }
  saveSettings(clean);
  if (clean.parallel) jobs.pump();
  if (clean.appUpdates) setTimeout(() => checkAppUpdate(false), 500);
  if (clean.afterDone && pendingAfter && pendingAfter.action !== clean.afterDone) cancelAfter();
  if (clean.theme) nativeTheme.themeSource = clean.theme;
  return settings();
});

handle('paste', () => clipboard.readText());
handle('copy', (text) => { clipboard.writeText(String(text).slice(0, 20000)); });

// Details of one video inside a playlist, for its own settings. Several can load at once.
handle('probe-entry', async ({ url, browser, index }) => {
  await updating;
  const name = `entry:${Number(index) || 0}`;
  const info = await engine.probe(toolDir(), validUrl(url), browser, name);
  // Some sites do not say how long a video is. Read it from the video itself so parts can be chosen.
  if (!info.duration && info.preview && info.preview[0]) info.duration = await engine.measure(toolDir(), info.preview[0], `${name}:len`);
  delete info.preview;
  return info;
});

handle('probe', async ({ url, browser }) => {
  await updating;
  const info = await engine.probe(toolDir(), validUrl(url), browser);
  saveSettings({ browser: CHECKS.browser(browser) ? browser : '' }); // remembered only once it has worked
  for (const p of info.preview || []) previewHeaders.set(new URL(p.url).host, p.headers);
  if (info.preview) info.preview = info.preview.map((p) => p.url);
  return info;
});
handle('preview-file', async ({ url, browser }) => {
  await updating;
  const file = await engine.previewFile(toolDir(), validUrl(url), browser, (pct) => send('preview-progress', pct));
  return pathToFileURL(file).href;
});
handle('cancel', (name) => { if (['probe', 'preview'].includes(name)) engine.kill(name); });

handle('choose-folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: settings().folder || undefined });
  if (r.canceled) return null;
  saveSettings({ folder: r.filePaths[0] });
  return r.filePaths[0];
});

handle('jobs-get', () => jobs.snapshot().map((j) => (j.status === 'done' ? { ...j, missing: !(j.files[0] && fs.existsSync(j.files[0])) } : j)));
handle('jobs-add', (specs) => {
  const s = settings();
  const list = [].concat(specs || []).slice(0, 600).map((raw) => cleanSpec(raw, s));
  if (!list.length) throw new Error('Nothing to download.');
  const seen = new Set();
  const fresh = list.filter((spec) => {
    if (seen.has(spec.dedupe) || jobs.hasActive(spec.dedupe)) return false;
    seen.add(spec.dedupe);
    return true;
  });
  if (fresh.length) newWork();
  return { ids: fresh.map((spec) => jobs.add(spec)), skipped: list.length - fresh.length };
});
handle('job-cancel', (id) => jobs.cancel(id));
handle('job-pause', (id) => jobs.pause(id));
handle('jobs-retry-failed', () => {
  newWork();
  for (const j of jobs.snapshot().filter((x) => x.status === 'failed')) jobs.retry(j.id);
});
handle('job-resume', (id) => { newWork(); jobs.resume(id); });
handle('jobs-pause-all', () => jobs.pauseAll());
handle('jobs-resume-all', () => { newWork(); jobs.resumeAll(); });
handle('job-move', ({ id, before }) => jobs.move(String(id), before ? String(before) : ''));
handle('job-retry', (id) => { newWork(); jobs.retry(id); });
handle('job-remove', (id) => jobs.remove(id));
handle('jobs-clear', () => jobs.clearFinished());
handle('job-reveal', (id) => {
  const job = jobs.find(id);
  if (!job || !job.files[0] || !fs.existsSync(job.files[0])) throw new Error('ENOENT: that file has been moved or deleted');
  shell.showItemInFolder(job.files[0]);
});
handle('job-open', async (id) => {
  const job = jobs.find(id);
  if (!job || !job.files[0] || !fs.existsSync(job.files[0])) throw new Error('ENOENT: that file has been moved or deleted');
  const problem = await shell.openPath(job.files[0]);
  if (problem) throw new Error(problem);
});

handle('after-cancel', () => cancelAfter());
handle('after-now', () => { if (pendingAfter) { const action = pendingAfter.action; clearTimeout(pendingAfter.timer); runAfter(action); } });

handle('versions', async () => ({ publisher: PKG.author || '', app: VERSION, downloader: await currentVersion(), electron: process.versions.electron }));
handle('update', async () => {
  const run = ensureTools(toolDir(), (u) => net.fetch(u), (s) => send('setup-progress', s), ['yt-dlp']);
  updating = run.then(() => {}, () => {}).finally(() => { updating = null; });
  await run;
  ytdlpVersion = '';
  saveSettings({ lastUpdateCheck: Date.now() });
  return currentVersion();
});

// A desktop shortcut with the LoadForge icon (Windows).
function launcherTarget() {
  if (process.env.PORTABLE_EXECUTABLE_FILE) return process.env.PORTABLE_EXECUTABLE_FILE;
  return path.basename(process.execPath).toLowerCase() === 'electron.exe' ? '' : process.execPath;
}
const canShortcut = () => process.platform === 'win32' && !!launcherTarget();
handle('shortcut', () => {
  if (!canShortcut()) throw new Error('A shortcut cannot be made from here.');
  const target = launcherTarget();
  const icon = path.join(app.getPath('userData'), 'LoadForge.ico');
  fs.copyFileSync(path.join(__dirname, 'build', 'icon.ico'), icon); // must be a real file, not inside the app bundle
  const link = path.join(app.getPath('desktop'), 'LoadForge.lnk');
  const ok = shell.writeShortcutLink(link, 'create', { target, cwd: path.dirname(target), icon, iconIndex: 0, description: 'LoadForge' });
  if (!ok) throw new Error('EACCES: Windows would not create the shortcut.');
  return link;
});

// ---------- updating LoadForge itself ----------
const appUpdater = new AppUpdater({
  repo: (PKG.updates && PKG.updates.repo) || '',
  api: process.env.DOWNLOADME_UPDATE_API || '',
  fetchFn: (url, init) => (process.env.DOWNLOADME_UPDATE_API ? fetch(url, init) : net.fetch(url, init)),
  dir: path.join(app.getPath('userData'), 'app-updates'),
  current: VERSION,
  electron: process.versions.electron,
  onState: (state) => {
    send('app-update', state);
    // A gentle system notification when an update appears while LoadForge is in the background.
    if (state.phase === 'available' && !state.manual && win && !win.isDestroyed() && !win.isFocused() && Notification.isSupported() && !dryActions()) {
      const note = new Notification({ title: 'LoadForge update available', body: `Version ${state.version} is ready to download.` });
      note.on('click', () => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
      note.show();
    }
  },
});
let updateTimer = null;

async function checkAppUpdate(manual) {
  const s = settings();
  if (!manual && !s.appUpdates) return appUpdater.state;
  const state = await appUpdater.check({ manual });
  // A version the person chose to skip is only offered again when they check by hand.
  if (!manual && state.phase === 'available' && state.version === s.skipVersion) appUpdater.set({ phase: 'idle' });
  return appUpdater.state;
}

handle('app-update-state', () => appUpdater.state);
handle('app-update-check', () => checkAppUpdate(true));
handle('app-update-start', () => { appUpdater.download(); });
handle('app-update-cancel', () => appUpdater.cancel());
handle('app-update-skip', (version) => { saveSettings({ skipVersion: String(version || '').slice(0, 39) }); appUpdater.set({ phase: 'idle' }); });
handle('app-update-dismiss', () => { if (!['downloading', 'installing', 'ready'].includes(appUpdater.state.phase)) appUpdater.set({ phase: 'idle' }); });
handle('app-update-page', () => {
  const page = appUpdater.state.page || (appUpdater.repo ? `https://github.com/${appUpdater.repo}/releases/latest` : '');
  if (/^https:\/\//.test(page)) shell.openExternal(page);
});
// Restart into the new version. Running downloads are paused first and continue after the restart.
handle('app-update-restart', async () => {
  if (appUpdater.state.phase !== 'ready') return;
  if (dryActions()) { (global.__afterDone ||= []).push('restart'); return; }
  await jobs.pauseForRestart();
  quitting = true;
  app.relaunch();
  app.exit(0);
});

// ---------- links sent from other apps (downloadme://open?url=...) ----------
// ThatsQuiteTRENDY's "Send to LoadForge" opens a downloadme:// link. Windows starts LoadForge with it,
// or hands it to the copy that is already open. Only http and https video links are accepted.
const PROTOCOL = 'downloadme'; // kept from the DownloadMe days: ThatsQuiteTRENDY sends these
const PROTOCOLS = [PROTOCOL, 'loadforge'];
const primary = app.requestSingleInstanceLock();
let pendingLink = '';
let pageReady = false;
function linkFrom(args) {
  for (const a of args || []) {
    if (typeof a !== 'string' || !PROTOCOLS.some((p) => a.toLowerCase().startsWith(`${p}:`))) continue;
    try { return validUrl(new URL(a).searchParams.get('url') || ''); } catch { /* not a usable link */ }
  }
  return '';
}
function deliver(link) {
  if (!link) return;
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  if (pageReady) send('incoming-link', link); else pendingLink = link;
}
if (!primary) app.quit();
else {
  pendingLink = linkFrom(process.argv);
  app.on('second-instance', (_e, argv) => {
    const link = linkFrom(argv);
    if (link) deliver(link);
    else if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
}
app.on('open-url', (e, url) => { e.preventDefault(); deliver(linkFrom([url])); });
handle('incoming', () => { pageReady = true; const link = pendingLink; pendingLink = ''; return link; });

// ---------- sending finished videos to ClipForge ----------
// An installed ClipForge (0.15.0 or newer) leaves a note saying where it is. Without a usable note
// the ClipForge buttons stay hidden, so a mismatched pair of versions cannot break each other.
const CLIP_EXT = /\.(mp4|mkv|webm|mov|m4v|mp3|m4a|wav|aac|ogg|opus|flac|jpg|jpeg|png|webp)$/i;
function clipForge() {
  try {
    const note = JSON.parse(fs.readFileSync(path.join(app.getPath('appData'), 'ClipForge', 'app-link.json'), 'utf8'));
    if (note.app !== 'ClipForge' || !(Number(note.linkVersion) >= 1)) return null;
    if (typeof note.exe !== 'string' || !path.isAbsolute(note.exe) || !fs.existsSync(note.exe)) return null;
    const args = Array.isArray(note.args) && note.args.every((a) => typeof a === 'string') ? note.args : ['--import'];
    return { exe: note.exe, args, version: String(note.version || '') };
  } catch { return null; }
}
function sendToClipForge(files) {
  const cf = clipForge();
  if (!cf) throw new Error('ClipForge was not found. Install ClipForge 0.15 or newer, open it once, then try again.');
  const list = (files || []).filter((f) => typeof f === 'string' && CLIP_EXT.test(f) && fs.existsSync(f));
  if (!list.length) throw new Error('ENOENT: that file has been moved or deleted');
  if (dryActions()) { (global.__clipforge ||= []).push(list); return list.length; }
  const child = spawn(cf.exe, [...cf.args, ...list], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => send('toast', { text: 'ClipForge could not be opened.' }));
  child.unref();
  return list.length;
}
handle('clipforge-state', () => !!clipForge());
handle('clipforge-send', (id) => {
  const job = jobs.find(id);
  if (!job || job.status !== 'done') throw new Error('ENOENT: that file has been moved or deleted');
  return sendToClipForge(job.files);
});

// ---------- window ----------
// The window opens where it was last time, as long as that spot is still on a screen.
function savedBounds() {
  const b = settings().windowBounds;
  if (!b || !(b.width >= 760 && b.height >= 620)) return { width: 1040, height: 840 };
  const { screen } = require('electron');
  const visible = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80;
  });
  return visible ? { x: b.x, y: b.y, width: b.width, height: b.height } : { width: b.width, height: b.height };
}
function rememberBounds() {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  try { saveSettings({ windowBounds: { ...win.getNormalBounds(), maximized: win.isMaximized() } }); } catch { /* not important */ }
}

function createWindow() {
  win = new BrowserWindow({
    ...savedBounds(), minWidth: 760, minHeight: 620,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17181b' : '#f3f4f8', title: 'LoadForge', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  if (settings().windowBounds && settings().windowBounds.maximized) win.maximize();
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('focus', () => { send('window-focus'); maybeAutoUpdate(); });
  win.webContents.once('did-finish-load', () => {
    // This copy started fine, so boot.js may use it again next time.
    if (boot.updateDir) { try { fs.rmSync(path.join(boot.updateDir, '.starting'), { force: true }); } catch { /* ignore */ } }
  });
  win.on('close', rememberBounds);
  win.on('close', (e) => {
    if (quitting || !jobs.activeCount() || process.env.DOWNLOADME_NO_CONFIRM) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Keep downloading', 'Quit and pause them'], defaultId: 0, cancelId: 0, title: 'LoadForge',
      message: 'Downloads are still running.', detail: 'If you quit now, they pause. Open LoadForge again and press Resume to continue them where they stopped.',
    });
    if (choice === 0) e.preventDefault();
  });
}

if (process.platform === 'linux') app.setDesktopName('LoadForge.desktop'); // lets the desktop match the window to its menu entry

app.whenReady().then(() => {
  if (!primary) return; // a second copy that only passed on a link must not touch the open copy's files
  // The installer registers downloadme:// too; this keeps it pointing at this copy if LoadForge was moved.
  if (process.platform === 'win32' && launcherTarget()) {
    for (const p of PROTOCOLS) { try { app.setAsDefaultProtocolClient(p, launcherTarget(), []); } catch { /* not important enough to stop the app */ } }
  }
  nativeTheme.themeSource = settings().theme;
  jobs = new Jobs({
    file: path.join(app.getPath('userData'), 'downloads.json'),
    run: runJob,
    stop: (job) => engine.kill(`dl:${job.id}`),
    limit: () => settings().parallel,
    keep: engine.keepStage,
    drop: engine.dropStage,
    onChange: onJobsChange,
    onFinish: onJobFinish,
  });
  // Keep the Edit menu on Mac so Cmd+C / Cmd+V work.
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  else Menu.setApplicationMenu(null);
  session.defaultSession.webRequest.onBeforeSendHeaders((details, done) => {
    let extra;
    try { extra = previewHeaders.get(new URL(details.url).host); } catch { /* not a normal URL */ }
    done({ requestHeaders: { ...details.requestHeaders, ...(details.resourceType === 'media' ? extra : {}) } });
  });
  createWindow();
  appUpdater.tidy(__dirname); // never removes the copy that is running
  // Look for a new LoadForge shortly after starting, then every six hours.
  setTimeout(() => checkAppUpdate(false), Number(process.env.DOWNLOADME_UPDATE_DELAY) || 8000);
  updateTimer = setInterval(() => checkAppUpdate(false), 6 * 3600 * 1000);
  jobs.pump();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  if (!primary) return; // a second copy must not touch the open copy's downloads or files
  clearInterval(updateTimer);
  appUpdater.cancel();
  if (jobs) jobs.pauseForQuit(); // unfinished downloads keep what they have and continue next time
  ['probe', 'preview'].forEach(engine.kill);
  engine.killAll('dl:');
  engine.killAll('entry:');
  engine.cleanUp();
  for (const d of fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('downloadme-'))) {
    try { fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true }); } catch { /* in use */ }
  }
});
