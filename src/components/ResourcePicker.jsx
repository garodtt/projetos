import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useCurrentUser } from '../lib/currentUser';
import { fetchActiveResources, createResource } from '../utils/resources';
import WorkAreaSelect from './WorkAreaSelect';

// Cada alocação: { resource_id, resource_name, area_name, hours }.
// hours vazio/null = o recurso recebe as horas da própria tarefa
// (defaultHours) quando ela for concluída.
export function assignmentFromResource(resource) {
  return {
    resource_id: resource.id,
    resource_name: resource.name,
    area_name: resource.work_areas?.name || null,
    hours: null,
  };
}

// projectId (opcional): se o projeto tiver equipe fixa, o seletor mostra
// só a equipe — com a opção de ver todo mundo.
export default function ResourcePicker({ assignments, onChange, minRequired = 1, showHours = false, defaultHours = null, projectId = null }) {
  const { isManager } = useCurrentUser();
  const [teamIds, setTeamIds] = useState(null);
  const [showEveryone, setShowEveryone] = useState(false);
  const [allResources, setAllResources] = useState([]);
  const [selectValue, setSelectValue] = useState('');
  const [creatingNew, setCreatingNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newAreaId, setNewAreaId] = useState(null);

  useEffect(() => {
    fetchActiveResources().then(setAllResources);
  }, []);

  useEffect(() => {
    if (!projectId) { setTeamIds(null); return; }
    supabase.from('project_members').select('resource_id').eq('project_id', projectId).then(({ data }) => {
      const ids = (data || []).map(m => m.resource_id);
      setTeamIds(ids.length ? new Set(ids) : null);
    });
  }, [projectId]);

  const usedIds = new Set(assignments.map(a => a.resource_id));
  const hasTeam = Boolean(teamIds);
  const available = allResources.filter(r => !usedIds.has(r.id) && (!hasTeam || showEveryone || teamIds.has(r.id)));

  // Agrupa o dropdown por área — mais fácil achar "o pessoal de Dev".
  const availableByArea = {};
  available.forEach(r => {
    const key = r.work_areas?.name || 'Sem área';
    if (!availableByArea[key]) availableByArea[key] = [];
    availableByArea[key].push(r);
  });
  const areaGroups = Object.keys(availableByArea).sort((a, b) => a.localeCompare(b));

  function addAssignment(resource) {
    onChange([...assignments, assignmentFromResource(resource)]);
  }

  function handleSelectChange(e) {
    const id = e.target.value;
    if (!id) return;
    const resource = allResources.find(r => r.id === id);
    if (resource) addAssignment(resource);
    setSelectValue('');
  }

  async function handleCreateNew() {
    const created = await createResource({ name: newName, areaId: newAreaId });
    if (!created) return;
    setAllResources(prev => [...prev, created]);
    addAssignment(created);
    setNewName('');
    setNewAreaId(null);
    setCreatingNew(false);
  }

  function removeResource(resourceId) {
    if (assignments.length <= minRequired) return;
    onChange(assignments.filter(a => a.resource_id !== resourceId));
  }

  function changeHours(resourceId, value) {
    const hours = value === '' ? null : Number(value);
    onChange(assignments.map(a => (a.resource_id === resourceId ? { ...a, hours } : a)));
  }

  return (
    <div className="resource-picker">
      {assignments.length > 0 && (
        <div className="resource-chip-list">
          {assignments.map(a => (
            <span key={a.resource_id} className="resource-chip">
              {a.resource_name}
              {a.area_name && <small className="resource-chip-area">{a.area_name}</small>}
              {showHours && (
                <>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={a.hours ?? ''}
                    placeholder={defaultHours ? String(defaultHours) : '0'}
                    title="Horas deste recurso na tarefa (vazio = horas da tarefa)"
                    onChange={e => changeHours(a.resource_id, e.target.value)}
                  />
                  <small>h</small>
                </>
              )}
              <button type="button" onClick={() => removeResource(a.resource_id)} disabled={assignments.length <= minRequired} aria-label={'Remover ' + a.resource_name}>✕</button>
            </span>
          ))}
        </div>
      )}

      <div className="resource-picker-list-row">
        <select value={selectValue} onChange={handleSelectChange}>
          <option value="">{hasTeam && !showEveryone ? 'Selecione alguém da equipe...' : 'Selecione um recurso...'}</option>
          {areaGroups.map(area => (
            <optgroup key={area} label={area}>
              {availableByArea[area].map(r => (
                <option key={r.id} value={r.id}>{r.name}{r.role ? ' — ' + r.role : ''}</option>
              ))}
            </optgroup>
          ))}
        </select>
        {hasTeam && (
          <button type="button" className="secondary small" onClick={() => setShowEveryone(v => !v)} title="O projeto tem equipe fixa (Resumo do projeto)">
            {showEveryone ? 'Só a equipe' : 'Ver todos'}
          </button>
        )}
        {isManager && (
          <button type="button" className="secondary small" onClick={() => setCreatingNew(v => !v)}>
            {creatingNew ? 'Cancelar' : '+ Novo recurso'}
          </button>
        )}
      </div>

      {creatingNew && (
        <div className="resource-picker-new-form">
          <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Nome da pessoa" />
          <WorkAreaSelect value={newAreaId} onChange={setNewAreaId} compact />
          <button type="button" className="primary small" onClick={handleCreateNew}>Adicionar</button>
        </div>
      )}
    </div>
  );
}
