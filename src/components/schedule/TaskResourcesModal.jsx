import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useToast } from '../Toast';
import ResourcePicker from '../ResourcePicker';

export default function TaskResourcesModal({ task, onClose, onSaved }) {
  const showToast = useToast();
  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase.from('schedule_task_resources').select('*, resources(name)').eq('task_id', task.id).then(({ data, error }) => {
      if (error) { alert('Erro ao carregar recursos: ' + error.message); setLoading(false); return; }
      setAssignments(data.map(r => ({ resource_id: r.resource_id, resource_name: r.resources?.name || '(recurso)' })));
      setLoading(false);
    });
  }, [task.id]);

  async function handleSave() {
    if (!assignments.length) { alert('Mantenha ao menos um recurso.'); return; }
    setSaving(true);

    await supabase.from('schedule_task_resources').delete().eq('task_id', task.id);
    const rows = assignments.map(a => ({ task_id: task.id, resource_id: a.resource_id }));
    const { error } = await supabase.from('schedule_task_resources').insert(rows);
    setSaving(false);
    if (error) { alert('Erro ao salvar recursos: ' + error.message); return; }
    showToast('Recursos atualizados');
    onSaved();
  }

  return (
    <div className="overlay">
      <div className="modal">
        <h3>Recursos — {task.name}</h3>
        {loading ? <p>Carregando...</p> : (
          <ResourcePicker
            assignments={assignments}
            onChange={setAssignments}
            minRequired={1}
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