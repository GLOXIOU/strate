import { ArrowUp, Box, Check, Eye, Globe, ImagePlus, ListOrdered, MessageCircleQuestion, Printer, ScanSearch, SlidersHorizontal, Square, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { attempt, call, pickPhotos, select, send, useApp, write } from '../store.js';
import { paste, Photos } from './home.jsx';
import { Btn, IconBtn, Nozzle, OUT, Swap } from './kit.jsx';
import { Md } from './md.jsx';
import { AiChip } from './pick.jsx';

const ICON = { build: Box, look: Eye, check_design: ScanSearch, find_printer: Printer, set_printer: Printer, set_print: SlidersHorizontal, set_assembly: ListOrdered, ask_user: MessageCircleQuestion, finish: Check, WebSearch: Globe, WebFetch: Globe };
const spent = (ms) => (ms > 90000 ? `${Math.round(ms / 60000)} min` : ms > 1500 ? `${Math.round(ms / 1000)} s` : null);

function Step({ s, active = true }) {
  const Icon = ICON[s.tool] || Box;
  return (
    <motion.li className={`step ${s.state === 'run' && !active ? 'wait' : s.state}`} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.24, ease: OUT }}>
      <Icon size={15} strokeWidth={1.8} />
      <span className="grow">{s.title}{s.detail ? <small>{s.detail}</small> : null}</span>
      <Swap id={s.state === 'run' && !active ? 'wait' : s.state}>{s.state === 'run' ? (active ? <Nozzle size={17} /> : null) : s.state === 'error' ? <small>Repris</small> : s.state === 'stop' ? <small>Arrêté</small> : <small>{spent(s.ms)}</small>}</Swap>
    </motion.li>
  );
}

function add(steps, b) {
  const prev = steps[steps.length - 1];
  if (b.tool === 'look' && prev?.tool === 'look') steps[steps.length - 1] = { ...b, id: prev.id, ms: (prev.ms || 0) + (b.ms || 0), state: prev.state === 'run' ? 'run' : b.state };
  else steps.push(b);
}

function grouped(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.type !== 'step') { out.push(b); continue; }
    if (!out[out.length - 1]?.steps) out.push({ steps: [] });
    add(out[out.length - 1].steps, b);
  }
  return out;
}

export const running = (blocks) => blocks?.find((b) => b.type === 'step' && b.state === 'run');

const Message = memo(function Message({ m, project }) {
  if (m.role === 'user') {
    return (
      <div className="msg mine">
        {m.photos?.length ? <div className="shots">{m.photos.map((f) => <img key={f} src={`strate://p/${project}/${f}`} alt="" draggable={false} />)}</div> : null}
        {m.text ? <p>{m.text}</p> : null}
      </div>
    );
  }
  if (m.role === 'note') return <div className={`msg note ${m.error ? 'bad' : ''}`}><p>{m.text}</p></div>;
  const parts = grouped(m.blocks);
  const now = running(parts.flatMap((b) => b.steps || []))?.id;
  const last = m.blocks[m.blocks.length - 1];
  const quiet = !m.done && !now && (m.thinking || !last || last.type === 'step');
  return (
    <div className="msg his">
      {parts.map((b, i) => (b.steps ? <ul key={i} className="steps">{b.steps.map((s) => <Step key={s.id} s={s} active={s.id === now} />)}</ul> : <div key={i} className="prose"><Md text={b.text} /></div>))}
      {quiet ? <div className="thinking"><Nozzle size={22} /></div> : null}
    </div>
  );
}, (a, b) => a.project === b.project && a.m === b.m);

function Remote() {
  const list = useApp((s) => s.remote);
  if (!list.length) return null;
  const groups = [];
  for (const a of list) {
    if (groups[groups.length - 1]?.name !== a.client) groups.push({ name: a.client, items: [] });
    add(groups[groups.length - 1].items, a);
  }
  return groups.map((g) => <div key={g.items[0].id} className="msg his"><h4>{g.name}</h4><ul className="steps">{g.items.map((a) => <Step key={a.id} s={a} />)}</ul></div>);
}

function Question({ q, value, onChange, only, onSend }) {
  const own = q.kind === 'choice' && value !== undefined && value !== '' && !q.options?.includes(value);
  return (
    <div className="question">
      <p>{q.question}</p>
      {q.kind === 'choice' ? (
        <div className="answers">
          {q.options?.map((o) => <button key={o} type="button" className={value === o ? 'on' : ''} aria-pressed={value === o} onClick={() => (only ? onSend([o]) : onChange(o))}>{o}</button>)}
          <input aria-label="Autre" placeholder="Autre" className={own ? 'on' : ''} value={own ? value : ''} onChange={(e) => onChange(e.target.value)} />
        </div>
      ) : (
        <label className="answer"><input data-focus inputMode={q.kind === 'number' ? 'decimal' : 'text'} aria-label={q.question} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />{q.unit ? <span>{q.unit}</span> : null}</label>
      )}
    </div>
  );
}

