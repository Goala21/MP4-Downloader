// Everything that talks to yt-dlp and ffmpeg.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { exe } = require('./tools');

const win = process.platform === 'win32';
const active = new Map(); // job name -> child process
const stages = new Set(); // half-finished download folders
const kept = new Set(); // staging folders of paused downloads: left in place so they can continue later
const AUDIO = ['mp3', 'm4a', 'wav'];

function baseArgs(toolDir, browser) {
  const args = ['--ignore-config', '--no-playlist', '--encoding', 'utf-8',
    '--ffmpeg-location', toolDir,
    '--js-runtimes', `deno:${path.join(toolDir, exe('deno'))}`];
  if (['firefox', 'chrome', 'edge', 'safari', 'brave'].includes(browser)) args.push('--cookies-from-browser', browser);
  return args;
}

function kill(job) {
  const child = active.get(job);
  if (!child) return;
  child.cancelled = true;
  if (win) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
  else { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } }
}

function killAll(prefix) {
  for (const name of [...active.keys()]) if (name.startsWith(prefix)) kill(name);
}

function run(job, cmd, args, onLine = () => {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      windowsHide: true,
      detached: !win, // lets cancel stop ffmpeg too
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    active.set(job, child);
    let out = '';
    let err = '';
    const reader = (isErr) => {
      let buf = '';
      return (data) => {
        const text = data.toString();
        if (isErr) err = (err + text).slice(-20000); else out += text;
        buf += text;
        const lines = buf.split(/[\r\n]+/);
        buf = lines.pop();
        lines.forEach(onLine);
      };
    };
    child.stdout.setEncoding('utf8').on('data', reader(false));
    child.stderr.setEncoding('utf8').on('data', reader(true));
    child.on('error', reject);
    child.on('close', (code) => {
      if (active.get(job) === child) active.delete(job);
      if (child.cancelled) return reject(new Error('CANCELLED'));
      if (code === 0) return resolve(out);
      reject(new Error(err || `The downloader stopped with code ${code}.`));
    });
  });
}

// A name that is safe to use as a file or folder name on Windows and Mac.
function safeName(text, max = 150) {
  let t = String(text || '').normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  t = Array.from(t).slice(0, max).join('').replace(/[. ]+$/, '').trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(t)) t = `_${t}`;
  return t;
}

function subtitleList(info) {
  const subs = [];
  for (const [lang, tracks] of Object.entries(info.subtitles || {})) {
    if (lang === 'live_chat') continue;
    subs.push({ lang, name: (tracks && tracks[0] && tracks[0].name) || '', auto: false });
  }
  // Automatic captions come in ~150 translated versions; only offer the one spoken in the video.
  for (const [lang, tracks] of Object.entries(info.automatic_captions || {})) {
    if (lang.endsWith('-orig')) subs.push({ lang, name: (tracks && tracks[0] && tracks[0].name) || '', auto: true });
  }
  return subs.slice(0, 80);
}

// One name per video, so the same video is never queued twice (playlists can list a video more than once,
// and the same link can be written in several ways).
function videoKey(site, id, url) {
  if (id) return `${String(site || '').toLowerCase()}:${id}`;
  try {
    const u = new URL(url);
    for (const p of ['list', 'index', 'pp', 't', 'si', 'feature', 'start_radio']) u.searchParams.delete(p);
    u.hash = '';
    return u.href.replace(/\/$/, '');
  } catch { return String(url || ''); }
}

