import { ArrowRight, Check, Download, Pause, Play, QrCode, RotateCcw, Video } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { about, clock, grams, mm, visible } from '../format.js';
import { attempt, call, endFilm, markPlate, openSlicer, setFilament, stage, useApp } from '../store.js';
import { Btn, IconBtn, Nozzle, OUT, Popover, Qr, Row, Spool, Strand, Swap, usePop } from './kit.jsx';
import { FilamentPop, PrinterChip } from './pick.jsx';

export function Numbers({ items, dim }) {
  return <dl className={`numbers ${dim ? 'dim' : ''}`}>{items.filter(Boolean).map(([v, k]) => <div key={k}><dd>{v}</dd><dt>{k}</dt></div>)}</dl>;
}

export function Slicer({ main = true }) {
  const printer = useApp((s) => s.printer);
  const ready = useApp((s) => !!s.project.print?.result && !s.project.print.busy);
  const qr = usePop();
  if (!printer) return null;
  const { pc, other, mobile } = printer.apps;
  const app = pc.installed ? pc : other;
  return (
    <div className="slicer">
      {app ? (
        <Btn kind={`${main ? 'ink' : 'soft'} wide`} disabled={!ready} onClick={openSlicer}>{printer.icon ? <img src={printer.icon} width="20" height="20" alt="" /> : null}Ouvrir dans {app.name}</Btn>
      ) : <Btn kind="ink wide" icon={Download} onClick={() => call('openUrl', pc.url)}>Télécharger {pc.name}</Btn>}
      {mobile ? <><IconBtn icon={QrCode} label={mobile.name} className={`boxed ${qr.open ? 'held' : ''}`} onClick={qr.toggle} /><Popover pop={qr} align="end" label={mobile.name} className="phone"><Qr text={mobile.url} size={168} /><b>{mobile.name}</b></Popover></> : null}
    </div>
  );
}

function Edit({ field, value, onSave, onReset }) {
  const [v, setV] = useState(value);
  if (field.kind === 'choice' || field.kind === 'flag') return <div className="options">{Object.entries(field.values).map(([k, name]) => <Row key={k} checked={name === value} onClick={() => onSave(k)}>{name}</Row>)}{onReset ? <><hr /><Row icon={RotateCcw} onClick={onReset}>Préréglage</Row></> : null}</div>;
  return (
    <form className="edit" onSubmit={(e) => { e.preventDefault(); onSave(v); }}>
      <label className="answer"><input data-focus inputMode="decimal" aria-label={field.label} value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()} />{field.unit ? <span>{field.unit}</span> : null}</label>
      <div className="line">{onReset ? <Btn kind="ghost" onClick={onReset}>Préréglage</Btn> : null}<span className="grow" /><Btn kind="ink" type="submit">Appliquer</Btn></div>
    </form>
  );
}

let fieldsCache = null;
function Change({ c, own }) {
  const pop = usePop();
  const id = useApp((s) => s.id);
  const family = useApp((s) => s.printer?.apps.pc.family || 'bambu');
  const [field, setField] = useState(null);
  const show = async (e) => {
    const el = e.currentTarget;
    if (!fieldsCache || fieldsCache.family !== family) fieldsCache = { family, list: await call('printFields', family) };
    setField(fieldsCache.list.find((f) => f.key === c.key));
    pop.show(el);
  };
  const save = (v) => { pop.close(); attempt('setPrintValue', id, c.key, v); };
  const bare = String(c.value).replace(/\s*(mm\/s|mm|%|°C|°)$/, '');
  return (
    <>
      <button type="button" className={`change ${pop.open ? 'held' : ''}`} disabled={own} onClick={show}>
        <span className="grow">{c.label}{c.why ? <small>{c.why}</small> : null}</span>
        <span className="swapv">{c.from ? <><i>{c.from}</i><ArrowRight size={12} strokeWidth={2} /></> : null}<b>{c.value}</b></span>
      </button>
      {field ? <Popover pop={pop} align="end" label={c.label} className="menu"><Edit field={field} value={field.kind === 'choice' || field.kind === 'flag' ? c.value : bare} onSave={save} onReset={() => save(null)} /></Popover> : null}
    </>
  );
}

