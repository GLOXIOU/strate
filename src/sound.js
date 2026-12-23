let ctx = null;
let on = true;
let last = 0;
let rest = 0;

export const setSound = (v) => { on = v; };

const nap = (ms) => { clearTimeout(rest); rest = setTimeout(() => ctx.suspend(), ms); };

export function tune() {
  if (ctx || !on) return;
  try { ctx = new AudioContext(); nap(0); } catch { on = false; }
}

function out() {
  ctx ||= new AudioContext();
  if (ctx.state === 'suspended') ctx.resume();
  nap(4000);
  return ctx;
}

function noise(c, at, length, { freq, q = 1, gain = 0.1, type = 'bandpass' }) {
  const b = c.createBuffer(1, Math.ceil(c.sampleRate * length), c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
  const s = c.createBufferSource();
  s.buffer = b;
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.value = gain;
  s.connect(f).connect(g).connect(c.destination);
  s.start(at);
}

function tone(c, at, freq, length, { gain = 0.05, type = 'sine', slide = 1, cut = 2400 } = {}) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (slide !== 1) o.frequency.exponentialRampToValueAtTime(freq * slide, at + length);
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = cut;
  const g = c.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  o.connect(f).connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + length + 0.02);
}

const steps = (c, notes, gap, o) => notes.forEach((n, i) => n && tone(c, c.currentTime + 0.02 + i * gap, n, gap * 1.5, o));

const PLAY = {
  op: (c, kind) => { const t = c.currentTime; noise(c, t, 0.05, { freq: kind === 'cut' ? 1500 : 2300, q: 2.2, gain: 0.045 }); },
  snap: (c) => { const t = c.currentTime; noise(c, t, 0.03, { freq: 3200, q: 1.6, gain: 0.09 }); tone(c, t, 420, 0.05, { gain: 0.03, slide: 0.6 }); },
  tick: (c) => { const t = c.currentTime; noise(c, t, 0.022, { freq: 4600, q: 3, gain: 0.08 }); tone(c, t, 1250, 0.045, { gain: 0.018 }); },
  clack: (c) => { const t = c.currentTime; noise(c, t, 0.045, { freq: 1700, q: 1.2, gain: 0.15 }); tone(c, t, 210, 0.09, { gain: 0.07, slide: 0.55 }); noise(c, t + 0.032, 0.03, { freq: 2600, q: 2, gain: 0.05 }); },
  home: (c) => steps(c, [196, 0, 247], 0.09, { type: 'triangle', gain: 0.022, cut: 900 }),
  start: (c) => steps(c, [294, 370, 440], 0.085, { type: 'square', gain: 0.012, cut: 1300 }),
  printed: (c) => steps(c, [440, 370, 440, 587], 0.11, { type: 'square', gain: 0.012, cut: 1500 }),
  send: (c) => { const t = c.currentTime; noise(c, t, 0.05, { freq: 2100, q: 0.9, gain: 0.05 }); tone(c, t, 520, 0.08, { gain: 0.02, slide: 1.35 }); },
  done: (c) => steps(c, [392, 494, 587], 0.1, { type: 'triangle', gain: 0.035, cut: 1800 }),
};

export function play(kind, detail) {
  if (!on || !PLAY[kind] || document.hidden) return;
  const now = performance.now();
  if (kind === 'op' && now - last < 90) return;
  last = now;
  try { PLAY[kind](out(), detail); } catch { on = false; }
}
