import { X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { attempt, saveSettings, set, setFilament, toast, useApp } from '../store.js';
import { Btn, IconBtn, Nozzle, Sheet, Spool, Toggle, usePop } from './kit.jsx';
import { AiPanel, FilamentPop, PrinterChip, setLibrary } from './pick.jsx';

const PLAN = { pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise', free: 'Gratuit' };

function Clients() {
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState(null);
  const live = useApp((s) => s.mcp.clients);
  const url = useApp((s) => s.mcp.url);
  const load = useCallback(() => attempt('clients').then((l) => setList(l || [])), []);
  useEffect(() => { load(); }, [load]);
  const flip = async (c) => {
    setBusy(c.id);
    const r = await attempt(c.linked ? 'unlink' : 'link', c.id);
    if (r?.restart) toast(`Relance ${c.name}`);
    await load();
    setBusy(null);
  };
  if (!list) return <div className="none"><Nozzle /></div>;
  const shown = list.filter((c) => c.installed || c.linked);
  return (
    <div className="block">
      {shown.map((c) => <div key={c.id} className="item"><span className="grow">{c.name}{live.some((l) => l.active && l.kind === c.id) ? <small>Connecté</small> : null}</span>{busy === c.id ? <Nozzle size={18} /> : null}<Toggle on={c.linked} label={c.name} disabled={!!busy} onChange={() => flip(c)} /></div>)}
      <button type="button" className="item copy" onClick={() => { navigator.clipboard.writeText(url); toast('Adresse copiée'); }}><span className="grow">MCP</span><code>{url}</code></button>
    </div>
  );
}

const FUSION = { ready: 'Prêt', busy: 'Occupé', starting: 'Démarre', off: 'Arrêté', absent: 'Non installé', blocked: 'Attend une réponse', restart: 'À relancer' };

export function Settings() {
  const s = useApp((x) => x.settings);
  const ai = useApp((x) => x.ai);
  const fusion = useApp((x) => x.fusion);
  const pop = usePop();
  const on = ['ready', 'busy', 'blocked'].includes(fusion.state);
  return (
    <Sheet label="Réglages" onClose={() => set({ sheet: null })}>
      <header className="line"><h2>Réglages</h2><span className="grow" /><IconBtn icon={X} label="Fermer" onClick={() => set({ sheet: null })} /></header>
      <div className="scroll">
        <h4>Claude{ai.plan ? <small>{PLAN[String(ai.plan).toLowerCase().replace('claude ', '')] || ai.plan}</small> : null}</h4>
        <div className="block pad"><AiPanel /></div>
        <h4>Autres IA</h4>
        <Clients />
        <h4>Impression</h4>
        <div className="block">
          <div className="item"><span className="grow">Imprimante</span><PrinterChip align="end" /></div>
          <div className="item"><span className="grow">Filament</span><button type="button" className={`chip ${pop.open ? 'held' : ''}`} onClick={pop.toggle}><Spool color={s.filament.color} size={24} /><span>{s.filament.type}</span></button><FilamentPop pop={pop} align="end" color={s.filament.color} material={s.filament.type} onChange={setFilament} /></div>
        </div>
        <h4>Fusion{fusion.version ? <small>{fusion.version}</small> : null}</h4>
        <div className="block">
          <div className="item"><span className="grow">{FUSION[fusion.state] || fusion.state}</span>{on ? <Btn kind="soft small" onClick={() => attempt(fusion.hidden ? 'showFusion' : 'hideFusion')}>{fusion.hidden ? 'Afficher' : 'Masquer'}</Btn> : fusion.state === 'off' || fusion.state === 'restart' ? <Btn kind="soft small" onClick={() => attempt('startFusion')}>Démarrer</Btn> : null}</div>
          <div className="item"><span className="grow">Démarrer avec Strate</span><Toggle on={s.fusionAtStart} label="Démarrer Fusion avec Strate" onChange={(fusionAtStart) => saveSettings({ fusionAtStart })} /></div>
        </div>
        <h4>Général</h4>
        <div className="block">
          <div className="item"><span className="grow">Dossier<small className="path">{s.library}</small></span><Btn kind="soft small" onClick={setLibrary}>Changer</Btn></div>
          <div className="item"><span className="grow">Sons</span><Toggle on={s.sounds} label="Sons" onChange={(sounds) => saveSettings({ sounds })} /></div>
        </div>
      </div>
    </Sheet>
  );
}


