import { Check, ChevronLeft, ChevronRight, CircleDashed, Copy, Download, FolderOpen, Pencil, Plus, QrCode, Search, Tag, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { colorName, FILAMENTS, MATERIALS, size, STATUS } from '../format.js';
import { attempt, call, choosePrinter, open, patch, removeProject, toast, useApp } from '../store.js';
import { Btn, Cover, IconBtn, Nozzle, OUT, Popover, Qr, Row, Segmented, Spool, usePop } from './kit.jsx';

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export function FilamentPop({ pop, color, material, onChange, side, align }) {
  const timer = useRef(null);
  const [any, setAny] = useState(color);
  useEffect(() => setAny(color), [color]);
  const free = (c) => { setAny(c); clearTimeout(timer.current); timer.current = setTimeout(() => onChange({ color: c }), 220); };
  return (
    <Popover pop={pop} side={side} align={align} label="Filament" className="filaments">
      <div className="spools">
        {FILAMENTS.map(([name, c]) => <button key={c} type="button" aria-label={name} aria-pressed={same(c, color)} className={same(c, color) ? 'on' : ''} onClick={() => onChange({ color: c })}><Spool color={c} size={36} /></button>)}
      </div>
      <div className="line">
        <label className="any"><Spool color={any} size={26} /><span>{colorName(any) || any.toUpperCase()}</span><input type="color" value={any} aria-label="Couleur" onChange={(e) => free(e.target.value)} /></label>
      </div>
      <Segmented id="material" value={MATERIALS.includes(material) ? material : null} onChange={(m) => onChange({ material: m })} items={MATERIALS.map((m) => ({ id: m, label: m }))} label="Matière" />
    </Popover>
  );
}

export function FilamentChip({ color, material, onChange, turn = 0, side, align }) {
  const pop = usePop();
  return (
    <>
      <button type="button" className={`chip ${pop.open ? 'held' : ''}`} aria-label={`Filament ${material}`} onClick={pop.toggle}><Spool color={color} size={26} turn={turn} /><span>{material}</span></button>
      <FilamentPop pop={pop} color={color} material={material} onChange={onChange} side={side} align={align} />
    </>
  );
}

function PrinterCard({ printer }) {
  const [qr, setQr] = useState(false);
  const { apps } = printer;
  return (
    <div className="machine">
      <div className="who">
        <Cover id={printer.id} kind={printer.kin} size={92} />
        <div><b>{printer.name}</b><small>{printer.brand}</small><small>{size(printer.bed)} × {printer.height}</small></div>
      </div>
      <AppRow app={apps.pc} icon={apps.pc.installed ? printer.icon : null} />
      {apps.other ? <AppRow app={apps.other} icon={printer.icon} /> : null}
      {apps.mobile ? (
        <>
          <div className="app"><i className="glyph"><QrCode size={18} strokeWidth={1.7} /></i><b className="grow">{apps.mobile.name}</b><Btn kind="soft small" aria-expanded={qr} onClick={() => setQr(!qr)}>{qr ? 'Fermer' : 'QR code'}</Btn></div>
          <AnimatePresence initial={false}>
            {qr ? <motion.div key="qr" className="qr-box" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0, transition: { duration: 0.18 } }} transition={{ duration: 0.28, ease: OUT }}><Qr text={apps.mobile.url} /></motion.div> : null}
          </AnimatePresence>
        </>
      ) : null}
    </div>
  );
}

function AppRow({ app, icon }) {
  return (
    <div className="app">
      {icon ? <img src={icon} width="28" height="28" alt="" /> : <i className="glyph"><Download size={17} strokeWidth={1.7} /></i>}
      <b className="grow">{app.name}</b>
      {app.installed ? <span className="have"><Check size={14} strokeWidth={2.2} />Installé</span> : <Btn kind="soft small" onClick={() => call('openUrl', app.url)}>Télécharger</Btn>}
    </div>
  );
}

