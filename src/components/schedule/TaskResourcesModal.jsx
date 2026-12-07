import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useToast } from '../Toast';
import ResourcePicker from '../ResourcePicker';
import { formatHours } from '../../utils/resources';
import { showAlert } from '../../utils/dialog';

export default function TaskResourcesModal({ task, onClose, onSaved }) {
  const showToast = useToast();
  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase.from('schedule_task_resources').select('*, resources(name, work_areas(name))').eq('task_id', task.id).then(({ data, error }) => {
      if (error) { showAlert('Erro ao carregar recursos: ' + error.message); setLoading(false); return; }
      setAssignments(data.map(r => ({
        resource_id: r.resource_id,
        resource_name: r.resources?.name || '(recurso)',
        area_name: r.resources?.work_areas?.name || null,
        hours: r.hours,
      })));
      setLoading(false);
    });
  }, [task.id]);

  async function handleSave() {
    if (!assignments.length) { showAlert('Mantenha ao menos um recurso.'); return; }
    setSaving(true);

    // Troca a lista inteira numa chamada atômica (set_task_resources).
    const { error } = await supabase.rpc('set_task_resources', {
      p_task_id: task.id,
      p_resources: assignments.map(a => ({ resource_id: a.resource_id, hours: a.hours ?? null })),
    });
    setSaving(false);
    if (error) { showAlert('Erro ao salvar recursos: ' + error.message); return; }
    showToast('Recursos atualizados');
    onSaved();
  }

  return (
    <div className="overlay">
      <div className="modal">
        <h3>Recursos — {task.name}</h3>
        <p className="version-column-hint">
          Horas da tarefa: <strong>{formatHours(task.estimated_hours)}</strong>. Deixe o campo de horas de uma pessoa vazio
          pra ela receber esse valor; preencha pra registrar outro valor só pra ela.
          {task.completed_at && ' Esta tarefa já está concluída — alterar aqui atualiza as horas lançadas.'}
        </p>
        {loading ? <p>Carregando...</p> : (
          <ResourcePicker
            projectId={task.project_id}
            assignments={assignments}
            onChange={setAssignments}
            minRequired={1}
            showHours
            defaultHours={task.estimated_hours || null}
          />
        )}
        <div className="actions">
          <button className="secondary" onClick={onClose}>Cancelar</button>
          <button className="primary" disabled={saving || loading} onClick={handleSave}>{saving ? 'Salvando...' : 'Salvar'}</button>
        </div>
      </div>
    </div>
  );
}