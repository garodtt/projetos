import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useToast } from './Toast';
import Spinner from './Spinner';
import { SettingsIcon, PencilIcon, TrashIcon, PlusIcon, FolderIcon, UserCircleIcon, LogOutIcon } from './icons/Icons';
import { showAlert, showConfirm, showPrompt } from '../utils/dialog';

export default function AdminPanelModal({ onClose }) {
  const showToast = useToast();
  const [activeTab, setActiveTab] = useState('usuarios');
  const [profiles, setProfiles] = useState([]);
  const [areas, setAreas] = useState([]);
  const [userAreas, setUserAreas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newAreaName, setNewAreaName] = useState('');
  const [areaPopupForId, setAreaPopupForId] = useState(null);
  const [selectedUserIds, setSelectedUserIds] = useState(() => new Set());
  const [bulkAreaId, setBulkAreaId] = useState('');
  const [bulkRole, setBulkRole] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const [profilesRes, areasRes, userAreasRes] = await Promise.all([
      supabase.from('user_profiles').select('*').order('email', { ascending: true }),
      supabase.from('areas').select('*').order('name', { ascending: true }),
      supabase.from('user_areas').select('*'),
    ]);
    if (profilesRes.error) { showAlert('Erro ao carregar usuários: ' + profilesRes.error.message); setLoading(false); return; }
    if (areasRes.error) { showAlert('Erro ao carregar áreas: ' + areasRes.error.message); setLoading(false); return; }
    setProfiles(profilesRes.data || []);
    setAreas(areasRes.data || []);
    setUserAreas(userAreasRes.data || []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const areaIdsByUser = useMemo(() => {
    const map = {};
    userAreas.forEach(ua => {
      if (!map[ua.user_id]) map[ua.user_id] = new Set();
      map[ua.user_id].add(ua.area_id);
    });
    return map;
  }, [userAreas]);

  function summarizeAreas(profile) {
    const ids = areaIdsByUser[profile.id];
    if (!ids || ids.size === 0) return 'Nenhuma área';
    const names = areas.filter(a => ids.has(a.id)).map(a => a.name);
    if (names.length <= 2) return names.join(', ');
    return names.slice(0, 2).join(', ') + ' +' + (names.length - 2);
  }

  const selectableProfiles = useMemo(() => profiles.filter(p => p.role !== 'admin'), [profiles]);

  function toggleSelectUser(id) {
    setSelectedUserIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedUserIds(prev =>
      (prev.size === selectableProfiles.length ? new Set() : new Set(selectableProfiles.map(p => p.id)))
    );
  }

  async function handleBulkAssignArea() {
    if (!bulkAreaId || !selectedUserIds.size) return;
    const rows = Array.from(selectedUserIds).map(userId => ({ user_id: userId, area_id: bulkAreaId }));
    const { error } = await supabase.from('user_areas').upsert(rows, { onConflict: 'user_id,area_id', ignoreDuplicates: true });
    if (error) { showAlert('Erro ao atribuir área em lote: ' + error.message); return; }
    setUserAreas(prev => {
      const existingKeys = new Set(prev.map(ua => ua.user_id + '|' + ua.area_id));
      const newOnes = rows.filter(r => !existingKeys.has(r.user_id + '|' + r.area_id));
      return [...prev, ...newOnes];
    });
    showToast('Área atribuída a ' + selectedUserIds.size + ' usuário(s)');
    setSelectedUserIds(new Set());
    setBulkAreaId('');
  }

  async function handleBulkChangeRole() {
    if (!bulkRole || !selectedUserIds.size) return;
    const ids = Array.from(selectedUserIds);
    const { error } = await supabase.from('user_profiles').update({ role: bulkRole }).in('id', ids);
    if (error) { showAlert('Erro ao trocar papel em lote: ' + error.message); return; }
    setProfiles(prev => prev.map(p => (ids.includes(p.id) ? { ...p, role: bulkRole } : p)));
    showToast('Papel atualizado pra ' + ids.length + ' usuário(s)');
    setSelectedUserIds(new Set());
    setBulkRole('');
  }

  async function handleBulkDisable() {
    if (!selectedUserIds.size) return;
    const ids = Array.from(selectedUserIds);
    if (!(await showConfirm('Desativar o acesso de ' + ids.length + ' usuário(s)? Eles não conseguem mais acessar nada até serem reativados.', { danger: true, confirmLabel: 'Desativar' }))) return;
    const now = new Date().toISOString();
    const { error } = await supabase.from('user_profiles').update({ disabled_at: now }).in('id', ids);
    if (error) { showAlert('Erro ao desativar: ' + error.message); return; }
    setProfiles(prev => prev.map(p => (ids.includes(p.id) ? { ...p, disabled_at: now } : p)));
    showToast(ids.length + ' usuário(s) desativado(s)');
    setSelectedUserIds(new Set());
  }

  async function handleReactivate(profile) {
    const { error } = await supabase.from('user_profiles').update({ disabled_at: null }).eq('id', profile.id);
    if (error) { showAlert('Erro ao reativar: ' + error.message); return; }
    setProfiles(prev => prev.map(p => (p.id === profile.id ? { ...p, disabled_at: null } : p)));
    showToast(profile.email + ' reativado');
  }

  async function handleRoleChange(profile, newRole) {
    if (profile.role === 'admin' && newRole !== 'admin') {
      const remainingAdmins = profiles.filter(p => p.role === 'admin' && p.id !== profile.id).length;
      if (remainingAdmins === 0) {
        showAlert('Não dá pra rebaixar — precisa sobrar pelo menos 1 admin no sistema.');
        return;
      }
    }
    const { error } = await supabase.from('user_profiles').update({ role: newRole }).eq('id', profile.id);
    if (error) { showAlert('Erro ao mudar papel: ' + error.message); return; }
    setProfiles(prev => prev.map(p => (p.id === profile.id ? { ...p, role: newRole } : p)));
    showToast('Papel de ' + profile.email + ' atualizado');
  }

  async function handleToggleArea(profile, area, checked) {
    if (checked) {
      const { error } = await supabase.from('user_areas').insert({ user_id: profile.id, area_id: area.id });
      if (error) { showAlert('Erro ao atribuir área: ' + error.message); return; }
      setUserAreas(prev => [...prev, { user_id: profile.id, area_id: area.id }]);
    } else {
      const { error } = await supabase.from('user_areas').delete().eq('user_id', profile.id).eq('area_id', area.id);
      if (error) { showAlert('Erro ao remover área: ' + error.message); return; }
      setUserAreas(prev => prev.filter(ua => !(ua.user_id === profile.id && ua.area_id === area.id)));
    }
  }

  async function handleAddArea() {
    const name = newAreaName.trim();
    if (!name) return;
    const { data, error } = await supabase.from('areas').insert({ name }).select().single();
    if (error) { showAlert('Erro ao criar área: ' + error.message); return; }
    setAreas(prev => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
    setNewAreaName('');
  }

  async function handleRenameArea(area) {
    const newName = await showPrompt('Novo nome da área:', area.name, { title: 'Renomear área' });
    if (!newName || !newName.trim() || newName.trim() === area.name) return;
    const { error } = await supabase.from('areas').update({ name: newName.trim() }).eq('id', area.id);
    if (error) { showAlert('Erro ao renomear: ' + error.message); return; }
    setAreas(prev => prev.map(a => (a.id === area.id ? { ...a, name: newName.trim() } : a)).sort((a, b) => a.name.localeCompare(b.name)));
  }

  async function handleDeleteArea(area) {
    const { count } = await supabase.from('projects').select('id', { count: 'exact', head: true }).eq('area_id', area.id);
    if (count > 0) {
      // Projetos não podem ficar sem área (somem pra quem não é admin):
      // vão pra outra área existente — a "Geral", se houver, senão a
      // primeira em ordem alfabética.
      const others = areas.filter(a => a.id !== area.id);
      if (!others.length) { showAlert('Essa é a única área e ainda tem projeto nela. Crie outra área antes de excluir esta.'); return; }
      const target = others.find(a => a.name === 'Geral') || others[0];
      const proceed = await showConfirm(`${count} projeto(s) está(ão) na área "${area.name}". Excluir vai mover esse(s) projeto(s) pra "${target.name}". Continuar?`, { danger: true, confirmLabel: 'Excluir área' });
      if (!proceed) return;
      const { error: moveError } = await supabase.from('projects').update({ area_id: target.id }).eq('area_id', area.id);
      if (moveError) { showAlert('Erro ao mover projetos: ' + moveError.message); return; }
    } else if (!(await showConfirm(`Excluir a área "${area.name}"?`, { danger: true, confirmLabel: 'Excluir' }))) {
      return;
    }

    const { error } = await supabase.from('areas').delete().eq('id', area.id);
    if (error) { showAlert('Erro ao excluir área: ' + error.message); return; }
    load();
  }

  if (loading) {
    return <div className="overlay"><div className="modal"><Spinner /></div></div>;
  }

  return (
    <div className="overlay">
      <div className="modal wide">
        <h3><SettingsIcon className="modal-title-icon" /> Administração</h3>

        <div className="tabs">
          <button className={'tab-btn' + (activeTab === 'usuarios' ? ' active' : '')} onClick={() => setActiveTab('usuarios')}>Usuários</button>
          <button className={'tab-btn' + (activeTab === 'areas' ? ' active' : '')} onClick={() => setActiveTab('areas')}>Áreas</button>
        </div>

        <div className={'panel' + (activeTab === 'areas' ? ' active' : '')}>
          <div className="admin-areas-list">
            {areas.map(area => (
              <span key={area.id} className="admin-area-chip">
                <span className="admin-area-chip-name">{area.name}</span>
                {(
                  <span className="admin-area-chip-actions">
                    <button type="button" className="icon-btn-sm" onClick={() => handleRenameArea(area)} title="Renomear área">
                      <PencilIcon width={13} height={13} />
                    </button>
                    <button type="button" className="icon-btn-sm icon-btn-danger" onClick={() => handleDeleteArea(area)} title="Excluir área">
                      <TrashIcon width={13} height={13} />
                    </button>
                  </span>
                )}
              </span>
            ))}
          </div>
          <div className="admin-add-area-row">
            <input
              type="text"
              placeholder="Nome da área nova (ex: TI, Comercial)"
              value={newAreaName}
              onChange={e => setNewAreaName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddArea(); } }}
            />
            <button type="button" className="secondary small admin-add-area-btn" onClick={handleAddArea}>
              <PlusIcon width={14} height={14} /> Adicionar área
            </button>
          </div>
        </div>

        <div className={'panel' + (activeTab === 'usuarios' ? ' active' : '')}>
          <p className="version-column-hint">Admin vê todas as áreas automaticamente — por isso não tem seletor de área pra esse papel.</p>

          {selectedUserIds.size > 0 && (
            <div className="admin-bulk-assign-row active">
              <span className="admin-bulk-count">{selectedUserIds.size}</span>
              <span className="admin-bulk-assign-label">selecionado(s)</span>

              <div className="admin-bulk-action-group">
                <FolderIcon width={13} height={13} className="admin-bulk-action-icon" />
                <select value={bulkAreaId} onChange={e => setBulkAreaId(e.target.value)}>
                  <option value="">Atribuir área…</option>
                  {areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <button type="button" className="secondary small" onClick={handleBulkAssignArea} disabled={!bulkAreaId}>
                  Atribuir
                </button>
              </div>

              <div className="admin-bulk-action-group">
                <UserCircleIcon width={13} height={13} className="admin-bulk-action-icon" />
                <select value={bulkRole} onChange={e => setBulkRole(e.target.value)}>
                  <option value="">Trocar papel…</option>
                  <option value="usuario">Usuário</option>
                  <option value="coordenador">Coordenador</option>
                  <option value="admin">Admin</option>
                </select>
                <button type="button" className="secondary small" onClick={handleBulkChangeRole} disabled={!bulkRole}>
                  Trocar
                </button>
              </div>

              <div className="admin-bulk-action-group admin-bulk-action-danger">
                <button type="button" className="secondary small icon-btn-danger-bg" onClick={handleBulkDisable}>
                  <LogOutIcon width={13} height={13} /> Desativar acesso
                </button>
              </div>
            </div>
          )}

          <div className="admin-users-table-wrap">
            <table className="admin-users-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      checked={selectableProfiles.length > 0 && selectedUserIds.size === selectableProfiles.length}
                      onChange={toggleSelectAll}
                      title="Selecionar todos"
                    />
                  </th>
                  <th>E-mail</th>
                  <th>Papel</th>
                  <th>Áreas</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {profiles.map(profile => (
                  <tr key={profile.id} className={profile.disabled_at ? 'admin-user-row-disabled' : ''}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selectedUserIds.has(profile.id)}
                        disabled={profile.role === 'admin'}
                        onChange={() => toggleSelectUser(profile.id)}
                      />
                    </td>
                    <td>{profile.email}</td>
                    <td>
                      <select value={profile.role} onChange={e => handleRoleChange(profile, e.target.value)}>
                        <option value="usuario">Usuário</option>
                        <option value="coordenador">Coordenador</option>
                        <option value="admin">Admin</option>
                      </select>
                    </td>
                    <td>
                      {profile.role === 'admin' ? (
                        <span className="admin-area-summary muted" title="Admin já vê todas as áreas automaticamente">Todas (admin)</span>
                      ) : (
                        <button
                          type="button"
                          className="secondary small"
                          onClick={() => setAreaPopupForId(profile.id)}
                        >
                          {summarizeAreas(profile)} ▾
                        </button>
                      )}
                    </td>
                    <td>
                      {profile.disabled_at ? (
                        <button type="button" className="secondary small" onClick={() => handleReactivate(profile)}>
                          Desativado — Reativar
                        </button>
                      ) : (
                        <span className="admin-area-summary muted">Ativo</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="actions">
          <button className="secondary" onClick={onClose}>Fechar</button>
        </div>
      </div>

      {areaPopupForId && (
        <AreaAssignmentPopup
          profile={profiles.find(p => p.id === areaPopupForId)}
          areas={areas}
          assignedIds={areaIdsByUser[areaPopupForId] || new Set()}
          onToggle={(area, checked) => handleToggleArea(profiles.find(p => p.id === areaPopupForId), area, checked)}
          onClose={() => setAreaPopupForId(null)}
        />
      )}
    </div>
  );
}

function AreaAssignmentPopup({ profile, areas, assignedIds, onToggle, onClose }) {
  const [pickAvailable, setPickAvailable] = useState([]);
  const [pickAssigned, setPickAssigned] = useState([]);

  const available = areas.filter(a => !assignedIds.has(a.id));
  const assigned = areas.filter(a => assignedIds.has(a.id));

  function moveToAssigned() {
    pickAvailable.forEach(id => {
      const area = areas.find(a => a.id === id);
      if (area) onToggle(area, true);
    });
    setPickAvailable([]);
  }

  function moveToAvailable() {
    pickAssigned.forEach(id => {
      const area = areas.find(a => a.id === id);
      if (area) onToggle(area, false);
    });
    setPickAssigned([]);
  }

  return (
    <div className="overlay overlay-nested" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <h3>Áreas de {profile.email}</h3>

        <div className="dual-list">
          <div className="dual-list-col">
            <label>Áreas disponíveis</label>
            <select
              multiple
              size={8}
              value={pickAvailable}
              onChange={e => setPickAvailable(Array.from(e.target.selectedOptions, o => o.value))}
            >
              {available.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>

          <div className="dual-list-buttons">
            <button type="button" className="secondary small" onClick={moveToAssigned} disabled={!pickAvailable.length}>
              Adicionar ▶
            </button>
            <button type="button" className="secondary small" onClick={moveToAvailable} disabled={!pickAssigned.length}>
              ◀ Remover
            </button>
          </div>

          <div className="dual-list-col">
            <label>Áreas atribuídas</label>
            <select
              multiple
              size={8}
              value={pickAssigned}
              onChange={e => setPickAssigned(Array.from(e.target.selectedOptions, o => o.value))}
            >
              {assigned.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        </div>

        <div className="actions">
          <button className="secondary" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>
  );
}