function Changes({ list, own }) {
  const groups = useMemo(() => { const g = new Map(); for (const c of list) g.set(c.tab, [...(g.get(c.tab) || []), c]); return [...g]; }, [list]);
  return groups.map(([tab, items]) => <div key={tab} className="group"><h4>{tab}</h4>{items.map((c) => <Change key={c.key} c={c} own={own} />)}</div>);
}

function Preset({ result }) {
  const pop = usePop();
  const id = useApp((s) => s.id);
  const list = useApp((s) => s.printer?.presets) || [];
  return (
    <>
      <button type="button" className={`change ${pop.open ? 'held' : ''}`} disabled={list.length < 2} onClick={pop.toggle}><span className="grow">Préréglage</span><b>{result.preset}</b></button>
      <Popover pop={pop} align="end" label="Préréglage" className="menu">{list.map((n) => <Row key={n} checked={n === result.preset} onClick={() => { pop.close(); attempt('reslice', id, { preset: n }); }}>{n}</Row>)}</Popover>
    </>
  );
}

function Filament({ result }) {
  const pop = usePop();
  const project = useApp((s) => s.project);
  return (
    <>
      <button type="button" className={`change ${pop.open ? 'held' : ''}`} onClick={pop.toggle}>
        <span className="grow">Filament</span>
        <span className="reels">{result.filaments.map((f) => <Spool key={f.color + f.name} color={f.color} size={20} />)}<b>{[...new Set(result.filaments.map((f) => f.name))].join(', ')}</b></span>
      </button>
      <FilamentPop pop={pop} align="end" color={project.color} material={project.material} onChange={setFilament} />
    </>
  );
}

function Plates({ result }) {
  const project = useApp((s) => s.project);
  const plate = useApp((s) => s.print?.plate ?? -1);
  const need = useMemo(() => { const seen = {}; return result.plates.map((p) => { const own = {}; for (const it of p.items) { seen[it.part] = (seen[it.part] || 0) + 1; own[it.part] = seen[it.part]; } return own; }); }, [result]);
  const single = result.plates.length === 1;
  return (
    <div className="plates">
      {result.plates.map((p, i) => {
        const done = Object.entries(need[i]).every(([part, n]) => (project.printed[part] || 0) >= n);
        const see = () => { const s = stage.print; if (s?.plates) { s.setCinema(true); s.seek(s.plates[i].at, true); s.play(); } };
        return (
          <div key={p.index} className={`plate ${plate === i ? 'on' : ''} ${done ? 'done' : ''}`}>
            {single ? null : <button type="button" className="see" onClick={see}><i className="dot big" style={{ background: p.color }} /><span className="grow">Plateau {p.index}<small>{clock(p.seconds)} · {grams(p.grams)}</small></span></button>}
            <button type="button" className={`tick ${single ? 'wide' : ''} ${done ? 'on' : ''}`} aria-pressed={done} onClick={() => markPlate(p, !done)}><Swap id={done ? 'y' : 'n'}>{done ? <Check size={15} strokeWidth={2.6} /> : <i className="ring" />}</Swap><span>Imprimé</span></button>
          </div>
        );
      })}
    </div>
  );
}

