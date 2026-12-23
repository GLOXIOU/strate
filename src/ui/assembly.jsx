import { ChevronLeft, ChevronRight, Pause, Play, Wrench } from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { label } from '../stage/hardware.js';
import { assembled, endFilm, go, send, stage, useApp } from '../store.js';
import { Btn, IconBtn, OUT, Swap } from './kit.jsx';

export function needs(list) {
  const m = new Map();
  for (const h of list) { const n = label(h); m.set(n, (m.get(n) || 0) + 1); }
  return [...m];
}

export function AssemblyPanel() {
  const project = useApp((s) => s.project);
  const at = useApp((s) => s.step?.index ?? 0);
  const done = useApp((s) => !!s.step?.done);
  const busy = useApp((s) => s.chat.busy);
  const a = project.assembly;
  const list = useRef(null);
  const kit = useMemo(() => needs(project.hardware), [project.hardware]);
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [at]);
  if (!a) return <div className="stack mid"><Btn kind="ink" icon={Wrench} disabled={busy} onClick={() => { go('design'); send('Écris la notice de montage.', []); }}>Écrire la notice</Btn></div>;
  const last = at === a.steps.length - 1;
  return (
    <>
      <div className="scroll">
        {a.intro ? <p className="intro">{a.intro}</p> : null}
        {kit.length || a.tools?.length ? <div className="kit">{kit.map(([n, q]) => <span key={n}><b>{q} ×</b> {n}</span>)}{a.tools?.map((t) => <span key={t} className="tool">{t}</span>)}</div> : null}
        <ol ref={list} className="moves">
          {a.steps.map((s, i) => (
            <li key={s.id} className={i === at ? 'on' : i < at || done ? 'past' : ''}>
              <button type="button" aria-current={i === at ? 'step' : undefined} onClick={() => { stage.assembly.auto = false; stage.assembly.goto(i); }}>
                <i>{i + 1}</i>
                <span className="grow"><b>{s.title}</b>
                  <motion.span className="more" initial={false} animate={{ height: i === at ? 'auto' : 0, opacity: i === at ? 1 : 0 }} transition={{ duration: 0.3, ease: OUT }}>
                    <span>{s.text}</span>
                    {s.hardware.length ? <small>{needs(project.hardware.filter((h) => s.hardware.includes(h.id))).map(([n, q]) => `${q} × ${n}`).join(', ')}</small> : null}
                    {s.tip ? <em>{s.tip}</em> : null}
                  </motion.span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      {project.status === 'termine' ? null : <div className="foot"><Btn kind={`${last ? 'ink' : 'soft'} wide`} onClick={assembled}>Montage terminé</Btn></div>}
    </>
  );
}

export function AssemblyBar() {
  const s = useApp((x) => x.step);
  const film = useApp((x) => x.film);
  const ref = useRef(null);
  const live = useCallback(() => { const a = stage.assembly; return a ? { i: a.index, t: a.t } : null; }, []);
  useEffect(() => {
    let raf = 0;
    const run = () => { raf = requestAnimationFrame(run); const v = live(); if (!v || !ref.current) return; [...ref.current.children].forEach((el, i) => el.style.setProperty('--k', i < v.i ? 1 : i === v.i ? v.t : 0)); };
    run();
    return () => cancelAnimationFrame(raf);
  }, [live]);
  if (!s) return null;
  const a = stage.assembly;
  const to = (i) => { a.auto = false; a.goto(i); };
  return (
    <div className="deck">
      <IconBtn icon={ChevronLeft} size={20} label="Étape précédente" disabled={s.index === 0} onClick={() => to(s.index - 1)} />
      <IconBtn label={s.playing ? 'Pause' : 'Lecture'} className="play" onClick={() => a.toggle()}><Swap id={s.playing ? 'pause' : 'play'}>{s.playing ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} />}</Swap></IconBtn>
      <IconBtn icon={ChevronRight} size={20} label="Étape suivante" disabled={s.index >= s.count - 1} onClick={() => to(s.index + 1)} />
      <div ref={ref} className="beads" aria-hidden="true">{Array.from({ length: s.count }, (_, i) => <button key={i} type="button" tabIndex={-1} onClick={() => to(i)}><i /></button>)}</div>
      <div className="count"><b>{s.index + 1}<small>/{s.count}</small></b></div>
      {film ? <Btn kind="ghost small" onClick={endFilm}>Passer</Btn> : null}
    </div>
  );
}


