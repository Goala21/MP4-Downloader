// Starts the newest copy of LoadForge: the installed one, or a newer one that LoadForge downloaded
// for itself (in <userData>/app-updates/<version>). If an update fails to start, the installed copy is used.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { compare } = require('./lib/appupdate');

const own = require('./package.json');

function newest() {
  if (process.env.DOWNLOADME_IGNORE_UPDATES) return null;
  const root = path.join(app.getPath('userData'), 'app-updates');
  let best = null;
  let names = [];
  try { names = fs.readdirSync(root); } catch { return null; }
  for (const name of names) {
    const dir = path.join(root, name);
    try {
      if (!fs.existsSync(path.join(dir, '.complete')) || fs.existsSync(path.join(dir, '.failed'))) continue;
      // It was started before and never finished opening its window: do not try it again.
      if (fs.existsSync(path.join(dir, '.starting'))) { fs.renameSync(path.join(dir, '.starting'), path.join(dir, '.failed')); continue; }
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      if (compare(pkg.version, own.version) <= 0) continue;
      if (!best || compare(pkg.version, best.version) > 0) best = { dir, version: pkg.version };
    } catch { /* skip a broken folder */ }
  }
  return best;
}

// LoadForge used to be called DownloadMe. The first time LoadForge starts, it takes over DownloadMe's
// settings, download list and video tools, so nothing has to be set up again.
function migrate() {
  try {
    const appData = app.getPath('appData');
    const now = app.getPath('userData');
    const old = path.join(appData, 'DownloadMe');
    if (path.resolve(now) === path.resolve(old) || !fs.existsSync(old) || fs.existsSync(path.join(now, 'settings.json'))) return;
    fs.mkdirSync(now, { recursive: true });
    for (const f of ['settings.json', 'downloads.json']) {
      if (fs.existsSync(path.join(old, f))) fs.copyFileSync(path.join(old, f), path.join(now, f));
    }
    if (fs.existsSync(path.join(old, 'tools')) && !fs.existsSync(path.join(now, 'tools'))) {
      fs.cpSync(path.join(old, 'tools'), path.join(now, 'tools'), { recursive: true });
    }
    fs.writeFileSync(path.join(now, 'moved-from-downloadme.txt'), new Date().toISOString());
  } catch { /* starting fresh is fine too */ }
}

function start() {
  // Already chosen by the installed copy's boot.js: this copy is the update, so just run it.
  if (global.downloadMe) { require('./main.js'); return; }
  global.downloadMe = { installedDir: __dirname, installedVersion: own.version };
  migrate();
  const pick = newest();
  if (pick) {
    try {
      fs.writeFileSync(path.join(pick.dir, '.starting'), String(Date.now()));
      global.downloadMe.updateDir = pick.dir;
      require(path.join(pick.dir, 'main.js'));
      return;
    } catch (err) {
      try { fs.renameSync(path.join(pick.dir, '.starting'), path.join(pick.dir, '.failed')); } catch { /* ignore */ }
      global.downloadMe.updateDir = '';
      global.downloadMe.updateError = String((err && err.stack) || err);
    }
  }
  require('./main.js');
}
start();