function PrinterFinder({ onPick }) {
  const printer = useApp((s) => s.printer);
  const wanted = useApp((s) => s.project?.printer?.id || s.settings?.printer?.id);
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [at, setAt] = useState(0);
  useEffect(() => {
    let on = true;
    if (!q.trim()) { setList(null); return undefined; }
    call('searchPrinters', q).then((l) => { if (on) { setList(l); setAt(0); } });
    return () => { on = false; };
  }, [q]);
  const pick = (p) => { setQ(''); choosePrinter(p); onPick?.(p); };
  const key = (e) => {
    if (!list?.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((at + 1) % list.length); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setAt((at - 1 + list.length) % list.length); }
    if (e.key === 'Enter') { e.preventDefault(); pick(list[at]); }
  };
  return (
    <div className="finder">
      <label className="find wide"><Search size={16} strokeWidth={1.9} /><input data-focus aria-label="Imprimante" placeholder="Imprimante" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} spellCheck={false} />{q ? <IconBtn icon={X} size={14} label="Effacer" onClick={() => setQ('')} /> : null}</label>
      {list ? (
        <div className="found">
          {list.map((p, i) => <Row key={p.id} className={i === at ? 'at' : ''} mark={<Cover id={p.id} kind={p.kin} size={44} />} onMouseEnter={() => setAt(i)} onClick={() => pick(p)} right={<small className="end">{p.app}{p.mobile ? <><br />{p.mobile}</> : null}</small>}><b>{p.name}</b><small>{p.brand} · {size(p.bed)} × {p.height}</small></Row>)}
          {!list.length ? <p className="none">Aucune imprimante</p> : null}
        </div>
      ) : printer ? <PrinterCard key={printer.id} printer={printer} /> : wanted ? <div className="none"><Nozzle /></div> : null}
    </div>
  );
}

export function PrinterChip({ side, align }) {
  const pop = usePop();
  const printer = useApp((s) => s.printer);
  const wanted = useApp((s) => s.project?.printer?.id || s.settings?.printer?.id);
  return (
    <>
      <button type="button" className={`chip ${pop.open ? 'held' : ''}`} onClick={pop.toggle}>{wanted ? <Cover id={wanted} kind={printer?.kin} size={28} /> : null}<span>{printer ? printer.name : wanted ? <Nozzle /> : 'Imprimante'}</span></button>
      <Popover pop={pop} side={side} align={align} label="Imprimante" className="printers"><PrinterFinder /></Popover>
    </>
  );
}

const EFFORT = { low: 'Faible', medium: 'Moyen', high: 'Élevé', xhigh: 'Très élevé', max: 'Max' };
const modelName = (id) => {
  const m = String(id || '').match(/claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|\[|$)/);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : null;
};
const hour = (t) => new Date(t).toLocaleString('fr-FR', { ...(t - Date.now() > 864e5 ? { weekday: 'short' } : {}), hour: '2-digit', minute: '2-digit' });

export function AiPanel() {
  const ai = useApp((s) => s.ai);
  if (ai.available === false) return <div className="stack"><p>Claude Code n'est pas installé</p><Btn kind="ink" onClick={() => call('openUrl', 'https://code.claude.com/docs/en/setup')}>Installer</Btn><Btn onClick={() => attempt('probe', { maxAge: 0 })}>Vérifier</Btn></div>;
  if (ai.signedOut) return <div className="stack"><p>Claude n'est pas connecté à ton compte</p><Btn kind="ink" onClick={() => attempt('terminal')}>Se connecter</Btn><Btn onClick={() => attempt('probe', { maxAge: 0 })}>Vérifier</Btn></div>;
  if (!ai.models) return <div className="none"><Nozzle /></div>;
  const cur = ai.models.find((m) => m.resolved === ai.model) || ai.models[0];
  return (
    <>
      <div className="models">{ai.models.map((m) => <Row key={m.value} checked={m === cur} onClick={() => attempt('chooseAi', { model: m.value })}>{modelName(m.resolved) || m.name}</Row>)}</div>
      {cur.efforts?.length ? <Segmented id="effort" label="Effort" value={ai.effort} onChange={(effort) => attempt('chooseAi', { effort })} items={cur.efforts.map((e) => ({ id: e, label: EFFORT[e] }))} /> : null}
      {ai.usage?.length ? <div className="usage">{ai.usage.map((u) => <div key={u.id}><span>{u.id === 'session' ? 'Session' : 'Semaine'}</span><i><b style={{ width: `${Math.min(100, u.pct)}%` }} /></i><small>{u.pct} %{u.resetsAt ? ` · ${hour(u.resetsAt)}` : ''}</small></div>)}</div> : null}
    </>
  );
}

export function AiChip({ side = 'top', align = 'end' }) {
  const pop = usePop();
  const ai = useApp((s) => s.ai);
  const bad = ai.available === false || ai.signedOut || ai.limited;
  return (
    <>
      <button type="button" className={`chip quiet ${pop.open ? 'held' : ''}`} onClick={pop.toggle}>{bad ? <i className="dot warn" /> : null}<span>{modelName(ai.model) || 'Claude'}</span></button>
      <Popover pop={pop} side={side} align={align} label="Claude" className="ai"><AiPanel /></Popover>
    </>
  );
}

