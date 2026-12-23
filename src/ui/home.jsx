import { Ellipsis, FileUp, ImagePlus, Plug, Search, Settings2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { about, clock, grams, STATUS, when } from '../format.js';
import { addPhotos, attempt, createProject, dropPhoto, importStl, open, patch, pickPhotos, set, setFilament, useApp, write } from '../store.js';
import { Btn, Editable, IconBtn, Nozzle, OUT, usePop } from './kit.jsx';
import { Mark } from './mark.jsx';
import { AiChip, FilamentChip, PrinterChip, ProjectMenu, StatusChip } from './pick.jsx';

export function Photos({ list }) {
  return (
    <AnimatePresence initial={false}>
      {list.length ? (
        <motion.div key="photos" className="photos" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0, transition: { duration: 0.16 } }} transition={{ duration: 0.24, ease: OUT }}>
          <AnimatePresence initial={false} mode="popLayout">
            {list.map((p) => (
              <motion.figure key={p.id} layout initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.14 } }} transition={{ duration: 0.22, ease: OUT }}>
                <img src={p.url} alt="" draggable={false} />
                <button type="button" aria-label="Retirer la photo" onClick={() => dropPhoto(p.id)}><X size={12} strokeWidth={2.4} /></button>
              </motion.figure>
            ))}
          </AnimatePresence>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export const paste = (e) => {
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
  if (files.length) { e.preventDefault(); addPhotos(files); }
};

export function FusionState() {
  const f = useApp((s) => s.fusion);
  const start = () => attempt('startFusion');
  if (f.state === 'absent') return <Btn kind="note" onClick={() => attempt('openUrl', 'https://www.autodesk.com/products/fusion-360/personal')}>Fusion n'est pas installé</Btn>;
  if (f.state === 'blocked') return <Btn kind="note" onClick={() => attempt('showFusion')}>Fusion attend une réponse</Btn>;
  if (f.state === 'restart') return <Btn kind="note" onClick={start}>Ferme Fusion puis relance</Btn>;
  if (f.state === 'starting') return <span className="hint"><Nozzle size={16} />Fusion</span>;
  return null;
}

export function Linked() {
  const list = useApp((s) => s.mcp.clients).filter((c) => c.active);
  if (!list.length) return null;
  return <button type="button" className="hint link" onClick={() => set({ sheet: 'settings' })}><Plug size={14} strokeWidth={1.9} />{[...new Set(list.map((c) => c.name))].join(', ')}</button>;
}

function Desk({ alone }) {
  const draft = useApp((s) => s.draft);
  const filament = useApp((s) => s.settings.filament);
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  const ok = !!draft.text.trim() || draft.photos.length > 0;
  const go = async () => { if (!ok || busy) return; setBusy(true); await createProject(); setBusy(false); };
  return (
    <motion.section layoutId="desk" className={`desk ${alone ? 'big' : ''}`} transition={{ duration: 0.5, ease: OUT }} style={{ borderRadius: 22 }}>
      <motion.div layout="position" className="desk-in">
        <h1>Nouvel objet</h1>
        <textarea ref={ref} aria-label="Nouvel objet" rows={2} value={draft.text} onChange={(e) => write({ text: e.target.value })} onPaste={paste} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(); } }} />
        <Photos list={draft.photos} />
        <div className="tools">
          <IconBtn icon={ImagePlus} size={20} label="Ajouter des photos" onClick={pickPhotos} />
          <FilamentChip color={filament.color} material={filament.type} turn={-draft.text.length * 9} onChange={setFilament} />
          <PrinterChip />
          <span className="grow" />
          <AiChip side="bottom" />
          <Btn kind="ink large" busy={busy} disabled={!ok} onClick={go}>Créer</Btn>
        </div>
      </motion.div>
    </motion.section>
  );
}

const N = 30;
function Picture({ p }) {
  const ref = useRef(null);
  const [live, setLive] = useState(false);
  const back = useRef(0);
  const turn = (e) => {
    cancelAnimationFrame(back.current);
    const r = ref.current.getBoundingClientRect();
    const f = Math.round(((e.clientX - r.left) / r.width - 0.5) * N);
    ref.current.dataset.f = f;
    ref.current.style.setProperty('--f', ((f % N) + N) % N);
  };
  const rest = () => {
    const step = () => {
      const f = Number(ref.current?.dataset.f || 0);
      if (!ref.current || !f) { setLive(false); return; }
      const n = Math.abs(f) < 2 ? 0 : Math.round(f * 0.82 - Math.sign(f) * 0.2);
      ref.current.dataset.f = n;
      ref.current.style.setProperty('--f', ((n % N) + N) % N);
      back.current = requestAnimationFrame(step);
    };
    step();
  };
  useEffect(() => () => cancelAnimationFrame(back.current), []);
  const url = `strate://p/${p.id}`;
  if (p.thumb) {
    return (
      <div ref={ref} className="pic" onPointerEnter={() => setLive(true)} onPointerMove={turn} onPointerLeave={rest}>
        <img src={`${url}/thumb.png?t=${p.thumb}`} alt="" draggable={false} loading="lazy" style={live ? { opacity: 0 } : null} />
        {live ? <i className="spin" style={{ backgroundImage: `url("${url}/spin.webp?t=${p.thumb}")` }} /> : null}
      </div>
    );
  }
  if (p.photo) return <div className="pic photo"><img src={`${url}/${p.photo}`} alt="" draggable={false} loading="lazy" /></div>;
  return <div className="pic words"><p>{p.brief || p.name}</p></div>;
}

