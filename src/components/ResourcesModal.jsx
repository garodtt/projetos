import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useToast } from './Toast';
import Spinner from './Spinner';
import WorkAreaSelect from './WorkAreaSelect';
import { formatDate } from '../utils/format';
import { rangesOverlap, fetchWorkAreas, createResource, formatHours, formatMoney } from '../utils/resources';
import { AlertTriangleIcon } from './icons/Icons';
import { showAlert, showConfirm, showPrompt } from '../utils/dialog';
import { useCurrentUser } from '../lib/currentUser';
import { useModalShortcuts } from '../hooks/useModalShortcuts';
import { HelpLink } from './EmptyState';

// Cadastro central de pessoas da empresa. Toda pessoa tem uma área de
// atuação (obrigatória) e pode ser vinculada a um login — quem está
// vinculado entra sozinho como participante das reuniões que cria.
// Cadastrar/editar pessoas e áreas é coisa de gestor (admin/coordenador);
// os demais só consultam e podem dizer "este recurso sou eu".
export default function ResourcesModal({ onClose, initialTab = 'pessoas' }) {
  const showToast = useToast();
  const { userId: currentUserId, isAdmin, isManager } = useCurrentUser();
  const [tab, setTab] = useState(initialTab);
  const [resources, setResources] = useState([]);
  const [areas, setAreas] = useState([]);
  const [users, setUsers] = useState([]);
  const [hoursByResource, setHoursByResource] = useState({});
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('');
  const [newAreaId, setNewAreaId] = useState(null);
  const [newUserId, setNewUserId] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [expandedId, setExpandedId] = useState(null);
  const [detailsByResource, setDetailsByResource] = useState({});
  const [newAreaName, setNewAreaName] = useState('');
  const [newAreaRate, setNewAreaRate] = useState('');

  useModalShortcuts(onClose, null);

  const load = useCallback(async () => {
    const [resRes, areasData, hoursRes] = await Promise.all([
      supabase.from('resources').select('*, work_areas(id, name)').is('deleted_at', null).order('name', { ascending: true }),
      fetchWorkAreas(),
      supabase.from('time_entries').select('resource_id, hours'),
    ]);
    if (resRes.error) { showAlert('Erro ao carregar recursos: ' + resRes.error.message); setLoading(false); return; }
    setResources(resRes.data);
    setAreas(areasData);
    const totals = {};
    (hoursRes.data || []).forEach(h => { totals[h.resource_id] = (totals[h.resource_id] || 0) + Number(h.hours); });
    setHoursByResource(totals);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  // Só admin enxerga a lista de usuários (RLS de user_profiles).
  useEffect(() => {
    if (!isAdmin) return;
    supabase.from('user_profiles').select('id, email').is('disabled_at', null).order('email').then(({ data }) => setUsers(data || []));
  }, [isAdmin]);

  const linkedUserIds = useMemo(() => new Set(resources.filter(r => r.user_id).map(r => r.user_id)), [resources]);
  const currentUserHasResource = currentUserId && linkedUserIds.has(currentUserId);
  const userEmailById = useMemo(() => Object.fromEntries(users.map(u => [u.id, u.email])), [users]);
  const resourceCountByArea = useMemo(() => {
    const map = {};
    resources.forEach(r => { map[r.area_id] = (map[r.area_id] || 0) + 1; });
    return map;
  }, [resources]);

  const visibleResources = areaFilter ? resources.filter(r => r.area_id === areaFilter) : resources;

  async function loadDetails(resourceId) {
    const [allocRes, entriesRes] = await Promise.all([
      supabase.from('schedule_task_resources')
        .select('hours, schedule_tasks(id, name, start_date, end_date, estimated_hours, completed_at, deleted_at, projects(name))')
        .eq('resource_id', resourceId),
      supabase.from('time_entries').select('hours, source, projects(name)').eq('resource_id', resourceId),
    ]);
    if (allocRes.error) { showAlert('Erro ao carregar alocações: ' + allocRes.error.message); return; }

    const openTasks = (allocRes.data || [])
      .filter(row => row.schedule_tasks && !row.schedule_tasks.deleted_at && !row.schedule_tasks.completed_at)
      .map(row => ({ ...row.schedule_tasks, hours: row.hours ?? row.schedule_tasks.estimated_hours }));

    const withConflictFlag = openTasks.map(t => ({
      ...t,
      hasConflict: openTasks.some(other => other.id !== t.id && rangesOverlap(t.start_date, t.end_date, other.start_date, other.end_date)),
    }));

    const byProject = {};
    (entriesRes.data || []).forEach(e => {
      const key = e.projects?.name || '(projeto)';
      if (!byProject[key]) byProject[key] = { tarefa: 0, reuniao: 0, ajuste: 0 };
      byProject[key][e.source] += Number(e.hours);
    });

    setDetailsByResource(prev => ({ ...prev, [resourceId]: { openTasks: withConflictFlag, byProject } }));
  }

  function toggleExpand(resource) {
    setExpandedId(prev => (prev === resource.id ? null : resource.id));
    loadDetails(resource.id);
  }

  async function addResource() {
    const created = await createResource({ name: newName, role: newRole, areaId: newAreaId, userId: newUserId || null });
    if (!created) return;
    setNewName(''); setNewRole(''); setNewUserId('');
    showToast('Recurso criado');
    load();
  }

  async function updateResource(resource, changes, successMsg) {
    const { error } = await supabase.from('resources').update(changes).eq('id', resource.id);
    if (error) {
      showAlert('Erro ao atualizar recurso: ' + (error.message.includes('resources_user_id_unique') ? 'esse usuário já está vinculado a outro recurso.' : error.message));
      return;
    }
    showToast(successMsg);
    load();
  }

  async function linkMe(resource, link) {
    const { error } = await supabase.rpc('link_my_resource', { p_resource_id: resource.id, p_link: link });
    if (error) { showAlert(error.message); return; }
    showToast(link ? 'Recurso vinculado a você' : 'Vínculo removido');
    load();
  }

  async function deleteResource(resource) {
    if (!(await showConfirm('Excluir o recurso "' + resource.name + '"? Ele some da lista de seleção, mas as horas já lançadas no histórico continuam contando.', { danger: true, confirmLabel: 'Excluir' }))) return;
    await updateResource(resource, { deleted_at: new Date().toISOString(), user_id: null }, 'Recurso excluído');
  }

  // ---------- Áreas de atuação (gestor) ----------
  async function addArea() {
    const name = newAreaName.trim();
    if (!name) return;
    const rate = newAreaRate === '' ? null : Number(newAreaRate);
    const { error } = await supabase.from('work_areas').insert({ name, hourly_rate: rate });
    if (error) { showAlert('Erro ao criar área: ' + (error.code === '23505' ? 'já existe uma área com esse nome.' : error.message)); return; }
    setNewAreaName(''); setNewAreaRate('');
    showToast('Área criada');
    load();
  }

  async function updateArea(area, changes, msg) {
    const { error } = await supabase.from('work_areas').update(changes).eq('id', area.id);
    if (error) { showAlert('Erro ao atualizar área: ' + (error.code === '23505' ? 'já existe uma área com esse nome.' : error.message)); return; }
    showToast(msg);
    load();
  }

  async function renameArea(area) {
    const name = await showPrompt('Novo nome da área:', area.name, { title: 'Renomear área' });
    if (!name || !name.trim() || name.trim() === area.name) return;
    updateArea(area, { name: name.trim() }, 'Área renomeada');
  }

  async function changeRate(area, value) {
    const rate = value === '' ? null : Number(value);
    if (rate !== null && (!Number.isFinite(rate) || rate < 0)) { showAlert('Informe um valor maior ou igual a zero.'); return; }
    if (rate === (area.hourly_rate === null ? null : Number(area.hourly_rate))) return;
    updateArea(area, { hourly_rate: rate }, 'Custo/hora atualizado');
  }

  async function deleteArea(area) {
    if (resourceCountByArea[area.id]) {
      showAlert(`Ainda há ${resourceCountByArea[area.id]} pessoa(s) na área "${area.name}". Mude a área delas antes de excluir.`);
      return;
    }
    if (!(await showConfirm(`Excluir a área "${area.name}"? O histórico de horas lançadas nela continua.`, { danger: true, confirmLabel: 'Excluir' }))) return;
    updateArea(area, { deleted_at: new Date().toISOString() }, 'Área excluída');
  }

  return (
    <div className="overlay">
      <div className="modal wide">
        <h3>Recursos (pessoas) <HelpLink topic="recursos" /></h3>
        <p className="version-column-hint">
          As pessoas da empresa e a área de atuação de cada uma. As horas são lançadas automaticamente ao concluir
          tarefas do cronograma, ao participar de reuniões e por ajustes aprovados.
          {!isManager && ' Só admin ou coordenador cadastra e edita pessoas e áreas.'}
        </p>

        <div className="tabs">
          <button className={'tab-btn' + (tab === 'pessoas' ? ' active' : '')} onClick={() => setTab('pessoas')}>Pessoas</button>
          <button className={'tab-btn' + (tab === 'areas' ? ' active' : '')} onClick={() => setTab('areas')}>Áreas{isManager ? ' e custo/hora' : ''}</button>
        </div>

        {tab === 'pessoas' && (
          <>
            {isManager && (
              <>
                <div className="row">
                  <div>
                    <label>Nome</label>
                    <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Nome da pessoa" />
                  </div>
                  <div>
                    <label>Área (obrigatório)</label>
                    <WorkAreaSelect value={newAreaId} onChange={setNewAreaId} areas={areas} onAreasChange={setAreas} />
                  </div>
                </div>
                <div className="row">
                  <div>
                    <label>Função (opcional)</label>
                    <input value={newRole} onChange={e => setNewRole(e.target.value)} placeholder="Ex: Desenvolvedor sênior" />
                  </div>
                  <div>
                    <label>Usuário do sistema (opcional)</label>
                    {isAdmin ? (
                      <select value={newUserId} onChange={e => setNewUserId(e.target.value)}>
                        <option value="">Sem login vinculado</option>
                        {users.filter(u => !linkedUserIds.has(u.id)).map(u => <option key={u.id} value={u.id}>{u.email}</option>)}
                      </select>
                    ) : (
                      <label className="inline-checkbox">
                        <input
                          type="checkbox"
                          checked={newUserId === currentUserId}
                          disabled={currentUserHasResource}
                          onChange={e => setNewUserId(e.target.checked ? currentUserId : '')}
                        />
                        {currentUserHasResource ? 'Você já tem um recurso vinculado' : 'Este recurso sou eu'}
                      </label>
                    )}
                  </div>
                </div>
                <button className="secondary small" onClick={addResource}>+ Adicionar recurso</button>
              </>
            )}

            <div className="resources-list-header">
              <h4 className="version-history-title">Recursos cadastrados</h4>
              <select value={areaFilter} onChange={e => setAreaFilter(e.target.value)} className="resources-area-filter">
                <option value="">Todas as áreas ({resources.length})</option>
                {areas.map(a => (
                  <option key={a.id} value={a.id}>{a.name} ({resourceCountByArea[a.id] || 0})</option>
                ))}
              </select>
            </div>

            {loading ? <Spinner /> : visibleResources.length === 0 ? (
              <p className="empty-state">Nenhum recurso cadastrado ainda.</p>
            ) : (
              <div className="version-history-list">
                {visibleResources.map(r => {
                  const details = detailsByResource[r.id];
                  const conflictCount = details ? details.openTasks.filter(a => a.hasConflict).length : 0;
                  const isMe = r.user_id && r.user_id === currentUserId;
                  return (
                    <div key={r.id} className="version-history-item">
                      <div className="version-history-row" onClick={() => toggleExpand(r)}>
                        <span>{expandedId === r.id ? '▾' : '▸'}</span>
                        <strong>{r.name}</strong>
                        <span className="area-tag">{r.work_areas?.name || 'Sem área'}</span>
                        {r.role && <small>{r.role}</small>}
                        {r.user_id && (
                          <small className="linked-user-tag" title="Vinculado a um login">
                            {isMe ? 'você' : (userEmailById[r.user_id] || 'login vinculado')}
                          </small>
                        )}
                        {conflictCount > 0 && (
                          <small className="resource-conflict-badge" title={conflictCount + ' tarefa(s) com data cruzada'}>
                            <AlertTriangleIcon width={12} height={12} /> {conflictCount}
                          </small>
                        )}
                        <small className="resource-hours-total push-left" title="Total de horas lançadas em projetos">
                          {formatHours(hoursByResource[r.id] || 0)}
                        </small>
                        {isManager && (
                          <button className="icon-btn delete-col" onClick={e => { e.stopPropagation(); deleteResource(r); }} aria-label={'Excluir ' + r.name}>✕</button>
                        )}
                      </div>
                      {expandedId === r.id && (
                        <div className="resource-details">
                          <div className="row">
                            <div>
                              <label>Área</label>
                              {isManager ? (
                                <WorkAreaSelect
                                  value={r.area_id}
                                  areas={areas}
                                  onAreasChange={setAreas}
                                  onChange={areaId => areaId && areaId !== r.area_id && updateResource(r, { area_id: areaId }, 'Área atualizada')}
                                  compact
                                />
                              ) : <p className="field-value">{r.work_areas?.name || 'Sem área'}</p>}
                            </div>
                            <div>
                              <label>Login vinculado</label>
                              {isAdmin ? (
                                <select
                                  value={r.user_id || ''}
                                  onChange={e => updateResource(r, { user_id: e.target.value || null }, 'Vínculo atualizado')}
                                >
                                  <option value="">Sem login vinculado</option>
                                  {users.filter(u => u.id === r.user_id || !linkedUserIds.has(u.id)).map(u => (
                                    <option key={u.id} value={u.id}>{u.email}</option>
                                  ))}
                                </select>
                              ) : isMe ? (
                                <button className="secondary small" onClick={() => linkMe(r, false)}>Desvincular de mim</button>
                              ) : !r.user_id && !currentUserHasResource ? (
                                <button className="secondary small" onClick={() => linkMe(r, true)}>Este recurso sou eu</button>
                              ) : (
                                <p className="field-value">{r.user_id ? 'Vinculado a outro usuário' : '—'}</p>
                              )}
                            </div>
                          </div>

                          {!details ? <Spinner /> : (
                            <>
                              <h5 className="resource-details-title">Horas por projeto</h5>
                              {Object.keys(details.byProject).length === 0 ? (
                                <p className="resource-details-empty">Nenhuma hora lançada ainda.</p>
                              ) : (
                                <table className="hours-table compact">
                                  <thead><tr><th>Projeto</th><th className="num">Tarefas</th><th className="num">Reuniões</th><th className="num">Ajustes</th><th className="num">Total</th></tr></thead>
                                  <tbody>
                                    {Object.entries(details.byProject).sort((a, b) => a[0].localeCompare(b[0])).map(([proj, h]) => (
                                      <tr key={proj}>
                                        <td>{proj}</td>
                                        <td className="num">{formatHours(h.tarefa)}</td>
                                        <td className="num">{formatHours(h.reuniao)}</td>
                                        <td className="num">{formatHours(h.ajuste)}</td>
                                        <td className="num"><strong>{formatHours(h.tarefa + h.reuniao + h.ajuste)}</strong></td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}

                              <h5 className="resource-details-title">Tarefas em aberto</h5>
                              <ul className="version-history-items-list">
                                {details.openTasks.length === 0 ? (
                                  <li>Sem tarefas em aberto.</li>
                                ) : (
                                  details.openTasks.map(t => (
                                    <li key={t.id} className={t.hasConflict ? 'resource-assignment-conflict' : ''}>
                                      {t.hasConflict && <AlertTriangleIcon width={12} height={12} />}
                                      {' '}{t.name} — {t.projects?.name} · {formatDate(t.start_date)} a {formatDate(t.end_date)} · {formatHours(t.hours)}
                                    </li>
                                  ))
                                )}
                              </ul>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {tab === 'areas' && (
          <>
            {isManager && (
              <div className="row area-add-row">
                <div>
                  <label>Nova área</label>
                  <input value={newAreaName} onChange={e => setNewAreaName(e.target.value)} placeholder="Ex: Dev" />
                </div>
                <div>
                  <label>Custo por hora (R$, opcional)</label>
                  <input type="number" min="0" step="0.01" value={newAreaRate} onChange={e => setNewAreaRate(e.target.value)} placeholder="Ex: 120" />
                </div>
                <div className="area-add-btn-cell">
                  <button className="secondary small" onClick={addArea}>+ Adicionar área</button>
                </div>
              </div>
            )}
            {isManager && (
              <p className="field-hint">
                O custo/hora vale para os lançamentos novos; o histórico guarda o valor do momento em que cada hora foi lançada.
              </p>
            )}
            {loading ? <Spinner /> : (
              <table className="hours-table">
                <thead>
                  <tr>
                    <th>Área</th>
                    <th className="num">Pessoas</th>
                    {isManager && <th className="num">Custo/hora</th>}
                    {isManager && <th></th>}
                  </tr>
                </thead>
                <tbody>
                  {areas.map(a => (
                    <tr key={a.id}>
                      <td><span className="area-tag">{a.name}</span></td>
                      <td className="num">{resourceCountByArea[a.id] || 0}</td>
                      {isManager && (
                        <td className="num">
                          <input
                            className="area-rate-input"
                            type="number" min="0" step="0.01"
                            defaultValue={a.hourly_rate ?? ''}
                            placeholder="—"
                            title={a.hourly_rate != null ? formatMoney(a.hourly_rate) + '/h' : 'Sem custo definido'}
                            onBlur={e => changeRate(a, e.target.value)}
                          />
                        </td>
                      )}
                      {isManager && (
                        <td className="num">
                          <button className="secondary small" onClick={() => renameArea(a)}>Renomear</button>{' '}
                          <button className="icon-btn delete-col" onClick={() => deleteArea(a)} aria-label={'Excluir área ' + a.name}>✕</button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}

        <div className="actions">
          <button className="secondary" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>
  );
}
