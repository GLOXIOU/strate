import { AnimatePresence, LayoutGroup, motion, MotionConfig } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { readable, visible } from './format.js';
import { isImage, isStl } from './photo.js';
import { call, dismiss, endFilm, go, home, mountStage, set, stage, takeFiles, useApp } from './store.js';
import { Home } from './ui/home.jsx';
import { OUT } from './ui/kit.jsx';
import { Project } from './ui/project.jsx';
import { Settings } from './ui/settings.jsx';

function Floor() {
  const ref = useRef(null);
  const view = useApp((s) => s.view);
  useEffect(() => { const s = mountStage(ref.current); return () => s.dispose(); }, []);
  return <div className={`stage ${view === 'home' ? 'away' : ''}`}><canvas ref={ref} /></div>;
}

function Toasts() {
  const list = useApp((s) => s.toasts);
  const low = useApp((s) => s.view === 'home');
  const from = low ? 14 : -14;
  return (
    <div className={`toasts ${low ? 'low' : ''}`} role="status">
      <AnimatePresence mode="popLayout">
        {list.map((t) => (
          <motion.div key={t.id} layout className={`toast ${t.error ? 'bad' : ''}`} initial={{ opacity: 0, y: from, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: from / 2, scale: 0.97, transition: { duration: 0.16 } }} transition={{ duration: 0.28, ease: OUT }} onClick={() => dismiss(t.id)}>
            <span>{t.text}</span>
            {t.action ? <button type="button" onClick={() => t.action.run()}>{t.action.label}</button> : null}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function Drop() {
  const [kind, setKind] = useState(null);
  useEffect(() => {
    let depth = 0;
    const has = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    const enter = (e) => { if (!has(e)) return; depth++; const it = [...e.dataTransfer.items].filter((i) => i.kind === 'file'); setKind(it.every((i) => i.type.startsWith('image/')) ? 'Photos' : it.some((i) => i.type.startsWith('image/')) ? 'Fichiers' : 'STL'); };
    const over = (e) => { if (has(e)) e.preventDefault(); };
    const leave = (e) => { if (has(e) && --depth <= 0) { depth = 0; setKind(null); } };
    const drop = (e) => { if (!has(e)) return; e.preventDefault(); depth = 0; setKind(null); const f = [...e.dataTransfer.files].filter((x) => isImage(x) || isStl(x)); if (f.length) takeFiles(f); };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave); window.removeEventListener('drop', drop); };
  }, []);
  return <AnimatePresence>{kind ? <motion.div key="drop" className="drop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}><motion.b initial={{ scale: 0.95 }} animate={{ scale: 1 }} transition={{ duration: 0.24, ease: OUT }}>{kind}</motion.b></motion.div> : null}</AnimatePresence>;
}

const PHASES = ['design', 'print', 'assembly', 'result'];
function useKeys() {
  useEffect(() => {
    const key = (e) => {
      const s = useApp.getState();
      if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); set({ sheet: s.sheet ? null : 'settings' }); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); if (s.view !== 'home') home(); return; }
      if (e.defaultPrevented || s.sheet || s.view !== 'project' || document.querySelector('.pop')) return;
      if (/^(input|textarea|select)$/i.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') { if (s.film) { set({ film: false }); return; } if (s.selected.length) { stage.select([]); set({ selected: [] }); } return; }
      const n = PHASES[Number(e.key) - 1];
      if (n) { const tab = document.querySelectorAll('.phases [role="tab"]')[Number(e.key) - 1]; if (!tab?.disabled && n !== s.phase) go(n); return; }
      if (e.key === ' ' && e.target.tagName !== 'BUTTON') {
        if (s.phase === 'print' && stage.print?.plates) { e.preventDefault(); if (stage.print.playing) stage.print.pause(); else stage.print.play(); }
        if (s.phase === 'assembly' && stage.assembly) { e.preventDefault(); stage.assembly.toggle(); }
      }
      const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (d && s.phase === 'assembly' && stage.assembly) { stage.assembly.auto = false; stage.assembly.goto(stage.assembly.index + d); }
      if (d && s.phase === 'print' && stage.print?.plates) stage.print.seek(stage.print.time + d * 1.5);
      if (e.key === 'f') endFilm();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
}

export function App() {
  const ready = useApp((s) => s.ready);
  const view = useApp((s) => s.view);
  const id = useApp((s) => s.id);
  const sheet = useApp((s) => s.sheet);
  const night = useApp((s) => s.view === 'project' && s.phase === 'print' && !!s.project?.print?.result);
  const color = useApp((s) => s.project?.color || s.settings?.filament.color || '#f0702c');
  useKeys();
  useEffect(() => { document.documentElement.dataset.tone = night ? 'night' : 'day'; call('tone', night ? 'night' : 'day'); }, [night]);
  useEffect(() => { const r = document.documentElement.style; r.setProperty('--accent', color); const line = visible(color, night); r.setProperty('--strand', line); r.setProperty('--on-strand', readable(line)); }, [color, night]);
  return (
    <MotionConfig reducedMotion="user">
      <Floor />
      <LayoutGroup>
        <AnimatePresence>{!ready ? null : view === 'home' ? <Home key="home" /> : <Project key={id} />}</AnimatePresence>
      </LayoutGroup>
      <AnimatePresence>{sheet === 'settings' ? <Settings key="settings" /> : null}</AnimatePresence>
      <Drop />
      <Toasts />
    </MotionConfig>
  );
}
