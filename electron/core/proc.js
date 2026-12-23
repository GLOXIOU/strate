import { spawn } from 'node:child_process';

const live = new Set();

export function spawnTracked(cmd, args, opts = {}) {
  const p = spawn(cmd, args, { windowsHide: true, ...opts });
  if (p.pid) {
    live.add(p);
    const forget = () => live.delete(p);
    p.once('exit', forget);
    p.once('error', forget);
  }
  return p;
}

export function killTree(p) {
  if (!p || !p.pid || p.exitCode !== null || p.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
  } else {
    p.kill('SIGKILL');
  }
}

export function killAll() {
  for (const p of live) killTree(p);
  live.clear();
}

export function run(cmd, args, { timeout = 60000, ...opts } = {}) {
  return new Promise((resolve) => {
    const p = spawnTracked(cmd, args, opts);
    let out = '', err = '';
    const timer = setTimeout(() => killTree(p), timeout);
    p.stdout?.on('data', (d) => { out += d; });
    p.stderr?.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: e.message }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}
