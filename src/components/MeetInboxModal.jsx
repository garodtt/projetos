import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { isGoogleConfigured, syncMeetNow, getGoogleConnection } from '../lib/google';
import { useModalShortcuts } from '../hooks/useModalShortcuts';
import { useToast } from './Toast';
import { formatHours } from '../utils/resources';
import { XIcon, VideoIcon, RefreshIcon, ExternalLinkIcon, CircleCheckIcon, GoogleIcon, UsersIcon } from './icons/Icons';
import EmptyState from './EmptyState';

const TABS = [
  { id: 'pendente', label: 'Para revisar' },
  { id: 'importada', label: 'Lançadas' },
  { id: 'descartada', label: 'Descartadas' },
];

function whenLabel(start, end) {
  if (!start) return '';
  const s = new Date(start);
  const day = s.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const t = d => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return `${day} · ${t(s)}${end ? '–' + t(new Date(end)) : ''}`;
}

// Caixa "Atas do Meet": reuniões encontradas no Google Meet esperando
// revisão. Quem revisa escolhe o projeto, confere participantes e duração e
// lança no Diário (as horas entram para cada participante da empresa).
export default function MeetInboxModal({ projects, onClose, onChanged, onOpenMyAccount }) {
  const showToast = useToast();
  const [tab, setTab] = useState('pendente');
  const [items, setItems] = useState(null);
  const [counts, setCounts] = useState({});
  const [resources, setResources] = useState([]);
  const [connected, setConnected] = useState(null);
  const [syncing, setSyncing] = useState(false);

  useModalShortcuts(onClose, null);

  const load = useCallback(async () => {
    const [{ data }, all] = await Promise.all([
      supabase.from('meet_imports').select('*').eq('status', tab).order('started_at', { ascending: false }).limit(100),
      supabase.from('meet_imports').select('status'),
    ]);
    setItems(data || []);
    const c = {};
    (all.data || []).forEach(r => { c[r.status] = (c[r.status] || 0) + 1; });
    setCounts(c);
  }, [tab]);

  useEffect(() => { setItems(null); load(); }, [load]);
  useEffect(() => {
    supabase.from('resources').select('id, name, work_areas(name)').is('deleted_at', null).order('name')
      .then(({ data }) => setResources(data || []));
    if (isGoogleConfigured) getGoogleConnection().then(c => setConnected(Boolean(c)));
  }, []);

  async function syncNow() {
    setSyncing(true);
    try {
      const r = await syncMeetNow();
      if (r?.error) throw new Error(r.error);
      showToast(r?.added ? `${r.added} reunião(ões) nova(s)` : 'Nenhuma reunião nova no Meet');
      setTab('pendente');
      await load();
      onChanged?.();
    } catch (e) { showToast(e.message, { variant: 'error' }); }
    setSyncing(false);
  }

  function afterAction() { load(); onChanged?.(); }

  const activeProjects = useMemo(() => (projects || []).filter(p => !p.is_archived).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')), [projects]);
  const projectName = id => (projects || []).find(p => p.id === id)?.name || '—';

  return (
    <div className="overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal meet-inbox" role="dialog" aria-labelledby="meet-inbox-title">
        <header className="meet-inbox-head">
          <div>
            <h3 id="meet-inbox-title"><VideoIcon width={20} /> Atas do Meet</h3>
            <p>Reuniões do Google Meet esperando revisão. Escolha o projeto, confira quem participou e lance no Diário: as horas entram para cada pessoa da empresa.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar"><XIcon width={18} /></button>
        </header>

        <div className="meet-inbox-bar">
          <div className="cs-segment" role="tablist">
            {TABS.map(t => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
                {t.label}{counts[t.id] ? ` (${counts[t.id]})` : ''}
              </button>
            ))}
          </div>
          {isGoogleConfigured && connected && (
            <button type="button" className="secondary small" onClick={syncNow} disabled={syncing}><RefreshIcon width={14} /> {syncing ? 'Buscando no Meet…' : 'Buscar reuniões agora'}</button>
          )}
        </div>

        <div className="meet-inbox-body">
          {!isGoogleConfigured && (
            <div className="gconn gconn-off">
              <span className="gconn-logo"><GoogleIcon width={20} /></span>
              <div><strong>Integração com o Google ainda não configurada</strong><p>Quando estiver ligada, as reuniões do Meet com ata do Gemini chegam aqui sozinhas. Passo a passo em <code>docs/google-workspace.md</code>.</p></div>
            </div>
          )}
          {isGoogleConfigured && connected === false && (
            <div className="gconn">
              <span className="gconn-logo"><GoogleIcon width={20} /></span>
              <div className="gconn-body">
                <strong>Conecte sua conta Google para trazer as suas reuniões</strong>
                <p>As atas de reuniões de outras pessoas, em que você participou, também aparecem aqui quando elas estiverem conectadas.</p>
                <button type="button" className="primary small" onClick={() => { onClose(); onOpenMyAccount?.(); }}>Ir para Minha conta</button>
              </div>
            </div>
          )}

          {items === null ? (
            <div className="meet-list">{[0, 1].map(i => <div key={i} className="sk meet-sk" />)}</div>
          ) : items.length === 0 ? (
            <EmptyState icon={<CircleCheckIcon width={22} />} title={tab === 'pendente' ? 'Nenhuma ata para revisar' : tab === 'importada' ? 'Nenhuma ata lançada ainda' : 'Nenhuma ata descartada'}>
              {tab === 'pendente' ? 'Quando uma reunião do Meet terminar, ela aparece aqui em alguns minutos (ou use "Buscar reuniões agora").' : ''}
            </EmptyState>
          ) : (
            <div className="meet-list">
              {items.map(item => tab === 'pendente'
                ? <PendingCard key={item.id} item={item} projects={activeProjects} resources={resources} onDone={afterAction} />
                : <DoneCard key={item.id} item={item} projectName={projectName(item.project_id)} onDone={afterAction} />)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SourceLinks({ item }) {
  const links = [
    item.notes_doc_url && { href: item.notes_doc_url, label: 'Ata do Gemini' },
    item.transcript_doc_url && { href: item.transcript_doc_url, label: 'Transcrição' },
    item.recording_url && { href: item.recording_url, label: 'Gravação' },
  ].filter(Boolean);
  if (!links.length) return null;
  return (
    <div className="meet-links">
      {links.map(l => <a key={l.label} href={l.href} target="_blank" rel="noreferrer"><ExternalLinkIcon width={13} /> {l.label}</a>)}
    </div>
  );
}

function PendingCard({ item, projects, resources, onDone }) {
  const showToast = useToast();
  const participants = item.participants || [];
  const [projectId, setProjectId] = useState(item.suggested_project_id || '');
  const [internal, setInternal] = useState(() => participants.filter(p => p.kind === 'interno' && p.resource_id).map(p => p.resource_id));
  const [externals, setExternals] = useState(() => participants.filter(p => p.kind !== 'interno').map(p => p.name).filter(Boolean));
  const roundedMin = Math.max(5, Math.round((item.duration_minutes || 0) / 5) * 5);
  const [hours, setHours] = useState(String(Math.floor(roundedMin / 60)));
  const [minutes, setMinutes] = useState(String(roundedMin % 60));
  const [description, setDescription] = useState(item.summary || '');
  const [newExternal, setNewExternal] = useState('');
  const [busy, setBusy] = useState(false);

  const resById = useMemo(() => new Map(resources.map(r => [r.id, r])), [resources]);
  const duration = (Number(hours) || 0) + (Number(minutes) || 0) / 60;

  async function confirm() {
    if (!projectId) { showToast('Escolha o projeto da reunião.', { variant: 'error' }); return; }
    if (!(duration > 0)) { showToast('Informe a duração.', { variant: 'error' }); return; }
    if (!internal.length && !externals.length) { showToast('Adicione ao menos um participante.', { variant: 'error' }); return; }
    setBusy(true);
    const { error } = await supabase.rpc('confirm_meet_import', {
      p_import_id: item.id,
      p_project_id: projectId,
      p_resource_ids: internal,
      p_external_names: externals,
      p_duration_hours: Math.round(duration * 100) / 100,
      p_activity_date: null,
      p_description: description,
    });
    setBusy(false);
    if (error) { showToast(error.message, { variant: 'error' }); return; }
    const project = projects.find(p => p.id === projectId)?.name;
    showToast(internal.length
      ? `Lançada no Diário de ${project}: ${formatHours(duration)} para ${internal.length} pessoa(s) da empresa`
      : `Lançada no Diário de ${project}`);
    window.dispatchEvent(new CustomEvent('gp:data-changed'));
    onDone();
  }

  async function discard() {
    setBusy(true);
    const { error } = await supabase.rpc('discard_meet_import', { p_import_id: item.id });
    setBusy(false);
    if (error) { showToast(error.message, { variant: 'error' }); return; }
    showToast('Ata descartada', {
      actionLabel: 'Desfazer',
      onAction: async () => { await supabase.rpc('restore_meet_import', { p_import_id: item.id }); onDone(); },
    });
    onDone();
  }

  const available = resources.filter(r => !internal.includes(r.id));

  return (
    <article className="meet-card">
      <div className="meet-card-head">
        <div>
          <h4>{item.title || 'Reunião no Meet'}</h4>
          <small>{whenLabel(item.started_at, item.ended_at)} · {item.duration_minutes} min no Meet</small>
        </div>
        <SourceLinks item={item} />
      </div>

      <div className="meet-grid">
        <label className="meet-field">
          <span>Projeto {item.suggested_project_id && projectId === item.suggested_project_id && <em className="meet-suggested">sugerido</em>}</span>
          <select value={projectId} onChange={e => setProjectId(e.target.value)}>
            <option value="">Escolha o projeto…</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <div className="meet-field meet-duration">
          <span>Duração (horas lançadas)</span>
          <div>
            <input type="number" min="0" value={hours} onChange={e => setHours(e.target.value)} aria-label="Horas" /> h
            <input type="number" min="0" max="59" step="5" value={minutes} onChange={e => setMinutes(e.target.value)} aria-label="Minutos" /> min
          </div>
        </div>
      </div>

      <div className="meet-field">
        <span><UsersIcon width={13} /> Participantes da empresa <small>(recebem {formatHours(duration)} cada)</small></span>
        <div className="meet-chips">
          {internal.map(id => (
            <span key={id} className="meet-chip internal">
              {resById.get(id)?.name || 'Pessoa'}{resById.get(id)?.work_areas?.name ? <small> · {resById.get(id).work_areas.name}</small> : null}
              <button type="button" onClick={() => setInternal(internal.filter(x => x !== id))} aria-label="Remover"><XIcon width={12} /></button>
            </span>
          ))}
          <select className="meet-add" value="" onChange={e => { if (e.target.value) setInternal([...internal, e.target.value]); }} aria-label="Adicionar pessoa da empresa">
            <option value="">+ Pessoa da empresa</option>
            {available.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
      </div>

      <div className="meet-field">
        <span>Externos e não reconhecidos <small>(não recebem horas; se for alguém da empresa, adicione acima e remova daqui)</small></span>
        <div className="meet-chips">
          {externals.map((n, i) => (
            <span key={n + i} className="meet-chip">
              {n}
              <button type="button" onClick={() => setExternals(externals.filter((_, j) => j !== i))} aria-label="Remover"><XIcon width={12} /></button>
            </span>
          ))}
          <input
            className="meet-add-input"
            placeholder="+ Nome externo"
            value={newExternal}
            onChange={e => setNewExternal(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && newExternal.trim()) { setExternals([...externals, newExternal.trim()]); setNewExternal(''); } }}
          />
        </div>
      </div>

      <label className="meet-field">
        <span>Resumo para o Diário</span>
        <textarea rows={5} value={description} onChange={e => setDescription(e.target.value)} placeholder="Sem ata do Gemini nesta reunião: escreva um resumo." />
      </label>

      <div className="meet-card-actions">
        <button type="button" className="link-btn" onClick={discard} disabled={busy}>Descartar</button>
        <button type="button" className="primary" onClick={confirm} disabled={busy}>{busy ? 'Lançando…' : 'Lançar no Diário'}</button>
      </div>
    </article>
  );
}

function DoneCard({ item, projectName, onDone }) {
  const showToast = useToast();
  async function restore() {
    const { error } = await supabase.rpc('restore_meet_import', { p_import_id: item.id });
    if (error) { showToast(error.message, { variant: 'error' }); return; }
    showToast('Ata de volta em "Para revisar"');
    onDone();
  }
  return (
    <article className="meet-card compact">
      <div className="meet-card-head">
        <div>
          <h4>{item.title || 'Reunião no Meet'}</h4>
          <small>
            {whenLabel(item.started_at, item.ended_at)}
            {item.status === 'importada' ? ` · lançada em ${projectName}` : ' · descartada'}
          </small>
        </div>
        <div className="meet-done-actions">
          <SourceLinks item={item} />
          {item.status === 'descartada' && <button type="button" className="secondary small" onClick={restore}>Voltar para revisão</button>}
        </div>
      </div>
    </article>
  );
}
