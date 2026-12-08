import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useToast } from './Toast';
import { showConfirm } from '../utils/dialog';
import { UserCircleIcon } from './icons/Icons';

// "Você na equipe": liga o login à pessoa cadastrada (recurso). É esse vínculo
// que faz as tarefas, as horas e os avisos aparecerem para quem está logado.
export default function MyResourceLink({ userId, isManager, onChanged }) {
  const showToast = useToast();
  const [state, setState] = useState(null); // { mine, free }
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase.from('resources')
      .select('id, name, user_id, work_areas(name)').is('deleted_at', null).order('name');
    const rows = data || [];
    setState({ mine: rows.find(r => r.user_id === userId) || null, free: rows.filter(r => !r.user_id) });
  }, [userId]);

  useEffect(() => { load(); }, [load]);

  async function link(resourceId, value) {
    setBusy(true);
    const { error } = await supabase.rpc('link_my_resource', { p_resource_id: resourceId, p_link: value });
    setBusy(false);
    if (error) { showToast(error.message, { variant: 'error' }); return; }
    showToast(value ? 'Pronto: seu login está ligado à sua pessoa na equipe' : 'Vínculo removido');
    setChoice('');
    await load();
    window.dispatchEvent(new CustomEvent('gp:data-changed'));
    onChanged?.();
  }

  if (!state) return <p className="version-column-hint">Carregando…</p>;

  if (state.mine) {
    return (
      <div className="my-link-card linked">
        <span className="my-link-icon"><UserCircleIcon width={20} /></span>
        <span className="my-link-text">
          <strong>{state.mine.name}</strong>
          <small>{state.mine.work_areas?.name || 'Sem área'} · suas tarefas e horas aparecem no Início</small>
        </span>
        <button
          type="button"
          className="secondary small"
          disabled={busy}
          onClick={async () => {
            if (await showConfirm(`Desligar seu login de "${state.mine.name}"? As horas já lançadas continuam com essa pessoa.`, { confirmLabel: 'Desvincular' })) link(state.mine.id, false);
          }}
        >Desvincular</button>
      </div>
    );
  }

  return (
    <div className="my-link-card">
      <p className="my-link-warn">Seu login ainda não está ligado a ninguém da equipe, por isso o Início não mostra as suas tarefas e horas.</p>
      {state.free.length ? (
        <div className="my-link-row">
          <select value={choice} onChange={e => setChoice(e.target.value)} aria-label="Quem é você na equipe">
            <option value="">Quem é você na equipe?</option>
            {state.free.map(r => <option key={r.id} value={r.id}>{r.name}{r.work_areas?.name ? ' — ' + r.work_areas.name : ''}</option>)}
          </select>
          <button type="button" className="primary" disabled={!choice || busy} onClick={() => link(choice, true)}>Vincular</button>
        </div>
      ) : (
        <p className="version-column-hint">Todas as pessoas cadastradas já têm login. {isManager ? 'Cadastre você em Mais opções › Recursos e volte aqui.' : 'Peça a um gestor para cadastrar você.'}</p>
      )}
    </div>
  );
}
