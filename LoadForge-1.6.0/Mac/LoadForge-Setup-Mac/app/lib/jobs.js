// The downloads list: runs jobs (one or several at a time), remembers finished ones,
// and lets the person pause, continue, stop and reorder them.
const fs = require('fs');
const crypto = require('crypto');
const { explain } = require('./errors');

const KEEP_FINISHED = 200;
const ACTIVE = ['queued', 'running', 'paused'];

class Jobs {
  // run(job, onProgress, hooks) -> Promise<string[]> (files); stop(job) ends a running one.
  // limit() says how many may run at the same time. keep(stage) / drop(stage) keep or delete a staging folder.
  constructor({ file, run, stop, limit, keep, drop, onChange, onFinish }) {
    Object.assign(this, {
      file, runJob: run, stopJob: stop, limit: limit || (() => 1), keep: keep || (() => {}), drop: drop || (() => {}), onChange, onFinish,
    });
    this.jobs = [];
    this.running = new Map(); // id -> job
    this.timer = null;
    this.saveTimer = null;
    this.load();
  }

  load() {
    try { this.jobs = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.jobs = []; }
    if (!Array.isArray(this.jobs)) this.jobs = [];
    for (const job of this.jobs) {
      if (job.status === 'running' || job.status === 'queued') {
        // LoadForge was closed while this one was running or waiting. Keep it so it can continue.
        Object.assign(job, { status: 'paused', label: 'Paused', detail: '' });
      }
      if (job.status === 'paused' && job.resumeOnStart) Object.assign(job, { status: 'queued', label: 'Waiting' });
      delete job.resumeOnStart;
      delete job.pauseRequested;
      delete job.stopRequested;
      if (job.stage && job.status !== 'done') this.keep(job.stage);
    }
  }