function Ask({ ask }) {
  const [v, setV] = useState(() => ask.questions.map((q) => (q.suggested !== undefined ? String(q.suggested) : '')));
  const ref = useRef(null);
  useEffect(() => { ref.current?.querySelector('[data-focus]')?.select(); }, []);
  const reply = (list) => call('answer', ask.id, list.map((x, i) => { const q = ask.questions[i]; const n = Number(String(x).replace(',', '.')); return q.kind === 'number' && x !== '' && Number.isFinite(n) ? n : x || null; }));
  const only = ask.questions.length === 1 && ask.questions[0].kind === 'choice';
  const full = v.every((x) => String(x).trim());
  return (
    <motion.form ref={ref} className="ask" onSubmit={(e) => { e.preventDefault(); if (full) reply(v); }} initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.16 } }} transition={{ duration: 0.3, ease: OUT }}>
      {ask.questions.map((q, i) => <Question key={q.question} q={q} value={v[i]} only={only} onSend={reply} onChange={(x) => setV((o) => o.map((y, k) => (k === i ? x : y)))} />)}
      <div className="line"><Btn kind="ghost" onClick={() => call('answer', ask.id, null)}>Passer</Btn><span className="grow" /><Btn kind="ink" type="submit" disabled={!full}>Répondre</Btn></div>
    </motion.form>
  );
}

function Reply() {
  const reply = useApp((s) => s.reply);
  const busy = useApp((s) => s.chat.busy);
  const selected = useApp((s) => s.selected);
  const parts = useApp((s) => s.project.parts);
  const signedOut = useApp((s) => s.ai.signedOut || s.ai.available === false);
  const ref = useRef(null);
  const ok = (reply.text.trim() || reply.photos.length) && !busy;
  useEffect(() => { if (selected.length) ref.current?.focus({ preventScroll: true }); }, [selected.length]);
  return (
    <div className="reply">
      {signedOut && !busy ? <div className="line gap"><Btn kind="soft" onClick={() => attempt('terminal')}>Se connecter à Claude</Btn></div> : null}
      {selected.length ? <div className="picked">{selected.map((id) => <button key={id} type="button" onClick={() => select(selected.filter((x) => x !== id))}>{parts.find((p) => p.id === id)?.name}<X size={12} strokeWidth={2.2} /></button>)}</div> : null}
      <Photos list={reply.photos} />
      <textarea ref={ref} aria-label="Message" rows={1} value={reply.text} onChange={(e) => write({ text: e.target.value }, 'reply')} onPaste={paste} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (ok) send(); } }} />
      <div className="tools">
        <IconBtn icon={ImagePlus} size={18} label="Ajouter des photos" onClick={pickPhotos} />
        <span className="grow" />
        <AiChip />
        <button type="button" className={`go ${busy ? 'stop' : ''}`} aria-label={busy ? 'Arrêter' : 'Envoyer'} disabled={!busy && !ok} onClick={() => (busy ? attempt('stop', useApp.getState().id) : send())}>
          <Swap id={busy ? 'stop' : 'go'}>{busy ? <Square size={13} fill="currentColor" strokeWidth={0} /> : <ArrowUp size={18} strokeWidth={2.2} />}</Swap>
        </button>
      </div>
    </div>
  );
}

export function Chat() {
  const chat = useApp((s) => s.chat);
  const id = useApp((s) => s.id);
  const asks = useApp((s) => s.asks);
  const remote = useApp((s) => s.remote);
  const box = useRef(null);
  const stick = useRef(true);
  useLayoutEffect(() => { const el = box.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [chat, asks, remote]);
  const waiting = chat.busy && chat.messages[chat.messages.length - 1]?.role === 'user';
  return (
    <div className="chat">
      <div ref={box} className="log" role="log" onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        {chat.messages.map((m) => <Message key={m.id} m={m} project={id} />)}
        <Remote />
        {waiting ? <div className="msg his"><div className="thinking"><Nozzle size={22} /></div></div> : null}
      </div>
      <AnimatePresence>{asks.map((a) => <Ask key={a.id} ask={a} />)}</AnimatePresence>
      <Reply />
    </div>
  );
}
