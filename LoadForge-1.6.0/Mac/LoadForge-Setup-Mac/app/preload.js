const { contextBridge, ipcRenderer } = require('electron');

const calls = ['setup', 'init', 'settings-set', 'paste', 'copy', 'probe', 'preview-file', 'cancel', 'choose-folder',
  'jobs-get', 'jobs-add', 'job-cancel', 'job-retry', 'job-remove', 'jobs-clear', 'job-reveal', 'job-open',
  'versions', 'update', 'shortcut', 'after-cancel', 'after-now',
  'probe-entry', 'job-pause', 'job-resume', 'jobs-pause-all', 'jobs-resume-all', 'job-move',
  'app-update-state', 'app-update-check', 'app-update-start', 'app-update-cancel', 'app-update-skip', 'app-update-dismiss',
  'app-update-page', 'app-update-restart', 'incoming', 'clipforge-state', 'clipforge-send', 'jobs-retry-failed'];
const events = ['setup-progress', 'preview-progress', 'jobs', 'job-failed', 'toast', 'window-focus', 'after-countdown', 'app-update', 'incoming-link'];

contextBridge.exposeInMainWorld('api', {
  call: (name, arg) => (calls.includes(name) ? ipcRenderer.invoke(name, arg) : Promise.reject(new Error('blocked'))),
  on: (name, fn) => { if (events.includes(name)) ipcRenderer.on(name, (_e, data) => fn(data)); },
});
