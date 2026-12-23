import { ChevronLeft, Ellipsis, PanelRight, RotateCcw, Square } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { size } from '../format.js';
import { go, home, patch, rerun, set, solid, stage, stopRerun, useApp } from '../store.js';
import { AssemblyBar, AssemblyPanel } from './assembly.jsx';
import { Chat, running } from './chat.jsx';
import { FusionState, Linked } from './home.jsx';
import { Btn, Editable, IconBtn, Nozzle, OUT, Segmented, usePop } from './kit.jsx';
import { Wall } from './wall.jsx';
import { ProjectMenu, StatusChip } from './pick.jsx';
import { PrintBar, PrintPanel } from './print.jsx';
import { ResultBar, ResultPanel } from './result.jsx';

function Top() {
  const project = useApp((s) => s.project);
  const phase = useApp((s) => s.phase);
  const panel = useApp((s) => s.panel);
  const film = useApp((s) => s.film);
  const menu = usePop();
  const [rename, setRename] = useState(false);
  const built = solid(project);
  const items = [
    { id: 'design', label: 'Conception' },
    { id: 'print', label: 'Impression', disabled: !built },
    { id: 'assembly', label: 'Montage', disabled: !built || (!project.assembly && !project.builds.length) },
    { id: 'result', label: 'Résultat', disabled: !built },
  ];
  return (
    <header className="bar drag over">
      <div className="side">
        <div className="cap">
          <IconBtn icon={ChevronLeft} size={21} label="Projets" onClick={home} />
          <Editable value={project.name} label="Nom" className="title" start={rename} onEnd={() => setRename(false)} onChange={(name) => patch({ name })} />
          <StatusChip project={project} />
        </div>
      </div>
      <Segmented id="phase" className="phases" label="Étapes" value={phase} items={items} onChange={(id) => { if (id !== phase || film) go(id); }} />
      <div className="side end">
        <div className="cap">
          <FusionState />
          <Linked />
          <IconBtn icon={PanelRight} label="Panneau" className={panel && !film ? 'held' : ''} onClick={() => set({ panel: film ? true : !panel, film: false })} />
          <IconBtn icon={Ellipsis} label="Menu" className={menu.open ? 'held' : ''} onClick={menu.toggle} />
        </div>
        <ProjectMenu pop={menu} project={project} onRename={() => setRename(true)} />
      </div>
    </header>
  );
}