const Card = memo(function Card({ p, i, labels }) {
  const menu = usePop();
  const [rename, setRename] = useState(false);
  const mine = labels.filter((l) => p.labels.includes(l.id));
  const facts = [p.seconds ? clock(p.seconds) : null, p.grams ? grams(p.grams) : null].filter(Boolean);
  return (
    <motion.article
      layout="position" className="card" tabIndex={0} role="button" aria-label={p.name} style={{ '--c': p.color }}
      initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.16 } }} transition={{ duration: 0.36, ease: OUT, delay: Math.min(i, 12) * 0.03, layout: { duration: 0.32, ease: OUT } }}
      onClick={() => open(p.id)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(p.id); }} onContextMenu={(e) => { e.preventDefault(); menu.show({ x: e.clientX, y: e.clientY }); }}
    >
      <Picture p={p} />
      <div className="tag">
        <div className="name">{rename ? <Editable start value={p.name} label="Nom" onChange={(name) => patch({ name }, p.id)} onEnd={() => setRename(false)} /> : <b>{p.name}</b>}</div>
        <div className="facts"><StatusChip project={p} small />{p.printed > 0 && p.printed < p.parts ? <span>{p.printed}/{p.parts}</span> : facts.length ? <span>{about(p.slicer)}{facts.join(' · ')}</span> : <span>{when(p.updatedAt)}</span>}</div>
        {mine.length ? <div className="stickers">{mine.map((l) => <span key={l.id}>{l.name}</span>)}</div> : null}
      </div>
      <IconBtn icon={Ellipsis} label="Menu" className={`more ${menu.open ? 'held' : ''}`} onClick={(e) => { e.stopPropagation(); menu.toggle(e); }} />
      <span onClick={(e) => e.stopPropagation()}><ProjectMenu pop={menu} project={p} align={menu.anchor instanceof Element ? 'end' : 'start'} onRename={() => setRename(true)} /></span>
    </motion.article>
  );
});

const plain = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function Library() {
  const library = useApp((s) => s.library);
  const labels = useApp((s) => s.settings.labels);
  const filter = useApp((s) => s.filter);
  const query = useApp((s) => s.query);
  const [naming, setNaming] = useState(null);
  const tabs = useMemo(() => [
    { id: 'all', name: 'Tout', n: library.length },
    ...Object.entries(STATUS).map(([id, s]) => ({ id, name: s.name, dot: s.dot, n: library.filter((p) => p.status === id).length })).filter((t) => t.n),
    ...labels.map((l) => ({ id: l.id, name: l.name, label: true, n: library.filter((p) => p.labels.includes(l.id)).length })).filter((t) => t.n),
  ], [library, labels]);
  useEffect(() => { if (!tabs.some((t) => t.id === filter)) set({ filter: 'all' }); }, [tabs, filter]);
  const q = plain(query.trim());
  const shown = library.filter((p) => (filter === 'all' || p.status === filter || p.labels.includes(filter)) && (!q || plain(`${p.name} ${p.brief} ${labels.filter((l) => p.labels.includes(l.id)).map((l) => l.name).join(' ')}`).includes(q)));
  return (
    <section className="library">
      <nav className="filters">
        <div className="tabs">
          {tabs.map((t) => (naming === t.id ? <Editable key={t.id} start value={t.name} label="Libellé" onChange={(name) => attempt('renameLabel', t.id, name)} onEnd={() => setNaming(null)} /> : (
            <button key={t.id} type="button" aria-pressed={filter === t.id} className={filter === t.id ? 'on' : ''} onClick={() => set({ filter: t.id })} onDoubleClick={() => { if (t.label) setNaming(t.id); }}>
              {filter === t.id ? <motion.i layoutId="filter" className="pill" transition={{ duration: 0.28, ease: OUT }} /> : null}
              <span>{t.dot ? <i className="dot" style={{ background: t.dot }} /> : null}{t.name}<small>{t.n}</small></span>
            </button>
          )))}
        </div>
        <label className="find"><Search size={15} strokeWidth={2} /><input aria-label="Rechercher" value={query} onChange={(e) => set({ query: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') { set({ query: '' }); e.currentTarget.blur(); } }} spellCheck={false} /></label>
        <Btn kind="soft" icon={FileUp} onClick={importStl}>STL</Btn>
      </nav>
      <div className="grid">
        <AnimatePresence mode="popLayout">{shown.map((p, i) => <Card key={p.id} p={p} i={i} labels={labels} />)}</AnimatePresence>
      </div>
      {!shown.length ? <p className="none">Aucun projet</p> : null}
    </section>
  );
}

export function Home() {
  const alone = useApp((s) => !s.library.length);
  return (
    <motion.main className="home" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.22 } }} transition={{ duration: 0.3 }}>
      <header className="bar drag"><Mark /><span className="grow" /><FusionState /><Linked /><IconBtn icon={Settings2} label="Réglages" onClick={() => set({ sheet: 'settings' })} /></header>
      <div className={`home-in ${alone ? 'alone' : ''}`}>
        <Desk alone={alone} />
        {alone ? <Btn kind="ghost" icon={FileUp} onClick={importStl}>Importer un STL</Btn> : <Library />}
      </div>
    </motion.main>
  );
}