function StatusList({ value, onPick }) {
  return Object.entries(STATUS).map(([id, s]) => <Row key={id} dot={s.dot} checked={id === value} onClick={() => onPick(id)}>{s.name}</Row>);
}

export function StatusChip({ project, align = 'start', small = false }) {
  const pop = usePop();
  const s = STATUS[project.status];
  return (
    <>
      <button type="button" className={`status ${small ? 'small' : ''} ${pop.open ? 'held' : ''}`} onClick={(e) => { e.stopPropagation(); pop.toggle(e); }}><i className="dot" style={{ background: s.dot }} /><span>{s.name}</span></button>
      <Popover pop={pop} align={align} label="Statut" className="menu"><StatusList value={project.status} onPick={(status) => { pop.close(); patch({ status }, project.id); }} /></Popover>
    </>
  );
}

function LabelsEditor({ project }) {
  const labels = useApp((s) => s.settings.labels);
  const [text, setText] = useState('');
  const [sure, setSure] = useState(null);
  const flip = (id) => patch({ labels: project.labels.includes(id) ? project.labels.filter((x) => x !== id) : [...project.labels, id] }, project.id);
  const add = async () => {
    if (!text.trim()) return;
    const r = await attempt('label', text);
    setText('');
    if (r && !project.labels.includes(r.id)) patch({ labels: [...project.labels, r.id] }, project.id);
  };
  return (
    <div className="labels">
      {labels.map((l) => (
        sure === l.id
          ? <Row key={l.id} icon={Trash2} danger onClick={() => { setSure(null); attempt('removeLabel', l.id); }}>Supprimer {l.name}</Row>
          : <div key={l.id} className="pair"><Row icon={Tag} checked={project.labels.includes(l.id)} onClick={() => flip(l.id)}>{l.name}</Row><IconBtn icon={X} size={13} label={`Supprimer ${l.name}`} onClick={() => setSure(l.id)} /></div>
      ))}
      <form className="find wide" onSubmit={(e) => { e.preventDefault(); add(); }}><Plus size={15} strokeWidth={2} /><input data-focus aria-label="Nouveau libellé" placeholder="Libellé" maxLength={24} value={text} onChange={(e) => setText(e.target.value)} />{text.trim() ? <IconBtn icon={Check} size={15} label="Ajouter" type="submit" /> : null}</form>
    </div>
  );
}

export function ProjectMenu({ pop, project, align = 'end', onRename }) {
  const [page, setPage] = useState('main');
  const [sure, setSure] = useState(false);
  const box = useRef(null);
  const shown = useRef('main');
  useEffect(() => { if (pop.open) { setPage('main'); setSure(false); } }, [pop.open]);
  useEffect(() => {
    if (shown.current !== page) (box.current?.querySelector('[data-focus]') || box.current?.querySelector('[data-row]'))?.focus({ preventScroll: true });
    shown.current = page;
  }, [page]);
  const run = (fn) => () => { pop.close(); fn(); };
  const back = <Row icon={ChevronLeft} className="back" onClick={() => setPage('main')}>{page === 'status' ? 'Statut' : 'Libellés'}</Row>;
  return (
    <Popover pop={pop} align={align} label={project.name} className="menu">
      <motion.div ref={box} key={page} initial={{ opacity: 0, x: page === 'main' ? -10 : 10 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.18, ease: OUT }}>
        {page === 'main' ? (
          <>
            <Row icon={CircleDashed} right={<ChevronRight size={15} />} onClick={() => setPage('status')}>Statut</Row>
            <Row icon={Tag} right={<ChevronRight size={15} />} onClick={() => setPage('labels')}>Libellés</Row>
            <hr />
            <Row icon={Pencil} onClick={run(onRename)}>Renommer</Row>
            <Row icon={Copy} onClick={run(async () => { const id = await attempt('duplicate', project.id); if (id) toast(`${project.name} dupliqué`, { action: { label: 'Ouvrir', run: () => open(id) } }); })}>Dupliquer</Row>
            <Row icon={FolderOpen} onClick={run(() => attempt('reveal', project.id))}>Ouvrir le dossier</Row>
            <hr />
            <Row icon={Trash2} danger onClick={() => (sure ? run(() => removeProject(project.id))() : setSure(true))}>{sure ? 'Confirmer' : 'Supprimer'}</Row>
          </>
        ) : page === 'status' ? <>{back}<StatusList value={project.status} onPick={(status) => { pop.close(); patch({ status }, project.id); }} /></> : <>{back}<LabelsEditor project={project} /></>}
      </motion.div>
    </Popover>
  );
}

export const setLibrary = async () => { const s = await attempt('pickLibrary'); if (s) useApp.setState({ settings: s }); };

