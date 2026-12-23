import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { OUT } from './kit.jsx';

const W = 240, H = 7, ROWS = 7, LAYER = 1.9, REST = 1.3;
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);

function Layers() {
  const ref = useRef(null);
  useEffect(() => {
    const svg = ref.current;
    const rows = [...svg.querySelectorAll('.layer')], head = svg.querySelector('.carriage'), pile = svg.querySelector('.heap');
    const start = performance.now();
    let raf = 0;
    const draw = (now) => {
      raf = requestAnimationFrame(draw);
      const cycle = ROWS * LAYER + REST;
      const t = ((now - start) / 1000) % cycle;
      const n = Math.min(ROWS, Math.floor(t / LAYER));
      const f = n < ROWS ? ease(Math.min(1, (t - n * LAYER) / (LAYER * 0.92))) : 1;
      rows.forEach((r, i) => {
        const k = i < n ? 1 : i === n ? f : 0;
        const w = Math.max(0, k * W);
        r.setAttribute('width', w);
        r.setAttribute('x', i % 2 ? W - w : 0);
        r.style.opacity = k > 0 ? 1 : 0;
      });
      const out = n < ROWS ? 0 : (t - ROWS * LAYER) / REST;
      const i = Math.min(n, ROWS - 1);
      const x = out ? (i % 2 ? 0 : W) + (i % 2 ? 1 : -1) * W * ease(Math.max(0, (out - 0.25) / 0.75)) : (i % 2 ? 1 - f : f) * W;
      const lift = out ? 14 * ease(Math.min(1, out * 3)) * (1 - ease(Math.max(0, (out - 0.6) / 0.4))) : 0;
      const y = out > 0.6 ? (ROWS - 1) * H * (1 - ease((out - 0.6) / 0.4)) : i * H;
      head.setAttribute('transform', `translate(${x} ${ROWS * H - y - lift})`);
      pile.style.opacity = out ? Math.max(0, 1 - out * 1.7) : 1;
      pile.setAttribute('transform', `translate(0 ${out * 10})`);
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { draw(start + ROWS * LAYER * 990); cancelAnimationFrame(raf); } else raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <svg ref={ref} className="wall" viewBox={`-20 -34 ${W + 40} ${ROWS * H + 42}`} width={W + 40} height={ROWS * H + 42} aria-hidden="true">
      <path className="base" d={`M-14 ${ROWS * H + 1}H${W + 14}`} />
      <g className="heap">{Array.from({ length: ROWS }, (_, i) => <rect key={i} className="layer" x="0" y={(ROWS - 1 - i) * H + 0.4} width="0" height={H - 0.8} rx={(H - 0.8) / 2} />)}</g>
      <g className="carriage"><path className="hot" d="M-9-30H9v14H-9z" /><path className="tip" d="M-7-16H7v5L2-8.2h-4L-7-11z" transform="translate(0 1)" /></g>
    </svg>
  );
}

export function Wall({ on }) {
  return (
    <AnimatePresence>
      {on ? <motion.div key="wall" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.2 } }} transition={{ duration: 0.5, ease: OUT, delay: 0.5 }}><Layers /></motion.div> : null}
    </AnimatePresence>
  );
}
