import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useToast } from './Toast';
import Spinner from './Spinner';
import { useModalShortcuts } from '../hooks/useModalShortcuts';
import { formatDate } from '../utils/format';
import { COMPLEXITY_LABEL } from '../constants';

const COMPLEXITY_ORDER = { grande: 3, media: 2, minima: 1 };

export default function MyAccountModal({ session, currentUserRole, onClose }) {
  const showToast = useToast();
  const [loadingAreas, setLoadingAreas] = useState(true);
  const [myAreas, setMyAreas] = useState([]);
  const [myTasks, setMyTasks] = useState(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useModalShortcuts(onClose, newPassword && confirmPassword ? handleChangePassword : null);

  useEffect(() => {
    if (currentUserRole === 'admin') { setLoadingAreas(false); return; }
    supabase.from('user_areas').select('areas(name)').eq('user_id', session.user.id).then(({ data, error: err }) => {
      if (err) { console.error(err); setLoadingAreas(false); return; }
      setMyAreas((data || []).map(row => row.areas?.name).filter(Boolean).sort());
      setLoadingAreas(false);
    });
  }, [currentUserRole, session.user.id]);

  useEffect(() => {
    supabase.from('versions')
      .select('id, title, due_date, complexity, priority, project_id, projects(name), kanban_columns(is_version_column)')
      .eq('assignee_id', session.user.id)
      .then(({ data, error: err }) => {
        if (err) { console.error(err); setMyTasks([]); return; }
        const active = (data || []).filter(t => !t.kanban_columns?.is_version_column);
        active.sort((a, b) => {
          const aDate = a.due_date || '9999-99-99';
          const bDate = b.due_date || '9999-99-99';
          if (aDate !== bDate) return aDate < bDate ? -1 : 1;
          return (COMPLEXITY_ORDER[b.complexity] || 0) - (COMPLEXITY_ORDER[a.complexity] || 0);
        });
        setMyTasks(active);
      });
  }, [session.user.id]);

  async function handleChangePassword(e) {
    e.preventDefault();
    setError('');
    if (newPassword.length < 6) { setError('A senha precisa ter pelo menos 6 caracteres.'); return; }
    if (newPassword !== confirmPassword) { setError('As senhas não são iguais.'); return; }
    setSaving(true);
    const { error: updError } = await supabase.auth.updateUser({ password: newPassword });
    setSaving(false);
    if (updError) { setError(updError.message); return; }
    setNewPassword('');
    setConfirmPassword('');
    showToast('Senha atualizada');
  }

  return (
    <div className="overlay">
      <div className="modal wide">
        <h3>👤 Minha conta</h3>

        <label>E-mail</label>
        <input value={session.user.email} disabled />

        <label>Papel</label>
        <input value={currentUserRole === 'admin' ? 'Admin' : currentUserRole === 'coordenador' ? 'Coordenador' : 'Usuário'} disabled />

        <label>Áreas que você enxerga</label>
        {currentUserRole === 'admin' ? (
          <p className="version-column-hint">Todas — papel Admin enxerga todas as áreas automaticamente.</p>
        ) : loadingAreas ? (
          <Spinner />
        ) : myAreas.length ? (
          <p className="version-column-hint">{myAreas.join(', ')}</p>
        ) : (
          <p className="version-column-hint">Nenhuma área atribuída ainda — peça pra um administrador te atribuir uma.</p>
        )}

        <hr className="my-account-divider" />

        <h4 className="admin-section-title">Minhas tarefas</h4>
        <p className="version-column-hint">Ordenadas por prazo (mais urgente primeiro); dentro do mesmo prazo, as mais difíceis aparecem antes. Tarefas já concluídas não aparecem aqui.</p>
        {myTasks === null ? (
          <Spinner />
        ) : myTasks.length === 0 ? (
          <p className="empty-state">Nenhuma tarefa atribuída a você no momento.</p>
        ) : (
          <div className="my-tasks-list">
            {myTasks.map(t => {
              const isOverdue = Boolean(t.due_date) && t.due_date < new Date().toISOString().slice(0, 10);
              return (
                <div key={t.id} className="my-tasks-row">
                  <span className={isOverdue ? 'due-date-line overdue my-tasks-date' : 'due-date-line my-tasks-date'}>
                    {t.due_date ? formatDate(t.due_date) : 'Sem prazo'}
                  </span>
                  {t.complexity && <span className={'complexity-tag ' + t.complexity}>{COMPLEXITY_LABEL[t.complexity]}</span>}
                  {t.priority === 'urgente' && <span className="priority-tag">Urgente</span>}
                  <span className="my-tasks-title">{t.title}</span>
                  <span className="my-tasks-project">{t.projects?.name}</span>
                </div>
              );
            })}
          </div>
        )}

        <hr className="my-account-divider" />

        <form onSubmit={handleChangePassword}>
          <label>Nova senha</label>
          <input
            type="password"
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
            autoComplete="new-password"
          />
          <label>Confirmar nova senha</label>
          <input
            type="password"
            value={confirmPassword}
            onChange={e => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
          />
          {error && <p className="login-error">{error}</p>}
          <div className="actions">
            <button type="button" className="secondary" onClick={onClose}>Fechar</button>
            <button type="submit" className="primary" disabled={saving || !newPassword || !confirmPassword}>
              {saving ? 'Salvando…' : 'Trocar senha'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}