function Brief() {
  const bare = useApp((s) => s.bare);
  const first = useApp((s) => s.chat.messages.find((m) => m.role === 'user'));
  const brief = useApp((s) => s.project.brief);
  const id = useApp((s) => s.id);
  const busy = useApp((s) => s.chat.busy || s.building || s.remote.some((a) => a.state === 'run'));
  const text = first?.text || brief;
  const photos = first?.photos || [];
  return (
    <AnimatePresence>
      {bare && (text || photos.length) ? (
        <motion.div key="brief" className="brief" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -18, filter: 'blur(6px)', transition: { duration: 0.45 } }} transition={{ duration: 0.7, ease: OUT, delay: 0.15 }}>
          {photos.length ? <div className="prints">{photos.slice(0, 5).map((f, i) => <motion.img key={f} src={`strate://p/${id}/${f}`} alt="" draggable={false} initial={{ opacity: 0, y: 30, rotate: 0 }} animate={{ opacity: 1, y: 0, rotate: (i - (Math.min(5, photos.length) - 1) / 2) * 4 }} transition={{ duration: 0.6, ease: OUT, delay: 0.25 + i * 0.05 }} />)}</div> : null}
          {text ? <p className={text.length > 180 ? 'long' : ''}>{text}</p> : null}
          <Wall on={busy} />
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function DesignBar() {
  const op = useApp((s) => s.op);
  const building = useApp((s) => s.building);
  const replaying = useApp((s) => s.replaying);
  const busy = useApp((s) => s.chat.busy);
  const starting = useApp((s) => s.fusion.state === 'starting');
  const can = useApp((s) => s.project.builds.some((b) => b.ops) && !s.bare);
  const step = useApp((s) => running(s.chat.messages[s.chat.messages.length - 1]?.blocks)?.title || null);
  const text = op?.label || (starting && busy ? 'Fusion démarre' : building || busy ? step : null);
  const live = !!text || building || replaying;
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      {live ? (
        <motion.div key="op" layout className="deck op" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6, transition: { duration: 0.16 } }} transition={{ duration: 0.26, ease: OUT }}>
          <Nozzle size={20} />
          <span className="says"><AnimatePresence initial={false} mode="popLayout"><motion.b key={text || 'on'} initial={{ opacity: 0, y: 9 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -9 }} transition={{ duration: 0.2, ease: OUT }}>{text || 'Modélisation'}</motion.b></AnimatePresence></span>
          {replaying ? <IconBtn label="Arrêter" onClick={stopRerun}><Square size={12} fill="currentColor" strokeWidth={0} /></IconBtn> : null}
        </motion.div>
      ) : can && !busy ? (
        <motion.div key="again" className="deck slim" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6, transition: { duration: 0.16 } }} transition={{ duration: 0.26, ease: OUT }}><Btn kind="ghost" icon={RotateCcw} onClick={rerun}>Revoir</Btn></motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function Tip() {
  const h = useApp((s) => s.hover);
  const phase = useApp((s) => s.phase);
  const parts = useApp((s) => s.project.parts);
  const p = h && phase !== 'print' ? parts.find((x) => x.id === h.id) : null;
  if (!p) return null;
  return <div className="tip" style={{ transform: `translate(${Math.min(h.x + 14, window.innerWidth - 220)}px, ${h.y + 16}px)` }}><b>{p.name}</b>{p.size ? <small>{size(p.size)} mm</small> : null}</div>;
}

const PANELS = { design: Chat, print: PrintPanel, assembly: AssemblyPanel, result: ResultPanel };
const BARS = { design: DesignBar, print: PrintBar, assembly: AssemblyBar, result: ResultBar };
const NAMES = { design: 'Conception', print: 'Impression', assembly: 'Montage', result: 'Résultat' };

export function Project() {
  const phase = useApp((s) => s.phase);
  const panel = useApp((s) => s.panel);
  const film = useApp((s) => s.film);
  const loading = useApp((s) => s.loading);
  const here = useApp((s) => !!s.project);
  const shown = panel && !film;
  const Panel = PANELS[phase], Bar = BARS[phase];
  useEffect(() => { stage?.insets({ left: 16, right: shown ? 400 : 16, top: 58, bottom: 92 }); }, [shown]);
  const bars = useMemo(() => ({ right: shown ? 400 : 0 }), [shown]);
  if (!here) return null;
  return (
    <motion.main className="project" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.2 } }} transition={{ duration: 0.3 }}>
      <Top />
      <motion.div className="floor" initial={false} animate={bars} transition={{ duration: 0.42, ease: OUT }}>
        <Brief />
        <div className="bottom">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={phase} className="slot" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8, transition: { duration: 0.14 } }} transition={{ duration: 0.28, ease: OUT }}><Bar /></motion.div>
          </AnimatePresence>
        </div>
        <AnimatePresence>{loading ? <motion.div key="load" className="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}><Nozzle size={34} /></motion.div> : null}</AnimatePresence>
      </motion.div>
      <motion.aside layoutId="desk" className="panel" aria-label={NAMES[phase]} aria-hidden={!shown} inert={!shown} style={{ borderRadius: 20 }} initial={false} animate={{ x: shown ? 0 : 420, opacity: shown ? 1 : 0 }} transition={{ duration: 0.46, ease: OUT }}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={phase} className="page" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ duration: 0.26, ease: OUT }}><Panel /></motion.div>
        </AnimatePresence>
      </motion.aside>
      <Tip />
    </motion.main>
  );
}


