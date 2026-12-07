import { useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useToast } from '../Toast';
import { useModalShortcuts } from '../../hooks/useModalShortcuts';
import { XIcon, CheckSquareIcon } from '../icons/Icons';
import { showAlert } from '../../utils/dialog';

function computeProgress(checklist) {
  if (!checklist || !checklist.length) return 0;
  const done = checklist.filter(i => i.done).length;
  return Math.round((done / checklist.length) * 100);
}

export default function TaskChecklistModal({ task, onClose, onSaved }) {
  const showToast = useToast();
  const [checklist, setChecklist] = useState(task.checklist || []);
  const [newItem, setNewItem] = useState('');
  const [saving, setSaving] = useState(false);

  function addItem() {
    const text = newItem.trim();
    if (!text) return;
    setChecklist(prev => [...prev, { id: Date.now().toString(36) + Math.random().toString(36).slice(2), text, done: false }]);
    setNewItem('');
  }
  function toggleItem(id) {
    setChecklist(prev => prev.map(i => (i.id === id ? { ...i, done: !i.done } : i)));
  }
  function removeItem(id) {
    setChecklist(prev => prev.filter(i => i.id !== id));
  }

  async function handleSave() {
    setSaving(true);
    const progress_percent = computeProgress(checklist);
    const { error } = await supabase.from('schedule_tasks').update({ checklist, progress_percent }).eq('id', task.id);
    setSaving(false);
    if (error) { showAlert('Erro ao salvar checklist: ' + error.message); return; }
    showToast('Checklist atualizado');
    onSaved();
  }

  useModalShortcuts(onClose, handleSave);

  const progress = computeProgress(checklist);
  const doneCount = checklist.filter(i => i.done).length;

  return (
    <div className="overlay">
      <div className="modal">
        <h3><CheckSquareIcon className="modal-title-icon" /> Checklist — {task.name}</h3>
        <p className="version-column-hint">
          O progresso da tarefa é calculado automaticamente a partir daqui: <strong>{progress}%</strong>
          {checklist.length > 0 && <> ({doneCount}/{checklist.length} {checklist.length === 1 ? 'item concluído' : 'itens concluídos'})</>}
        </p>

        {checklist.length > 0 && (
          <div className="version-checklist">
            {checklist.map(item => (
              <div key={item.id} className="version-checklist-item">
                <input type="checkbox" checked={item.done} onChange={() => toggleItem(item.id)} />
                <span className={item.done ? 'version-checklist-text done' : 'version-checklist-text'}>{item.text}</span>
                <button type="button" className="version-checklist-remove" onClick={() => removeItem(item.id)} title="Remover item">
                  <XIcon width={12} height={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="version-checklist-add-row">
          <input
            type="text"
            placeholder="Novo item da checklist"
            value={newItem}
            onChange={e => setNewItem(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addItem(); } }}
            autoFocus
          />
          <button type="button" className="secondary small" onClick={addItem}>+ Item</button>
        </div>

        <div className="actions">
          <button className="secondary" onClick={onClose}>Cancelar</button>
          <button className="primary" onClick={handleSave} disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </div>
    </div>
  );
}