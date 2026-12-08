import { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useCurrentUser } from '../lib/currentUser';
import { todayLocal, formatDate } from '../utils/format';
import { formatHours } from '../utils/resources';
import { useModalShortcuts } from '../hooks/useModalShortcuts';
import { CopyIcon } from './icons/Icons';

// Duplicar um projeto para usar como modelo: o banco copia tarefas,
// dependências, recursos e equipe (RPC duplicate_project) e desloca as datas
// do cronograma para o novo início.
export default function DuplicateProjectModal({ project, onClose, onDuplicated }) {
  const { isManager } = useCurrentUser();
  const [name, setName] = useState('Cópia de ' + project.name);
  const [start, setStart] = useState(todayLocal());
  const [copyTeam, setCopyTeam] = useState(true);
  const [info, setInfo] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);

  useEffect(() => {
    supabase.from('schedule_tasks').select('start_date, end_date, estimated_hours')
      .eq('project_id', project.id).is('deleted_at', null)
      .then(({ data }) => {
        const rows = data || [];
        if (!rows.length) { setInfo({ count: 0 }); return; }
        const first = rows.reduce((m, r) => (r.start_date < m ? r.start_date : m), rows[0].start_date);
        const last = rows.reduce((m, r) => (r.end_date > m ? r.end_date : m), rows[0].end_date);
        const hours = rows.reduce((s, r) => s + (Number(r.estimated_hours) || 0), 0);
        setInfo({ count: rows.length, first, last, hours });
      });
  }, [project.id]);

  async function submit() {
    if (!name.trim()) { setError('Informe o nome do novo projeto.'); return; }
    setSaving(true); setError('');
    const { data, error: err } = await supabase.rpc('duplicate_project', {
      p_source: project.id, p_name: name.trim(), p_start: start || null, p_copy_team: copyTeam,
    });
    setSaving(false);
    if (err) { setError(err.message); return; }
    onDuplicated?.(data, name.trim());
  }

  useModalShortcuts(onClose, submit);

  let newEnd = null;
  if (info?.count && start) {
    const shift = (new Date(start + 'T00:00:00') - new Date(info.first + 'T00:00:00')) / 86400000;
    const d = new Date(info.last + 'T00:00:00'); d.setDate(d.getDate() + shift);
    newEnd = d.toISOString().slice(0, 10);
  }

  return (
    <div className="overlay">
      <div className="modal duplicate-modal" role="dialog" aria-labelledby="dup-title">
        <h3 id="dup-title"><CopyIcon width={18} /> Duplicar projeto</h3>
        <p className="modal-intro">Cria um projeto novo a partir de <strong>{project.name}</strong>, pronto para começar: o cronograma vem com as mesmas tarefas, horas e pessoas, mas nada concluído e sem horas lançadas.</p>

        <label htmlFor="dup-name">Nome do novo projeto</label>
        <input id="dup-name" ref={inputRef} value={name} onChange={e => setName(e.target.value)} />

        <label htmlFor="dup-start">O cronograma começa em</label>
        <input id="dup-start" type="date" value={start} onChange={e => setStart(e.target.value)} />

        {isManager && (
          <label className="checkbox-row">
            <input type="checkbox" checked={copyTeam} onChange={e => setCopyTeam(e.target.checked)} />
            Copiar também a equipe do projeto
          </label>
        )}

        <div className="duplicate-summary">
          {info === null ? 'Lendo o cronograma…'
            : info.count === 0 ? 'Este projeto não tem tarefas no cronograma; só os dados do projeto serão copiados.'
            : <>Vêm junto <strong>{info.count} tarefa{info.count > 1 ? 's' : ''}</strong> ({formatHours(info.hours)} previstas), com dependências e recursos.
                {newEnd && <> As datas passam para <strong>{formatDate(start)} a {formatDate(newEnd)}</strong>.</>}</>}
          <span className="duplicate-summary-off">Não vêm: reuniões, anexos, histórico e horas lançadas.</span>
        </div>

        {error && <p className="form-error" role="alert">{error}</p>}

        <div className="actions">
          <button className="secondary" onClick={onClose}>Cancelar</button>
          <button className="primary" onClick={submit} disabled={saving}>{saving ? 'Duplicando…' : 'Duplicar projeto'}</button>
        </div>
      </div>
    </div>
  );
}
