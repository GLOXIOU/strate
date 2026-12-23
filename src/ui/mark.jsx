import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { play } from '../sound.js';

export function Mark() {
  const [slip, setSlip] = useState(0);
  useEffect(() => {
    if (!slip) return undefined;
    const t = setTimeout(() => setSlip(0), 1500);
    return () => clearTimeout(t);
  }, [slip]);
  const move = { x: slip * 3.5 };
  const way = slip ? { type: 'spring', duration: 0.22, bounce: 0.35 } : { duration: 0.55, ease: [0.65, 0, 0.35, 1] };
  return (
    <button type="button" className="mark" aria-label="Strate" onClick={() => { play('clack'); setSlip((s) => (s >= 5 ? 1 : s + 1)); }}>
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
        <rect x="2.5" y="17.2" width="21" height="5.6" rx="2.8" />
        <motion.g animate={move} transition={way}><rect x="5" y="10.2" width="16" height="5.6" rx="2.8" /><rect className="hot" x="7.5" y="3.2" width="11" height="5.6" rx="2.8" /></motion.g>
      </svg>
      <span className="word"><motion.b className="top" animate={move} transition={way}>Strate</motion.b><b className="low" aria-hidden="true">Strate</b></span>
    </button>
  );
}
