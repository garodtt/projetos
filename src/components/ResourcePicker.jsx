import { useState, useEffect } from 'react';
import { fetchActiveResources, createResource } from '../utils/resources';

export default function ResourcePicker({ assignments, onChange, minRequired = 1 }) {
  const [allResources, setAllResources] = useState([]);
  const [selectValue, setSelectValue] = useState('');
  const [creatingNew, setCreatingNew] = useState(false);
  const [newName, setNewName] = useState('');

  useEffect(() => {
    fetchActiveResources().then(setAllResources);
  }, []);

  const usedIds = new Set(assignments.map(a => a.resource_id));
  const available = allResources.filter(r => !usedIds.has(r.id));

  function addAssignment(resource) {
    onChange([...assignments, { resource_id: resource.id, resource_name: resource.name }]);
  }

  function handleSelectChange(e) {
    const id = e.target.value;
    if (!id) return;
    const resource = allResources.find(r => r.id === id);
    if (resource) addAssignment(resource);
    setSelectValue('');
  }

  async function handleCreateNew() {
    const name = newName.trim();
    if (!name) return;
    const created = await createResource(name, '');
    if (!created) return;
    setAllResources(prev => [...prev, created]);
    addAssignment(created);
    setNewName('');
    setCreatingNew(false);
  }

  function removeResource(resourceId) {
    if (assignments.length <= minRequired) return;
    onChange(assignments.filter(a => a.resource_id !== resourceId));
  }

  return (
    <div className="resource-picker">
      {assignments.length > 0 && (
        <div className="resource-chip-list">
          {assignments.map(a => (
            <span key={a.resource_id} className="resource-chip">
              {a.resource_name}
              <button type="button" onClick={() => removeResource(a.resource_id)} disabled={assignments.length <= minRequired} aria-label={'Remover ' + a.resource_name}>✕</button>
            </span>
          ))}
        </div>
      )}

      <div className="resource-picker-list-row">
        <select value={selectValue} onChange={handleSelectChange}>
          <option value="">Selecione um recurso...</option>
          {available.map(r => (
            <option key={r.id} value={r.id}>{r.name}</option>
          ))}
        </select>
        <button type="button" className="secondary small" onClick={() => setCreatingNew(v => !v)}>
          {creatingNew ? 'Cancelar' : '+ Novo recurso'}
        </button>
      </div>

      {creatingNew && (
        <div className="resource-picker-new-form">
          <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Nome do recurso" />
          <button type="button" className="primary small" onClick={handleCreateNew}>Adicionar</button>
        </div>
      )}
    </div>
  );
}