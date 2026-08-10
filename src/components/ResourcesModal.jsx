import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useToast } from './Toast';
import Spinner from './Spinner';
import { formatDate } from '../utils/format';
import { rangesOverlap } from '../utils/resources';
import { AlertTriangleIcon } from './icons/Icons';

export default function ResourcesModal({ onClose }) {
  const showToast = useToast();
  const [resources, setResources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('');
  const [expandedId, setExpandedId] = useState(null);
  const [assignmentsByResource, setAssignmentsByResource] = useState({});

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('resources').select('*').is('deleted_at', null).order('name', { ascending: true });
    if (error) { alert('Erro ao carregar recursos: ' + error.message); setLoading(false); return; }
    setResources(data);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function loadAssignments(resourceId) {
    const { data, error } = await supabase
      .from('schedule_task_resources')
      .select('schedule_tasks(id, name, start_date, end_date, deleted_at, projects(name))')
      .eq('resource_id', resourceId);
    if (error) { alert('Erro ao carregar alocações: ' + error.message); return; }

    const tasks = (data || [])
      .map(row => row.schedule_tasks)
      .filter(t => t && !t.deleted_at);

    // marca quais dessas tarefas se cruzam com pelo menos outra (mesmo recurso)
    const withConflictFlag = tasks.map(t => ({
      ...t,
      hasConflict: tasks.some(other => other.id !== t.id && rangesOverlap(t.start_date, t.end_date, other.start_date, other.end_date)),
    }));

    setAssignmentsByResource(prev => ({ ...prev, [resourceId]: withConflictFlag }));
  }

  function toggleExpand(resource) {
    setExpandedId(prev => (prev === resource.id ? null : resource.id));
    if (!assignmentsByResource[resource.id]) loadAssignments(resource.id);
  }

  async function addResource() {
    const name = newName.trim();
    if (!name) return;
    const { error } = await supabase.from('resources').insert({
      name, role: newRole.trim() || null,
    });
    if (error) { alert('Erro ao criar recurso: ' + error.message); return; }
    setNewName(''); setNewRole('');
    showToast('Recurso criado');
    load();
  }

  async function deleteResource(resource) {
    if (!confirm('Excluir o recurso "' + resource.name + '"? Isso remove as alocações dele nas tarefas.')) return;
    const { error } = await supabase.from('resources').update({ deleted_at: new Date().toISOString() }).eq('id', resource.id);
    if (error) { alert('Erro ao excluir recurso: ' + error.message); return; }
    showToast('Recurso excluído');
    load();
  }

  return (
    <div className="overlay">
      <div className="modal wide">
        <h3>Recursos</h3>

        <div className="row">
          <div>
            <label>Nome</label>
            <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Nome do recurso" />
          </div>
          <div>
            <label>Função (opcional)</label>
            <input value={newRole} onChange={e => setNewRole(e.target.value)} placeholder="Ex: Desenvolvedor" />
          </div>
        </div>
        <button className="secondary small" onClick={addResource}>+ Adicionar recurso</button>

        <h4 className="version-history-title">Recursos cadastrados</h4>
        {loading ? <Spinner /> : resources.length === 0 ? (
          <p className="empty-state">Nenhum recurso cadastrado ainda.</p>
        ) : (
          <div className="version-history-list">
            {resources.map(r => {
              const assignments = assignmentsByResource[r.id] || [];
              const conflictCount = assignments.filter(a => a.hasConflict).length;
              return (
                <div key={r.id} className="version-history-item">
                  <div className="version-history-row" onClick={() => toggleExpand(r)}>
                    <span>{expandedId === r.id ? '▾' : '▸'}</span>
                    <strong>{r.name}</strong>
                    {r.role && <small>{r.role}</small>}
                    {conflictCount > 0 && (
                      <small className="resource-conflict-badge" title={conflictCount + ' tarefa(s) com data cruzada'}>
                        <AlertTriangleIcon width={12} height={12} /> {conflictCount}
                      </small>
                    )}
                    <button className="icon-btn delete-col push-left" onClick={e => { e.stopPropagation(); deleteResource(r); }}>✕</button>
                  </div>
                  {expandedId === r.id && (
                    <ul className="version-history-items-list">
                      {assignments.length === 0 ? (
                        <li>Sem alocações no momento.</li>
                      ) : (
                        assignments.map((t, idx) => (
                          <li key={idx} className={t.hasConflict ? 'resource-assignment-conflict' : ''}>
                            {t.hasConflict && <AlertTriangleIcon width={12} height={12} />}
                            {' '}{t.name} — {t.projects?.name} · {formatDate(t.start_date)} a {formatDate(t.end_date)}
                          </li>
                        ))
                      )}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="actions">
          <button className="secondary" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>
  );
}