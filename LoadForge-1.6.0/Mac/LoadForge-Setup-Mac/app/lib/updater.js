// Keeps yt-dlp current: video sites change often and an old copy stops working.
const { spawn } = require('child_process');

function runOnce(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try { child = spawn(cmd, args, { windowsHide: true }); } catch { return resolve({ code: -1, out: '' }); }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', () => { clearTimeout(timer); resolve({ code: -1, out }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

async function version(bin) {
  const r = await runOnce(bin, ['--version'], 20000);
  return r.code === 0 ? r.out.trim().split('\n')[0] : '';
}

// Asks yt-dlp to update itself. Only replaces the file when a newer version exists.
async function selfUpdate(bin) {
  const before = await version(bin);
  if (!before) return { ok: false, changed: false, before, after: '' };
  const r = await runOnce(bin, ['--ignore-config', '-U'], 180000);
  const after = (await version(bin)) || before;
  return { ok: r.code === 0, changed: after !== before, before, after };
}

module.exports = { version, selfUpdate };
