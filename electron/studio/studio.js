import { BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import { log } from '../core/log.js';

export class Studio {
  constructor({ load, preload }) {
    this.load = load;
    this.preload = preload;
    this.win = null;
    this.ready = null;
    this.jobs = new Map();
    this.n = 0;
    this.chain = Promise.resolve();
    ipcMain.handle('studio:done', (e, id, result, error) => {
      const j = this.jobs.get(id);
      if (!j || e.sender !== this.win?.webContents) return;
      this.jobs.delete(id);
      clearTimeout(j.timer);
      if (error) j.reject(new Error(error)); else j.resolve(result);
    });
  }

  open() {
    if (this.ready) return this.ready;
    this.win = new BrowserWindow({ show: false, width: 640, height: 480, skipTaskbar: true, webPreferences: { preload: this.preload, backgroundThrottling: false, contextIsolation: true, sandbox: false } });
    this.win.webContents.on('console-message', (d) => { if (d.level === 'error' || d.level === 'warning') log.warn('studio', d.message); });
    this.win.webContents.on('render-process-gone', () => this.reset());
    this.ready = new Promise((resolve, reject) => {
      ipcMain.handleOnce('studio:ready', () => resolve());
      this.load(this.win, 'studio.html').catch(reject);
    });
    return this.ready;
  }

  reset() {
    for (const j of this.jobs.values()) { clearTimeout(j.timer); j.reject(new Error('Le rendu s\'est arrêté')); }
    this.jobs.clear();
    ipcMain.removeHandler('studio:ready');
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
    this.ready = null;
  }

  render(kind, payload) {
    const go = async () => {
      await this.open();
      const id = ++this.n;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { this.jobs.delete(id); reject(new Error('Rendu trop long')); this.reset(); }, 60000);
        this.jobs.set(id, { resolve, reject, timer });
        this.win.webContents.send('studio:job', { id, kind, payload });
      });
    };
    const p = this.chain.then(go, go);
    this.chain = p.catch(() => {});
    return p;
  }

  close() { this.reset(); }
}

