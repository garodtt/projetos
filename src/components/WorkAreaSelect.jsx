import { useState, useEffect } from 'react';
import { fetchWorkAreas, createWorkArea } from '../utils/resources';
import { useCurrentUser } from '../lib/currentUser';

// Seletor de área de atuação com atalho pra cadastrar uma área nova sem
// sair do formulário. `areas` pode vir de fora (pra várias instâncias
// compartilharem a mesma lista); se não vier, carrega sozinho.
export default function WorkAreaSelect({ value, onChange, areas: areasProp, onAreasChange, required = true, compact = false }) {
  const { isManager } = useCurrentUser();
  const [ownAreas, setOwnAreas] = useState([]);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');
  const areas = areasProp || ownAreas;

  useEffect(() => {
    if (!areasProp) fetchWorkAreas().then(setOwnAreas);
  }, [areasProp]);

  async function handleCreate() {
    const created = await createWorkArea(draft);
    if (!created) return;
    const next = [...areas, created].sort((a, b) => a.name.localeCompare(b.name));
    if (onAreasChange) onAreasChange(next); else setOwnAreas(next);
    onChange(created.id);
    setDraft('');
    setCreating(false);
  }

  if (creating) {
    return (
      <div className={'work-area-select' + (compact ? ' compact' : '')}>
        <input
          autoFocus
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); handleCreate(); }
            if (e.key === 'Escape') { e.stopPropagation(); setCreating(false); }
          }}
          placeholder="Nome da nova área (ex: Dev)"
        />
        <button type="button" className="primary small" onClick={handleCreate}>Criar</button>
        <button type="button" className="secondary small" onClick={() => setCreating(false)}>✕</button>
      </div>
    );
  }

  return (
    <div className={'work-area-select' + (compact ? ' compact' : '')}>
      <select value={value || ''} onChange={e => onChange(e.target.value || null)} required={required}>
        <option value="">{required ? 'Selecione a área...' : 'Todas as áreas'}</option>
        {areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      {isManager && (
        <button type="button" className="secondary small" onClick={() => setCreating(true)} title="Cadastrar nova área">+ Área</button>
      )}
    </div>
  );
}
