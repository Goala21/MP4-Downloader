// Downloads the helper programs LoadForge relies on, the first time it runs.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const { Readable, Transform } = require('stream');
const { execFile } = require('child_process');

const win = process.platform === 'win32';
const exe = (n) => (win ? `${n}.exe` : n);
const FF = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1';

function catalogue() {
  const p = process.platform;
  const a = process.arch;
  const ytdlp = win ? 'yt-dlp.exe' : p === 'darwin' ? 'yt-dlp_macos' : a === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  const denoTarget = win ? 'x86_64-pc-windows-msvc'
    : `${a === 'arm64' ? 'aarch64' : 'x86_64'}-${p === 'darwin' ? 'apple-darwin' : 'unknown-linux-gnu'}`;
  const ffArch = `${p}-${win ? 'x64' : a}`;
  return [
    { name: 'yt-dlp', file: exe('yt-dlp'), url: `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ytdlp}` },
    { name: 'Deno', file: exe('deno'), zip: true, url: `https://github.com/denoland/deno/releases/latest/download/deno-${denoTarget}.zip` },
    { name: 'FFmpeg', file: exe('ffmpeg'), gz: true, url: `${FF}/ffmpeg-${ffArch}.gz` },
    { name: 'FFprobe', file: exe('ffprobe'), gz: true, url: `${FF}/ffprobe-${ffArch}.gz` },
  ];
}

// Reads one file out of a zip without needing any program on the computer (some Linux installs have no `unzip`).
function extractFromZip(zipPath, wanted, outPath) {
  const buf = fs.readFileSync(zipPath);
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('That download is not a valid zip file.');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) break;
    const method = buf.readUInt16LE(at + 10);
    const packed = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const noteLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    if (name === wanted) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + packed);
      fs.writeFileSync(outPath, method === 0 ? data : require('zlib').inflateRawSync(data));
      return;
    }
    at += 46 + nameLen + extraLen + noteLen;
  }
  throw new Error(`Could not find ${wanted} inside the download.`);
}

// Unpacks every file of a zip into a folder (used for app updates). Refuses paths that would leave the folder.
function extractAll(zipPath, outDir) {
  const buf = fs.readFileSync(zipPath);
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('The update is not a valid zip file.');
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const root = path.resolve(outDir);
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('The update zip is damaged.');
    const method = buf.readUInt16LE(at + 10);
    const packed = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const noteLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen).replace(/\\/g, '/');
    at += 46 + nameLen + extraLen + noteLen;
    const target = path.resolve(root, name);
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error('The update zip contains an unsafe path.');
    if (name.endsWith('/')) { fs.mkdirSync(target, { recursive: true }); continue; }
    if (![0, 8].includes(method)) throw new Error('The update zip uses an unsupported compression.');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + packed);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, method === 0 ? data : zlib.inflateRawSync(data));
  }
}

const run = (cmd, args) => new Promise((res, rej) =>
  execFile(cmd, args, { windowsHide: true }, (e) => (e ? rej(e) : res())));

async function fetchTool(tool, dir, fetchFn, onProgress) {
  const response = await fetchFn(tool.url);
  if (!response.ok) throw new Error(`Could not download ${tool.name} (HTTP ${response.status}).`);
  const total = Number(response.headers.get('content-length')) || 0;
  let got = 0;
  const counter = new Transform({
    transform(chunk, _enc, cb) {
      got += chunk.length;
      onProgress(total ? Math.min(100, (got / total) * 100) : 0);
      cb(null, chunk);
    },
  });
  const target = path.join(dir, tool.file);
  const partial = `${target}.part`;
  const download = tool.zip ? `${target}.zip` : partial;
  const stages = [Readable.fromWeb(response.body), counter];
  if (tool.gz) stages.push(zlib.createGunzip());
  stages.push(fs.createWriteStream(download));
  await pipeline(stages);
  if (tool.zip) {
    // Windows 10+ ships tar.exe, which reads zip files.
    if (win) await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', download, '-C', dir]);
    else {
      try { await run('unzip', ['-o', download, '-d', dir]); } catch { extractFromZip(download, tool.file, target); }
    }
    fs.rmSync(download, { force: true });
  } else {
    fs.renameSync(partial, target);
  }
  if (!win) fs.chmodSync(target, 0o755);
}

// `refresh` names tools to fetch again even when present (the old copy stays until the new one is ready).
async function ensureTools(dir, fetchFn, onStatus, refresh = []) {
  fs.mkdirSync(dir, { recursive: true });
  const missing = catalogue().filter((t) => refresh.includes(t.name) || !fs.existsSync(path.join(dir, t.file)));
  for (let i = 0; i < missing.length; i++) {
    const t = missing[i];
    await fetchTool(t, dir, fetchFn, (pct) => onStatus({ name: t.name, index: i + 1, count: missing.length, pct }));
  }
}

module.exports = { ensureTools, exe, extractFromZip, extractAll };
