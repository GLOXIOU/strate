import { parentPort, workerData } from 'node:worker_threads';
import { vanish, windowsOf } from './win32.js';

let pid = workerData.pid;
let until = Date.now() + workerData.fast;
let active = true;

parentPort.on('message', (m) => {
  if (m.stop) {
    active = false;
    parentPort.close();
  }
  if (m.pid) pid = m.pid;
  if (m.fast) until = Date.now() + m.fast;
});

function pass() {
  if (!active) return;
  for (const h of windowsOf(pid, { onlyVisible: true })) vanish(h);
  setTimeout(pass, Date.now() < until ? 3 : 120);
}
pass();