  save(now = false) {
    clearTimeout(this.saveTimer);
    const write = () => {
      try { fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.jobs)); fs.renameSync(`${this.file}.tmp`, this.file); } catch { /* disk problem: history just will not persist */ }
    };
    if (now) write(); else this.saveTimer = setTimeout(write, 400);
  }

  emit(now = true) {
    if (now) { clearTimeout(this.timer); this.timer = null; this.onChange(this.snapshot()); return; }
    if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.onChange(this.snapshot()); }, 200);
  }

  snapshot() {
    const order = this.jobs.filter((j) => j.status === 'queued' || j.status === 'paused');
    return this.jobs.map((j) => ({ ...j, order: order.indexOf(j) }));
  }
  find(id) { return this.jobs.find((j) => j.id === id); }
  activeCount() { return this.jobs.filter((j) => j.status === 'queued' || j.status === 'running').length; }
  pausedCount() { return this.jobs.filter((j) => j.status === 'paused').length; }
  runningList() { return [...this.running.values()]; }
  // Is this video (with these settings) already waiting, running or paused?
  hasActive(key) { return !!key && this.jobs.some((j) => ACTIVE.includes(j.status) && j.dedupe === key); }

  add(spec) {
    const job = {
      ...spec, id: crypto.randomUUID(), status: 'queued', pct: 0, label: 'Waiting', detail: '', files: [], error: null, addedAt: Date.now(),
    };
    this.jobs.push(job);
    this.save(); this.emit(); this.pump();
    return job.id;
  }

  retry(id) {
    const job = this.find(id);
    if (!job || !['failed', 'cancelled'].includes(job.status)) return;
    if (this.hasActive(job.dedupe)) return;
    if (job.stage) this.drop(job.stage);
    Object.assign(job, { status: 'queued', pct: 0, label: 'Waiting', detail: '', error: null, files: [], stage: '', doneParts: [], addedAt: Date.now() });
    this.jobs = [...this.jobs.filter((j) => j !== job), job];
    this.save(); this.emit(); this.pump();
  }

  // Pausing a running download stops it but keeps what it has downloaded so far.
  pause(id) {
    const job = this.find(id);
    if (!job) return;
    if (job.status === 'queued') {
      Object.assign(job, { status: 'paused', label: 'Paused', detail: '' });
      this.save(); this.emit();
    } else if (job.status === 'running' && !job.stopRequested && !job.pauseRequested) {
      job.pauseRequested = true;
      job.label = 'Pausing'; job.detail = '';
      if (job.stage) this.keep(job.stage);
      this.emit();
      this.stopJob(job);
    }
  }

  resume(id) {
    const job = this.find(id);
    if (!job || job.status !== 'paused') return;
    Object.assign(job, { status: 'queued', label: 'Waiting', detail: '' });
    this.save(); this.emit(); this.pump();
  }

  pauseAll() { for (const j of [...this.jobs]) if (j.status === 'queued' || j.status === 'running') this.pause(j.id); }
  resumeAll() {
    for (const j of this.jobs) if (j.status === 'paused') Object.assign(j, { status: 'queued', label: 'Waiting', detail: '' });
    this.save(); this.emit(); this.pump();
  }

  // Stopping deletes whatever had been downloaded for it so far.
  cancel(id) {
    const job = this.find(id);
    if (!job) return;
    if (job.status === 'queued' || job.status === 'paused') {
      if (job.stage) this.drop(job.stage);
      Object.assign(job, { status: 'cancelled', label: 'Stopped', detail: '', stage: '', doneParts: [], finishedAt: Date.now() });
      this.save(); this.emit();
    } else if (job.status === 'running') {
      job.stopRequested = true;
      job.pauseRequested = false;
      job.label = 'Stopping'; job.detail = '';
      this.emit();
      this.stopJob(job);
    }
  }

  remove(id) {
    const job = this.find(id);
    if (!job || job.status === 'running') return;
    if (job.stage && job.status !== 'done') this.drop(job.stage);
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.save(); this.emit();
  }

  clearFinished() {
    this.jobs = this.jobs.filter((j) => ACTIVE.includes(j.status));
    this.save(); this.emit();
  }

  // Changes which waiting download goes first: puts `id` just before `beforeId` (or last when beforeId is empty).
  move(id, beforeId) {
    const job = this.find(id);
    if (!job || !['queued', 'paused'].includes(job.status) || id === beforeId) return;
    const rest = this.jobs.filter((j) => j !== job);
    const at = beforeId ? rest.findIndex((j) => j.id === beforeId) : -1;
    rest.splice(at < 0 ? rest.length : at, 0, job);
    this.jobs = rest;
    this.save(); this.emit();
  }

  // Before a restart for an update: pause everything, and continue it after the restart.
  async pauseForRestart() {
    const busy = this.jobs.filter((j) => j.status === 'queued' || j.status === 'running');
    this.pauseAll();
    const until = Date.now() + 8000;
    while (this.running.size && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    for (const j of busy) { if (j.status === 'running') Object.assign(j, { status: 'paused', label: 'Paused' }); j.resumeOnStart = true; }
    this.save(true);
  }

  // When LoadForge quits, running downloads become paused so they can continue next time.
  pauseForQuit() {
    for (const j of this.jobs) {
      if (j.status === 'running') {
        if (j.stage) this.keep(j.stage);
        j.pauseRequested = true;
        Object.assign(j, { status: 'paused', label: 'Paused', detail: '' });
      } else if (j.status === 'queued') Object.assign(j, { status: 'paused', label: 'Paused', detail: '' });
    }
    this.save(true);
  }

  pump() {
    while (this.running.size < Math.max(1, this.limit())) {
      const job = this.jobs.find((j) => j.status === 'queued');
      if (!job) return;
      this.start(job);
    }
  }

  async start(job) {
    this.running.set(job.id, job);
    Object.assign(job, { status: 'running', pct: null, label: 'Starting', detail: '', error: null });
    delete job.pauseRequested; delete job.stopRequested;
    this.emit();
    try {
      job.files = await this.runJob(job, (p) => {
        if (job.pauseRequested || job.stopRequested) return;
        job.pct = p.pct; job.label = p.label; job.detail = p.detail;
        this.emit(false);
      }, {
        onStage: (stage) => { job.stage = stage; this.save(); },
        onPart: (i, file) => { (job.doneParts ||= [])[i] = file; this.save(); },
      });
      Object.assign(job, { status: 'done', pct: 100, label: 'Saved', detail: '', stage: '', doneParts: [], finishedAt: Date.now() });
    } catch (err) {
      if (err && err.message === 'CANCELLED' && job.pauseRequested) {
        Object.assign(job, { status: 'paused', label: 'Paused', detail: '' });
      } else if (err && err.message === 'CANCELLED') {
        if (job.stage) this.drop(job.stage);
        Object.assign(job, { status: 'cancelled', label: 'Stopped', detail: '', stage: '', doneParts: [], finishedAt: Date.now() });
      } else {
        if (job.stage) this.drop(job.stage);
        Object.assign(job, { status: 'failed', label: 'Failed', detail: '', error: explain(err), stage: '', doneParts: [], finishedAt: Date.now() });
      }
    }
    delete job.pauseRequested; delete job.stopRequested;
    this.running.delete(job.id);
    const finished = this.jobs.filter((j) => !ACTIVE.includes(j.status));
    if (finished.length > KEEP_FINISHED) {
      const drop = new Set(finished.sort((a, b) => a.finishedAt - b.finishedAt).slice(0, finished.length - KEEP_FINISHED).map((j) => j.id));
      this.jobs = this.jobs.filter((j) => !drop.has(j.id));
    }
    this.save(true); this.emit();
    try { this.onFinish(job); } catch { /* a notification problem must not stop the queue */ }
    this.pump();
  }
}

module.exports = { Jobs };