// Why a playlist entry can be seen as unavailable before trying it.
function entryProblem(e) {
  const t = String(e.title || '');
  if (/^\[Private video\]$/i.test(t) || e.availability === 'private') return 'This video is private.';
  if (/^\[Deleted video\]$/i.test(t)) return 'This video was deleted.';
  if (/^\[Unavailable/i.test(t)) return 'This video is unavailable.';
  if (e.availability === 'subscriber_only') return 'Only channel members can watch this video.';
  if (e.availability === 'premium_only') return 'This video needs a paid subscription.';
  if (e.live_status === 'is_upcoming') return 'This video has not been released yet.';
  if (e.live_status === 'is_live') return 'This is a live stream that is still running.';
  return '';
}

function playlistInfo(info, site) {
  const entries = (info.entries || []).filter(Boolean);
  if (entries.some((e) => e._type === 'playlist')) throw new Error('NESTED');
  const seen = new Set();
  const list = [];
  let duplicates = 0;
  entries.forEach((e, i) => {
    const url = e.webpage_url || e.url || '';
    if (!/^https?:\/\//i.test(url)) return;
    const key = videoKey(e.ie_key || e.extractor_key || site, e.id, url);
    if (seen.has(key)) { duplicates += 1; return; }
    seen.add(key);
    list.push({
      index: i + 1,
      key,
      url,
      title: e.title || `Video ${i + 1}`,
      duration: Number(e.duration) || 0,
      thumbnail: e.thumbnail || (e.thumbnails && e.thumbnails.length ? e.thumbnails[e.thumbnails.length - 1].url : '') || '',
      problem: entryProblem(e),
    });
  });
  if (!list.length) throw new Error('No video formats found');
  return {
    kind: 'playlist',
    title: info.title || 'Playlist',
    uploader: info.uploader || info.channel || '',
    site,
    count: Number(info.playlist_count) || list.length,
    duplicates,
    entries: list,
    thumbnail: list[0].thumbnail,
  };
}

async function probe(toolDir, url, browser, name = 'probe') {
  kill(name);
  const out = await run(name, path.join(toolDir, exe('yt-dlp')), [...baseArgs(toolDir, browser),
    '--flat-playlist', '--playlist-end', '500', '-J', '--', url]);
  const info = JSON.parse(out);
  const site = info.extractor_key || info.extractor || '';
  if (info._type === 'playlist' || info._type === 'multi_video') return playlistInfo(info, site);
  if (info.is_live) throw new Error('LIVE');
  if (info.live_status === 'is_upcoming') throw new Error('UPCOMING');
  const formats = info.formats || [info];

  // A single file with picture and sound that the built-in player can stream.
  const playable = formats.filter((f) => f.url && /^(https?|m3u8)/.test(f.protocol || 'https')
    && f.vcodec !== 'none' && f.acodec !== 'none' && ['mp4', 'webm', 'mov', 'm4v'].includes(f.ext));
  const score = (f) => ((f.protocol || '').startsWith('m3u8') ? 10000 : 0) + Math.abs((f.height || 360) - 480);
  playable.sort((a, b) => score(a) - score(b));

  return {
    kind: 'video',
    key: videoKey(site, info.id, info.webpage_url || url),
    title: info.title || 'Untitled video',
    uploader: info.uploader || info.channel || info.extractor_key || '',
    site,
    duration: Number(info.duration) || 0,
    thumbnail: info.thumbnail || '',
    heights: [...new Set(formats.filter((f) => f.vcodec !== 'none' && f.height).map((f) => f.height))].sort((a, b) => b - a),
    sizes: estimateSizes(formats, Number(info.duration) || 0),
    subs: subtitleList(info),
    preview: playable.slice(0, 3).map((f) => ({ url: f.url, headers: f.http_headers || info.http_headers || {} })),
  };
}

// How long a video is, read straight from its file (for sites that do not say). 0 when unknown.
async function measure(toolDir, source, name) {
  const headers = Object.entries(source.headers || {}).map(([k, v]) => `${k}: ${v}\r\n`).join('');
  try {
    const timer = setTimeout(() => kill(name), 20000);
    const out = await run(name, path.join(toolDir, exe('ffprobe')), ['-v', 'error', ...(headers ? ['-headers', headers] : []),
      '-show_entries', 'format=duration', '-of', 'csv=p=0', source.url]).finally(() => clearTimeout(timer));
    const d = parseFloat(out);
    return Number.isFinite(d) && d > 0 ? d : 0;
  } catch { return 0; }
}

// Roughly how big the file will be at each quality (bytes), from what the site reports. Missing when unknown.
function estimateSizes(formats, duration) {
  const size = (f) => Number(f.filesize || f.filesize_approx) || (f.tbr && duration ? (f.tbr * 1000 / 8) * duration : 0);
  const audio = formats.filter((f) => f.vcodec === 'none' && f.acodec && f.acodec !== 'none').map(size).filter(Boolean);
  const bestAudio = audio.length ? Math.max(...audio) : 0;
  const out = { audio: bestAudio };
  for (const f of formats) {
    if (!f.height || f.vcodec === 'none') continue;
    const s = size(f);
    if (!s) continue;
    const total = s + (f.acodec === 'none' ? bestAudio : 0);
    out[f.height] = Math.max(out[f.height] || 0, total);
  }
  return out;
}

// Fallback preview: fetch a small copy to a temporary folder.
async function previewFile(toolDir, url, browser, onPct) {
  kill('preview');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downloadme-'));
  await run('preview', path.join(toolDir, exe('yt-dlp')), [
    ...baseArgs(toolDir, browser), '--newline', '--max-filesize', '400M',
    '-f', 'b[height<=480]/bv*[height<=480]+ba/w', '-S', 'vcodec:h264,acodec:aac',
    '--merge-output-format', 'mp4', '--recode-video', 'mp4',
    '-o', path.join(dir, 'preview.%(ext)s'), '--', url,
  ], (line) => {
    const m = line.match(/\[download\]\s+([\d.]+)%/);
    if (m) onPct(Number(m[1]));
  });
  const file = fs.readdirSync(dir).find((f) => f.endsWith('.mp4'));
  if (!file) throw new Error('No preview could be made for this video.');
  return path.join(dir, file);
}

function formatArgs(format, height, audio = {}) {
  const cap = height ? `[height<=${height}]` : '';
  const tags = audio.tags ? ['--embed-metadata', '--embed-thumbnail', '--convert-thumbnails', 'jpg'] : [];
  switch (format) {
    case 'mp3': return ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', audio.bitrate || '0', ...tags];
    case 'm4a': return ['-f', 'ba[ext=m4a]/ba/b', '-x', '--audio-format', 'm4a', ...tags];
    case 'wav': return ['-f', 'ba/b', '-x', '--audio-format', 'wav'];
    case 'mkv': return ['-f', `bv*${cap}+ba/b${cap}/bv*+ba/b`, '--merge-output-format', 'mkv', '--remux-video', 'mkv'];
    case 'webm': return ['-f', `bv*[ext=webm]${cap}+ba[ext=webm]/bv*${cap}+ba/b${cap}/bv*+ba/b`, '--recode-video', 'webm',
      '--postprocessor-args', 'VideoConvertor:-deadline good -cpu-used 4 -row-mt 1'];
    case 'mp4': return ['-f', `bv*${cap}+ba/b${cap}/bv*+ba/b`, '-S', 'res,vcodec:h264,acodec:aac',
      '--merge-output-format', 'mp4', '--recode-video', 'mp4'];
    default: throw new Error(`Unknown format: ${format}`);
  }
}

function subtitleArgs(subs, format) {
  if (!subs || !subs.lang || !['file', 'embed'].includes(subs.mode) || AUDIO.includes(format)) return [];
  const args = ['--write-subs', '--sub-langs', subs.lang, '--convert-subs', 'srt'];
  if (subs.lang.endsWith('-orig')) args.push('--write-auto-subs');
  if (subs.mode === 'embed') args.push('--embed-subs');
  return args;
}

const clock = (s) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return [h, m, sec].map((n) => String(n).padStart(2, '0')).join('.');
};
const seconds = (t) => t.split(':').reduce((acc, n) => acc * 60 + Number(n), 0);

// Never overwrite an existing file.
function freeName(file) {
  const { dir, name, ext } = path.parse(file);
  let candidate = file;
  for (let i = 2; fs.existsSync(candidate); i++) candidate = path.join(dir, `${name} (${i})${ext}`);
  return candidate;
}

function remove(stage) {
  try { fs.rmSync(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); stages.delete(stage); kept.delete(stage); } catch { /* locked on Windows */ }
}
const cleanUp = () => stages.forEach((s) => { if (!kept.has(s)) remove(s); });
// A paused download keeps what it has so far.
const keepStage = (stage) => { if (stage) kept.add(stage); };
// Stopping a download for good deletes what it had so far. Only our own hidden staging folders are ever removed.
function dropStage(stage) {
  if (!stage || !/^\.downloadme-/.test(path.basename(stage))) return;
  kept.delete(stage);
  remove(stage);
}

// hooks.onStage(folder) records the staging folder; hooks.onPart(i, file) records each finished part,
// so a paused download continues where it stopped instead of starting again.
async function download(toolDir, job, onProgress, hooks = {}) {
  const { url, format, height, folder, parts, join, browser, audio, subs, filename, rateLimit } = job;
  const name = `dl:${job.id}`;
  fs.mkdirSync(folder, { recursive: true });
  fs.accessSync(folder, fs.constants.W_OK);
  // Work in a hidden staging folder so failures leave nothing half-finished behind.
  const reuse = job.stage && path.dirname(job.stage) === folder && /^\.downloadme-/.test(path.basename(job.stage)) && fs.existsSync(job.stage);
  const stage = reuse ? job.stage : fs.mkdtempSync(path.join(folder, '.downloadme-'));
  stages.add(stage);
  kept.delete(stage);
  if (hooks.onStage) hooks.onStage(stage);
  try {
    const list = parts && parts.length ? parts : [null];
    const files = [];
    const custom = safeName(filename);
    const done = Array.isArray(job.doneParts) ? job.doneParts : [];
    for (let i = 0; i < list.length; i++) {
      const part = list[i];
      if (done[i] && path.dirname(done[i]) === stage && fs.existsSync(done[i])) { files.push(done[i]); continue; }
      const label = list.length > 1 ? `Part ${i + 1} of ${list.length}` : 'Downloading';
      const tag = AUDIO.includes(format) ? '' : '%(height& {}p|)s';
      const range = part ? ` ${clock(part.start)}-${clock(part.end)}` : '';
      const stem = custom ? custom.replace(/%/g, '%%') : `%(title).120B${tag}`;
      const args = [...baseArgs(toolDir, browser), ...formatArgs(format, height, audio || {}),
        ...(part ? [] : subtitleArgs(subs, format)),
        '--newline', '--progress', '--no-quiet', '--windows-filenames',
        '--progress-template', 'download:PROG|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
        '--print', 'after_move:FILE|%(filepath)s',
        '-o', path.join(stage.replace(/%/g, '%%'), `${stem}${range}.%(ext)s`)];
      if (rateLimit) args.push('--limit-rate', rateLimit);
      if (part) args.push('--download-sections', `*${part.start.toFixed(2)}-${part.end.toFixed(2)}`, '--force-keyframes-at-cuts');
      let file = '';
      onProgress({ label, pct: null, detail: 'Starting…' });
      await run(name, path.join(toolDir, exe('yt-dlp')), [...args, '--', url], (line) => {
        let m;
        if (line.startsWith('FILE|')) file = line.slice(5);
        else if (line.startsWith('PROG|')) {
          const [, pct, speed, eta] = line.split('|').map((s) => s.trim());
          onProgress({ label, pct: parseFloat(pct) || 0, detail: `${speed} · ${eta} left` });
        } else if (part && (m = line.match(/time=(\d+:\d+:[\d.]+)/))) {
          const pct = Math.min(100, (seconds(m[1]) / (part.end - part.start)) * 100);
          onProgress({ label, pct, detail: 'Cutting your selection' });
        } else if (/^\[(Merger|ExtractAudio|VideoConvertor|VideoRemuxer|EmbedSubtitle|EmbedThumbnail|Metadata)\]/.test(line)) {
          onProgress({ label, pct: null, detail: 'Finishing… this can take a while' });
        }
      });
      if (!file || !fs.existsSync(file)) throw new Error('The download finished but no file was produced.');
      files.push(file);
      if (hooks.onPart) hooks.onPart(i, file);
    }

    let results = files;
    const listFile = path.join(stage, 'list.txt');
    if (join && files.length > 1) {
      onProgress({ label: 'Joining parts', pct: null, detail: '' });
      fs.writeFileSync(listFile, files.map((f) => `file '${path.basename(f).replace(/'/g, "'\\''")}'`).join('\n'));
      const ext = path.extname(files[0]);
      const joined = path.join(stage, `${path.basename(files[0], ext).replace(/ \d\d\.\d\d\.\d\d-\d\d\.\d\d\.\d\d$/, '')} (joined)${ext}`);
      await run(name, path.join(toolDir, exe('ffmpeg')),
        ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-map', '0', '-c', 'copy', joined]);
      results = [joined];
    }

    // Anything else made next to the video (subtitle files) travels with it and shares its new name.
    const used = new Set([...files, ...results, listFile]);
    const extras = fs.readdirSync(stage).map((f) => path.join(stage, f))
      .filter((f) => !used.has(f) && fs.statSync(f).isFile() && !/\.(part|ytdl|temp)$/i.test(f)
        && !(subs && subs.mode === 'embed' && /\.(srt|vtt|ass)$/i.test(f))); // already inside the video

    const moved = results.map((f) => {
      const dest = freeName(path.join(folder, path.basename(f)));
      fs.renameSync(f, dest);
      return dest;
    });
    if (moved.length === 1) {
      const oldStem = path.basename(results[0], path.extname(results[0]));
      const newStem = path.basename(moved[0], path.extname(moved[0]));
      for (const f of extras) {
        const name = path.basename(f);
        const target = name.startsWith(oldStem) ? newStem + name.slice(oldStem.length) : name;
        fs.renameSync(f, freeName(path.join(folder, target)));
      }
    } else {
      for (const f of extras) fs.renameSync(f, freeName(path.join(folder, path.basename(f))));
    }
    return moved;
  } finally {
    if (!kept.has(stage)) remove(stage);
  }
}

module.exports = {
  probe, measure, previewFile, download, kill, killAll, cleanUp, keepStage, dropStage, safeName, formatArgs, subtitleArgs, videoKey,
};
