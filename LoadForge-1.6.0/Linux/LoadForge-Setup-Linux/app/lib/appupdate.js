// Keeps LoadForge itself up to date. New versions are published as GitHub releases that carry a small
// "LoadForge-<version>-update.zip" with the app's own files. The Electron runtime stays as installed.
// A finished update is unpacked into <userData>/app-updates/<version>; boot.js starts the newest one.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { extractAll } = require('./tools');

const ASSET = /^(?:LoadForge|DownloadMe)-(\d+\.\d+\.\d+)-update\.zip$/i;

function compare(a, b) {
  const x = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const y = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

class AppUpdater {
  // fetchFn(url, init) -> Response. dir: where finished updates live. current: the running version.
  constructor({ repo, api, fetchFn, dir, current, electron, onState }) {
    Object.assign(this, { repo, api, fetchFn, dir, current, electron, onState });
    this.state = { phase: 'idle' };
    this.abort = null;
  }

  configured() { return !!(this.api || /^[\w.-]+\/[\w.-]+$/.test(this.repo || '')); }
  set(state) { this.state = state; this.onState(state); }

  // A finished, unpacked update that is newer than what is running (installed on the next start).
  readyVersion() {
    let best = '';
    try {
      for (const name of fs.readdirSync(this.dir)) {
        const d = path.join(this.dir, name);
        if (!fs.existsSync(path.join(d, '.complete')) || fs.existsSync(path.join(d, '.failed'))) continue;
        const v = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).version;
        if (compare(v, this.current) > 0 && (!best || compare(v, best) > 0)) best = v;
      }
    } catch { /* no updates folder yet */ }
    return best;
  }

  // Removes leftovers: half-finished downloads and versions that are no longer newer than the running one.
  tidy(runningDir) {
    try {
      for (const name of fs.readdirSync(this.dir)) {
        const d = path.join(this.dir, name);
        if (path.resolve(d) === path.resolve(runningDir)) continue;
        let old = name.startsWith('.');
        try { old ||= compare(JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).version, this.current) <= 0; } catch { old = true; }
        if (old) fs.rmSync(d, { recursive: true, force: true });
      }
    } catch { /* nothing to tidy */ }
  }

  async latest() {
    const url = this.api || `https://api.github.com/repos/${this.repo}/releases/latest`;
    const r = await this.fetchFn(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'LoadForge-updater' } });
    if (r.status === 404) throw new Error('No published release was found on the update page yet.');
    if (!r.ok) throw new Error(`The update server answered with HTTP ${r.status}.`);
    const rel = await r.json();
    const version = String(rel.tag_name || '').replace(/^v/i, '');
    const assets = rel.assets || [];
    const zip = assets.find((a) => ASSET.test(a.name || ''));
    let sha256 = /^sha256:([0-9a-f]{64})$/i.test((zip && zip.digest) || '') ? zip.digest.slice(7).toLowerCase() : '';
    if (zip && !sha256) {
      const sum = assets.find((a) => a.name === `${zip.name}.sha256`);
      if (sum) {
        const t = await (await this.fetchFn(sum.browser_download_url, { headers: { 'User-Agent': 'LoadForge-updater' } })).text();
        sha256 = (t.match(/[0-9a-f]{64}/i) || [''])[0].toLowerCase();
      }
    }
    return {
      version,
      notes: String(rel.body || '').replace(/\r/g, '').slice(0, 4000),
      page: rel.html_url || (this.repo ? `https://github.com/${this.repo}/releases/latest` : ''),
      url: zip ? zip.browser_download_url : '',
      size: zip ? Number(zip.size) || 0 : 0,
      sha256,
    };
  }

  // Looks for a newer version. Returns the state it ends in.
  async check({ manual = false } = {}) {
    if (!this.configured()) { this.set({ phase: 'off' }); return this.state; }
    if (['downloading', 'installing'].includes(this.state.phase)) return this.state;
    const ready = this.readyVersion();
    if (ready) { this.set({ phase: 'ready', version: ready }); return this.state; }
    if (manual) this.set({ phase: 'checking' });
    let info;
    try { info = await this.latest(); } catch (err) {
      this.set(manual ? { phase: 'check-failed', error: String(err.message || err) } : { phase: 'idle' });
      return this.state;
    }
    if (!info.version || compare(info.version, this.current) <= 0) { this.set({ phase: 'none', manual, version: this.current }); return this.state; }
    this.info = info;
    if (!info.url || !info.sha256) this.set({ phase: 'manual', version: info.version, notes: info.notes, page: info.page, manual });
    else this.set({ phase: 'available', version: info.version, notes: info.notes, size: info.size, page: info.page, manual });
    return this.state;
  }

  cancel() { if (this.abort) this.abort.abort(); }

  // Downloads, checks and unpacks the update. It is used the next time LoadForge starts.
  async download() {
    const info = this.info;
    if (!info || !info.url) return;
    if (['downloading', 'installing'].includes(this.state.phase)) return;
    fs.mkdirSync(this.dir, { recursive: true });
    const zipFile = path.join(this.dir, `.download-${info.version}.zip`);
    const staging = path.join(this.dir, `.unpack-${info.version}`);
    const final = path.join(this.dir, info.version);
    this.abort = new AbortController();
    const base = { version: info.version, notes: info.notes, page: info.page };
    this.set({ ...base, phase: 'downloading', got: 0, total: info.size, pct: 0 });
    try {
      const r = await this.fetchFn(info.url, { signal: this.abort.signal, headers: { 'User-Agent': 'LoadForge-updater' } });
      if (!r.ok) throw new Error(`The update could not be downloaded (HTTP ${r.status}).`);
      const total = Number(r.headers.get('content-length')) || info.size || 0;
      const hash = crypto.createHash('sha256');
      const out = fs.createWriteStream(zipFile);
      let got = 0;
      let last = 0;
      const reader = r.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        hash.update(value);
        got += value.length;
        if (!out.write(value)) await new Promise((res) => out.once('drain', res));
        if (Date.now() - last > 150) {
          last = Date.now();
          this.set({ ...base, phase: 'downloading', got, total, pct: total ? Math.min(100, (got / total) * 100) : null });
        }
      }
      await new Promise((res, rej) => { out.end(); out.on('finish', res); out.on('error', rej); });
      this.set({ ...base, phase: 'installing' });
      if (hash.digest('hex') !== info.sha256) throw new Error('The update was damaged on the way (its checksum does not match). Please try again.');
      fs.rmSync(staging, { recursive: true, force: true });
      extractAll(zipFile, staging);
      const pkg = JSON.parse(fs.readFileSync(path.join(staging, 'package.json'), 'utf8'));
      if (pkg.version !== info.version || !fs.existsSync(path.join(staging, pkg.main || 'main.js'))) throw new Error('The update does not contain a complete copy of LoadForge.');
      const needs = pkg.devDependencies && pkg.devDependencies.electron;
      if (needs && compare(needs.replace(/^[^\d]*/, ''), this.electron) > 0) {
        fs.rmSync(staging, { recursive: true, force: true });
        this.set({ ...base, phase: 'manual', reason: 'runtime' });
        return;
      }
      fs.writeFileSync(path.join(staging, '.complete'), new Date().toISOString());
      fs.rmSync(final, { recursive: true, force: true });
      fs.renameSync(staging, final);
      this.set({ ...base, phase: 'ready' });
    } catch (err) {
      const cancelled = this.abort && this.abort.signal.aborted;
      fs.rmSync(staging, { recursive: true, force: true });
      this.set(cancelled ? { ...base, phase: 'available', size: info.size } : { ...base, phase: 'failed', error: String((err && err.message) || err) });
    } finally {
      fs.rmSync(zipFile, { force: true });
      this.abort = null;
    }
  }
}

module.exports = { AppUpdater, compare };
