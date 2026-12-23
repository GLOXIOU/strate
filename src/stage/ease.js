export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const span = (v, a, b) => clamp((v - a) / (b - a || 1e-9));
export const outExpo = (t) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t));
export const outCubic = (t) => 1 - (1 - t) ** 3;
export const inOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const inOutSine = (t) => 0.5 - Math.cos(Math.PI * t) / 2;
export const smooth = (t) => t * t * (3 - 2 * t);
export const settle = (t) => (t >= 1 ? 1 : 1 - Math.exp(-7 * t) * Math.cos(9 * t));
export const damp = (a, b, k, dt) => lerp(b, a, Math.exp(-k * dt));

export class Clock {
  constructor() { this.jobs = new Set(); }

  run(duration, step, { ease = (t) => t, delay = 0 } = {}) {
    let job;
    const p = new Promise((resolve) => {
      job = { at: -delay, duration: Math.max(1e-4, duration), step, ease, resolve };
      this.jobs.add(job);
    });
    p.stop = (jump = false) => {
      if (!this.jobs.delete(job)) return;
      if (jump) job.step(1);
      job.resolve(false);
    };
    return p;
  }

  tick(dt) {
    for (const j of [...this.jobs]) {
      j.at += dt;
      if (j.at < 0) continue;
      const t = Math.min(1, j.at / j.duration);
      j.step(j.ease(t));
      if (t >= 1) { this.jobs.delete(j); j.resolve(true); }
    }
    return this.jobs.size > 0;
  }

  clear() {
    for (const j of this.jobs) j.resolve(false);
    this.jobs.clear();
  }
}
