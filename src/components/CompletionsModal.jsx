import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import Spinner from './Spinner';
import { showAlert } from '../utils/dialog';

const KIND_LABELS = { checklist_item: 'Item de checklist', card: 'Card inteiro' };

function formatDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('pt-BR');
}

export default function CompletionsModal({ onClose }) {
  const [completions, setCompletions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [userFilter, setUserFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('completions')
      .select('*, projects(name)')
      .order('created_at', { ascending: false })
      .limit(300);
    if (error) { showAlert('Erro ao carregar conclusões: ' + error.message); setLoading(false); return; }
    setCompletions(data || []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const countByUser = {};
  completions.forEach(c => {
    const key = c.user_email || '(usuário removido)';
    countByUser[key] = (countByUser[key] || 0) + 1;
  });
  const users = Object.keys(countByUser).sort();
  const filtered = userFilter ? completions.filter(c => (c.user_email || '(usuário removido)') === userFilter) : completions;

  return (
    <div className="overlay">
      <div className="modal wide">
        <h3>Conclusões por usuário</h3>
        <p className="version-column-hint">
          Toda vez que alguém marca um item do checklist ou move um card pra coluna de versão, fica registrado aqui — não importa se foi pelo Cronograma ou pelo Kanban, os dois contam.
        </p>

        <label>Filtrar por pessoa</label>
        <select value={userFilter} onChange={e => setUserFilter(e.target.value)}>
          <option value="">Todos ({completions.length})</option>
          {users.map(u => (
            <option key={u} value={u}>{u} ({countByUser[u]})</option>
          ))}
        </select>

        {loading ? <Spinner /> : filtered.length === 0 ? (
          <p className="empty-state">Nenhuma conclusão registrada ainda.</p>
        ) : (
          <div className="audit-log-list">
            {filtered.map(c => (
              <div key={c.id} className="audit-log-row">
                <div className="audit-log-row-main">
                  <span className="audit-log-when">{formatDateTime(c.created_at)}</span>
                  <span className="audit-log-who">{c.user_email || '(usuário removido)'}</span>
                  <span className="audit-log-what">
                    {KIND_LABELS[c.kind] || c.kind}: <strong>{c.item_text}</strong>
                    {c.projects?.name && <> — {c.projects.name}</>}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="actions">
          <button className="secondary" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>
  );
}