export function PrintPanel() {
  const project = useApp((s) => s.project);
  const printer = useApp((s) => s.printer);
  const wanted = useApp((s) => s.project.printer?.id || s.settings.printer?.id);
  const calm = useApp((s) => !s.chat.busy && !s.building && !s.project.activity?.building);
  const pr = project.print || {};
  const r = pr.result;
  const old = !!r && r.revision !== undefined && r.revision !== project.revision;
  const asked = useRef(null);
  useEffect(() => {
    const key = `${project.id}|${project.revision}`;
    if ((r && !old) || pr.busy || (pr.error && !old) || !wanted || asked.current === key || !calm) return;
    asked.current = key;
    if (!project.printer) call('setPrinter', project.id, useApp.getState().settings.printer).then(() => attempt('reslice', project.id, {}));
    else attempt('reslice', project.id, {});
  }, [r, old, pr.busy, pr.error, wanted, project.id, project.revision, project.printer, calm]);
  const names = Object.fromEntries(project.parts.map((p) => [p.id, p.name]));
  const near = about(r?.slicer);
  return (
    <div className="scroll">
      <div className="line"><PrinterChip align="end" /><span className="grow" />{printer ? <small className="soft">Buse {mm(r?.nozzle || project.printer?.nozzle || 0.4)}</small> : null}</div>
      {r ? <Numbers dim={pr.busy} items={[[near + clock(r.seconds), 'Durée'], [near + grams(r.grams), 'Matière'], r.plates.length > 1 ? [r.plates.length, 'Plateaux'] : [r.plates[0].layers, 'Couches']]} /> : null}
      {pr.busy ? <div className="working"><Nozzle size={24} /><span>Découpe</span></div> : null}
      {pr.error && !pr.busy ? <div className="stack"><p className="bad">{pr.error}</p><Btn onClick={() => attempt('reslice', project.id, {})}>Réessayer</Btn></div> : null}
      {r ? (
        <>
          <Slicer main={!['a-monter', 'termine'].includes(project.status)} />
          <div className={`changes ${pr.busy ? 'dim' : ''}`}>
            {r.preset ? <Preset result={r} /> : null}
            <Filament result={r} />
            {r.temperatures ? <div className="change flat"><span className="grow">Buse</span><b>{r.temperatures.nozzle} °C</b></div> : null}
            {r.temperatures ? <div className="change flat"><span className="grow">Plateau{r.temperatures.plate ? <small>{r.temperatures.plate}</small> : null}</span><b>{r.temperatures.bed} °C</b></div> : null}
            <Changes list={r.changes} />
            {Object.entries(r.parts || {}).filter(([, l]) => l.length).map(([id, l]) => <Fragment key={id}><h3>{names[id]}</h3><Changes list={l} own /></Fragment>)}
            {r.warnings?.length ? <ul className="warnings">{r.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
          </div>
          <Plates result={r} />
        </>
      ) : null}
    </div>
  );
}

const SPEEDS = [1, 2, 4, 0.5];
export function PrintBar() {
  const s = useApp((x) => x.print);
  const film = useApp((x) => x.film);
  const color = useApp((x) => x.project.print?.result?.plates[x.print?.plate || 0]?.color || x.project.color);
  const live = useCallback(() => (stage.print?.plates ? stage.print.time / stage.print.total : null), []);
  const was = useRef(false);
  if (!s) return null;
  const show = stage.print;
  const speed = () => { show.speed = SPEEDS[(SPEEDS.indexOf(show.speed) + 1) % SPEEDS.length]; show.emit(true); };
  return (
    <div className="deck" style={{ '--strand': visible(color, true) }}>
      <IconBtn label={s.playing ? 'Pause' : 'Lecture'} className="play" onClick={() => (s.playing ? show.pause() : show.play())}><Swap id={s.playing ? 'pause' : 'play'}>{s.playing ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} />}</Swap></IconBtn>
      <Strand value={s.time} max={s.total} marks={s.marks.slice(1)} live={live} label="Impression" text={`Couche ${s.layer} sur ${s.layers}`} onChange={(t) => show.seek(t)} onGrab={(on) => { if (on) { was.current = s.playing; show.playing = false; } else if (was.current) show.play(); }} />
      <div className="count"><b>{s.plates > 1 ? `${s.plate + 1}/${s.plates} · ` : ''}{s.layer}<small>/{s.layers}</small></b><small>{clock(s.seconds)}</small></div>
      <Btn kind="ghost small num" onClick={speed}>{String(s.speed).replace('.', ',')}×</Btn>
      <AnimatePresence initial={false}>{s.cinema ? null : <motion.span key="cam" initial={{ width: 0, opacity: 0 }} animate={{ width: 38, opacity: 1 }} exit={{ width: 0, opacity: 0 }} transition={{ duration: 0.2, ease: OUT }}><IconBtn icon={Video} label="Caméra automatique" onClick={() => show.setCinema(true)} /></motion.span>}</AnimatePresence>
      {film ? <Btn kind="ghost small" onClick={endFilm}>Passer</Btn> : null}
    </div>
  );
}
