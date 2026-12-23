import { Clapperboard, FileDown, Shrink, Expand } from 'lucide-react';
import { useState } from 'react';
import { about, clock, grams, size } from '../format.js';
import { attempt, go, set, stage, useApp } from '../store.js';
import { needs } from './assembly.jsx';
import { Btn, IconBtn, Strand, Swap } from './kit.jsx';
import { Numbers, Slicer } from './print.jsx';

const KINDS = [['3mf', '3MF'], ['stl', 'STL'], ['step', 'STEP'], ['f3d', 'F3D'], ['notice', 'Notice']];

export function ResultPanel() {
  const p = useApp((s) => s.project);
  const [busy, setBusy] = useState(null);
  const r = p.print?.result;
  const parts = p.parts.filter((x) => !x.ref && x.size);
  const total = parts.reduce((a, x) => a + Math.max(1, x.instances?.length || 1), 0);
  const kit = needs(p.hardware);
  const able = { '3mf': !!r, stl: true, step: p.builds.length > 0, f3d: p.builds.length > 0, notice: !!(p.assembly || r) };
  const save = async (f) => { setBusy(f); await attempt('export', p.id, f); setBusy(null); };
  const tint = (id) => stage.hover(id);
  return (
    <>
      <div className="scroll">
        {p.summary ? <p className="intro">{p.summary}</p> : null}
        <Numbers items={[[total, total > 1 ? 'Pièces' : 'Pièce'], r ? [about(r.slicer) + clock(r.seconds), 'Impression'] : null, r ? [about(r.slicer) + grams(r.grams), 'Matière'] : null]} />
        {r && p.assembly ? <Btn kind="soft wide" icon={Clapperboard} onClick={() => go('print', { film: true })}>Film</Btn> : null}
        <ul className="parts">
          {parts.map((x) => <li key={x.id} onPointerEnter={() => tint(x.id)} onPointerLeave={() => tint(null)}><i className="dot big" style={{ background: x.color || p.color }} /><span className="grow">{x.name}<small>{size(x.size)} mm</small></span>{x.instances?.length > 1 ? <b>× {x.instances.length}</b> : null}</li>)}
          {kit.map(([n, q]) => <li key={n} className="metal"><i className="dot big" /><span className="grow">{n}</span><b>× {q}</b></li>)}
        </ul>
        <h4>Exporter</h4>
        <div className="exports">{KINDS.filter(([k]) => able[k]).map(([k, name]) => <Btn key={k} kind="soft" icon={FileDown} busy={busy === k} disabled={!!busy} onClick={() => save(k)}>{name}</Btn>)}</div>
      </div>
      <div className="foot">
        {p.status === 'a-monter' && p.assembly ? <Btn kind="ink wide" onClick={() => go('assembly')}>Monter</Btn> : r ? <Slicer main={p.status !== 'termine'} /> : <Btn kind="ink wide" onClick={() => go('print')}>Imprimer</Btn>}
      </div>
    </>
  );
}

export function ResultBar() {
  const k = useApp((s) => s.explode);
  const many = useApp((s) => s.project.parts.reduce((a, x) => a + (x.ref ? 0 : Math.max(1, x.instances?.length || 1)), 0) + s.project.hardware.length > 1);
  if (!many) return null;
  const put = (v) => { set({ explode: v }); stage.explode(v); };
  const flip = () => { const to = k > 0.5 ? 0 : 1, from = k, t0 = performance.now(); const run = (now) => { const t = Math.min(1, (now - t0) / 700), e = 1 - (1 - t) ** 3; put(from + (to - from) * e); if (t < 1) requestAnimationFrame(run); }; requestAnimationFrame(run); };
  return (
    <div className="deck slim">
      <IconBtn label={k > 0.5 ? 'Assembler' : 'Éclater'} onClick={flip}><Swap id={k > 0.5 ? 'in' : 'out'}>{k > 0.5 ? <Shrink size={18} strokeWidth={1.8} /> : <Expand size={18} strokeWidth={1.8} />}</Swap></IconBtn>
      <Strand value={k} onChange={put} label="Vue éclatée" />
    </div>
  );
}


