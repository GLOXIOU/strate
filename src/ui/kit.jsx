import { AnimatePresence, motion } from 'motion/react';
import qrcode from 'qrcode-generator';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export const OUT = [0.16, 1, 0.3, 1];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function Btn({ kind = 'soft', icon: Icon, busy = false, children, className = '', ...p }) {
  return (
    <button type="button" className={`btn ${kind} ${className}`} {...p}>
      {busy ? <Nozzle /> : Icon ? <Icon size={16} strokeWidth={1.9} /> : null}
      {children ? <span>{children}</span> : null}
    </button>
  );
}

export function IconBtn({ icon: Icon, label, size = 18, className = '', children, ...p }) {
  return <button type="button" className={`ib ${className}`} aria-label={label} {...p}>{Icon ? <Icon size={size} strokeWidth={1.8} /> : children}</button>;
}

export function Swap({ id, children }) {
  return (
    <span className="swap">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span key={id} initial={{ opacity: 0, scale: 0.6, filter: 'blur(4px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }} exit={{ opacity: 0, scale: 0.6, filter: 'blur(4px)' }} transition={{ duration: 0.18 }}>{children}</motion.span>
      </AnimatePresence>
    </span>
  );
}

export function Nozzle({ size = 20 }) {
  return (
    <svg className="nozzle" width={size} height={size * 0.8} viewBox="0 0 20 16" aria-hidden="true">
      <path className="bead" d="M2.5 14h15" />
      <g className="tip"><path d="M-3 1.5h6v4.6L1 10.4h-2L-3 6.1z" /></g>
    </svg>
  );
}

export function Spool({ color, size = 24, turn = 0, className = '' }) {
  return (
    <svg className={`spool ${className}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="15" className="flange" />
      <circle cx="16" cy="16" r="9.6" fill="none" stroke={color} strokeWidth="7.4" />
      <circle cx="16" cy="16" r="13.3" className="edge" />
      <circle cx="16" cy="16" r="5.9" className="hub" />
      <g style={{ transform: `rotate(${turn}deg)`, transformOrigin: '16px 16px', transition: 'transform .5s cubic-bezier(.16,1,.3,1)' }}>
        {[0, 120, 240].map((a) => <circle key={a} cx={16 + 3.6 * Math.cos((a * Math.PI) / 180)} cy={16 + 3.6 * Math.sin((a * Math.PI) / 180)} r="1.15" className="hole" />)}
        <path d="M16 6.6a9.4 9.4 0 0 1 8.1 4.7M16 9.4a6.6 6.6 0 0 1 5.7 3.3" className="wrap" />
      </g>
    </svg>
  );
}

export function usePop() {
  const [anchor, setAnchor] = useState(null);
  return {
    open: !!anchor, anchor,
    toggle: (e) => { const el = e.currentTarget; setAnchor((a) => (a ? null : el)); },
    show: (x) => setAnchor(x),
    close: useCallback(() => setAnchor(null), []),
  };
}

export function Popover({ pop, side = 'bottom', align = 'start', className = '', label, children }) {
  return createPortal(<AnimatePresence>{pop.open ? <Pop key="pop" anchor={pop.anchor} onClose={pop.close} side={side} align={align} className={className} label={label}>{children}</Pop> : null}</AnimatePresence>, document.body);
}

function Pop({ anchor, onClose, side, align, className, label, children }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ x: -9999, y: 0, o: '0 0' });
  const place = useCallback(() => {
    const el = ref.current;
    if (!el || !anchor) return;
    const r = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0 };
    const w = el.offsetWidth, h = el.offsetHeight, gap = anchor instanceof Element ? 8 : 2;
    const below = window.innerHeight - r.bottom - gap, above = r.top - gap;
    const s = side === 'bottom' ? (h > below - 8 && above > below ? 'top' : 'bottom') : h > above - 8 && below > above ? 'bottom' : 'top';
    const x0 = align === 'end' ? r.right - w : align === 'center' ? r.left + r.width / 2 - w / 2 : r.left;
    const x = clamp(x0, 10, Math.max(10, window.innerWidth - w - 10));
    const y = clamp(s === 'bottom' ? r.bottom + gap : r.top - gap - h, 10, Math.max(10, window.innerHeight - h - 10));
    setPos({ x, y, o: `${clamp(r.left + r.width / 2 - x, 10, w - 10)}px ${s === 'bottom' ? 0 : h}px` });
  }, [anchor, side, align]);
  useLayoutEffect(place, [place]);
  useEffect(() => {
    const el = ref.current;
    const seen = new ResizeObserver(place);
    seen.observe(el);
    const before = document.activeElement;
    (el.querySelector('[data-focus]') || el).focus({ preventScroll: true });
    const down = (e) => { if (!e.target.closest?.('.pop') && !(anchor instanceof Element && anchor.contains(e.target))) onClose(); };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); return; }
      if (e.target !== document.body && !el.contains(e.target)) return;
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !/^(input|textarea|select)$/i.test(e.target.tagName)) {
        const all = [...el.querySelectorAll('[data-row]:not(:disabled)')];
        if (!all.length) return;
        e.preventDefault();
        const i = all.indexOf(document.activeElement);
        all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('resize', place);
    window.addEventListener('keydown', key, true);
    return () => {
      seen.disconnect();
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('keydown', key, true);
      if (el.contains(document.activeElement) || document.activeElement === document.body) before?.focus?.({ preventScroll: true });
    };
  }, [place, onClose, anchor]);
  return (
    <motion.div ref={ref} className={`pop ${className}`} role="dialog" aria-label={label} tabIndex={-1} style={{ left: pos.x, top: pos.y, transformOrigin: pos.o }} initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.14 } }} transition={{ duration: 0.2, ease: OUT }}>
      {children}
    </motion.div>
  );
}

export function Row({ icon: Icon, dot, mark, checked, danger, right, children, className = '', ...p }) {
  return (
    <button type="button" data-row className={`row ${danger ? 'danger' : ''} ${className}`} aria-pressed={checked === undefined ? undefined : !!checked} {...p}>
      {Icon ? <Icon size={16} strokeWidth={1.8} /> : null}
      {dot ? <i className="dot" style={{ background: dot }} /> : null}
      {mark}
      <span className="grow">{children}</span>
      {right}
      {checked ? <svg className="check" width="14" height="14" viewBox="0 0 14 14"><path d="M2.5 7.6 5.6 10.6 11.5 3.8" /></svg> : null}
    </button>
  );
}

export function Segmented({ id, value, items, onChange, className = '', label }) {
  return (
    <div className={`seg ${className}`} role="tablist" aria-label={label}>
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" aria-selected={value === it.id} disabled={it.disabled} className={value === it.id ? 'on' : ''} onClick={() => onChange(it.id)}>
          {value === it.id ? <motion.i layoutId={id} className="pill" transition={{ type: 'spring', duration: 0.42, bounce: 0.16 }} /> : null}
          <span>{it.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange, label, disabled }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)}><i /></button>;
}

export function Strand({ value, max = 1, onChange, onGrab, marks = [], label, live = null, text }) {
  const ref = useRef(null);
  const held = useRef(false);
  const at = (e) => {
    const r = ref.current.getBoundingClientRect();
    const raw = (e.clientX - r.left) / r.width;
    const over = raw < 0 ? raw : raw > 1 ? raw - 1 : 0;
    ref.current.style.setProperty('--pull', `${Math.sign(over) * 14 * (1 - Math.exp(-Math.abs(over) * 5))}px`);
    onChange(clamp(raw, 0, 1) * max);
  };
  useEffect(() => {
    if (!live) { ref.current.style.setProperty('--k', max ? value / max : 0); return undefined; }
    let raf = 0;
    const run = () => { raf = requestAnimationFrame(run); const v = live(); if (v !== null && ref.current) ref.current.style.setProperty('--k', v); };
    run();
    return () => cancelAnimationFrame(raf);
  }, [live, value, max]);
  const step = (k) => onChange(clamp(value + k * max, 0, max));
  return (
    <div
      ref={ref} className="strand" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((value / max) * 100) || 0} aria-valuetext={text}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); held.current = true; ref.current.dataset.held = ''; onGrab?.(true); at(e); }}
      onPointerMove={(e) => { if (held.current) at(e); }}
      onPointerUp={() => { held.current = false; delete ref.current.dataset.held; ref.current.style.setProperty('--pull', '0px'); onGrab?.(false); }}
      onKeyDown={(e) => { const d = { ArrowRight: 0.02, ArrowUp: 0.02, ArrowLeft: -0.02, ArrowDown: -0.02, PageUp: 0.1, PageDown: -0.1, Home: -1, End: 1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); step(d); } }}
    >
      <i className="track" /><i className="fill" />
      {marks.map((m) => <i key={m} className="notch" style={{ left: `${m * 100}%` }} />)}
      <svg className="head" width="16" height="20" viewBox="0 0 16 20" aria-hidden="true"><path d="M2.5 1.5h11v8.2l-4 6.3v1.5h-3V16l-4-6.3z" /><path className="shine" d="M4.7 2.6h1.9v7.2H4.7z" /></svg>
    </div>
  );
}

export function Qr({ text, size = 148 }) {
  const { n, d } = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    const c = q.getModuleCount();
    let path = '';
    for (let y = 0; y < c; y++) for (let x = 0; x < c; x++) if (q.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
    return { n: c, d: path };
  }, [text]);
  return <svg className="qr" width={size} height={size} viewBox={`-2 -2 ${n + 4} ${n + 4}`} shapeRendering="crispEdges" role="img" aria-label={text}><rect x="-2" y="-2" width={n + 4} height={n + 4} fill="#fff" /><path d={d} fill="#171a19" /></svg>;
}

export function Sheet({ onClose, label, children, className = '' }) {
  const ref = useRef(null);
  useEffect(() => {
    const before = document.activeElement;
    (ref.current.querySelector('[data-focus]') || ref.current).focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  const key = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    if (e.key !== 'Tab') return;
    const all = [...ref.current.querySelectorAll('button:not(:disabled),input,select,textarea,[tabindex="0"]')].filter((x) => x.offsetParent);
    const first = all[0], last = all[all.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
  };
  return (
    <motion.div className="veil" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.16 } }} transition={{ duration: 0.2 }} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <motion.div ref={ref} className={`sheet ${className}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onKeyDown={key} initial={{ opacity: 0, scale: 0.96, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98, y: 6, transition: { duration: 0.16 } }} transition={{ duration: 0.28, ease: OUT }}>
        {children}
      </motion.div>
    </motion.div>
  );
}

export function Editable({ value, onChange, className = '', label, start = false, onEnd }) {
  const [on, setOn] = useState(start);
  const [text, setText] = useState(value);
  const ref = useRef(null);
  useEffect(() => { setText(value); }, [value]);
  useEffect(() => { if (start) setOn(true); }, [start]);
  useEffect(() => { if (on) { ref.current?.focus(); ref.current?.select(); } }, [on]);
  const end = (keep) => {
    setOn(false);
    const t = text.trim();
    if (keep && t && t !== value) onChange(t); else setText(value);
    onEnd?.();
  };
  if (!on) return <button type="button" className={`editable ${className}`} onClick={(e) => { e.stopPropagation(); setOn(true); }}>{value}</button>;
  return <input ref={ref} className={`editable ${className}`} aria-label={label} value={text} maxLength={60} onClick={(e) => e.stopPropagation()} onChange={(e) => setText(e.target.value)} onBlur={() => end(true)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); }} />;
}

export function Cover({ id, kind, size = 44 }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [id]);
  if (!bad && id) return <img className="cover" width={size} height={size} alt="" draggable={false} src={`strate://cover/${id}`} onError={() => setBad(true)} />;
  const box = kind === 'corexy';
  return (
    <svg className="cover plain" width={size} height={size} viewBox="0 0 44 44" aria-hidden="true">
      {box ? <><rect x="8" y="6" width="28" height="32" rx="3" /><path d="M8 13h28M14 30h16M22 13v7" /></> : kind === 'delta' ? <><path d="M22 6 9 36h26zM14 30h16" /><path d="M22 14v8" /></> : <><path d="M11 37V9h22v28M7 37h30M11 19h22M22 19v7M13 32h18" /></>}
    </svg>
  );
}
