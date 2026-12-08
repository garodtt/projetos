import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '../../lib/supabaseClient';
import GanttChart from './GanttChart';
import CombinedScheduleTable from './CombinedScheduleTable';
import Spinner from '../Spinner';
import { computeDateRange, addDaysToDate } from '../../utils/schedule';
import { fetchScheduleCalendar } from '../../utils/businessDays';
import { resourceLabel } from '../../utils/resources';
import { todayLocal } from '../../utils/format';
import { showAlert } from '../../utils/dialog';
import { SearchIcon, FolderIcon, XIcon, ChevronIcon } from '../icons/Icons';

const PROJECT_COLOR_PALETTE = [
  '#60a5fa', '#34d399', '#f97316', '#a78bfa', '#f472b6', '#facc15',
  '#22d3ee', '#fb7185', '#4ade80', '#c084fc', '#fbbf24', '#38bdf8',
];

const STATUS_OPTIONS = [
  { value: 'ativos', label: 'Ativos' },
  { value: 'arquivados', label: 'Arquivados' },
  { value: 'todos', label: 'Todos' },
];
const TASK_STATE_OPTIONS = [
  { value: 'todas', label: 'Todas as tarefas' },
  { value: 'abertas', label: 'Abertas' },
  { value: 'atrasadas', label: 'Atrasadas' },
  { value: 'concluidas', label: 'Concluídas' },
];
const PERIOD_OPTIONS = [
  { value: 'tudo', label: 'Todo o período' },
  { value: 'mes', label: 'Este mês' },
  { value: '30', label: 'Próximos 30 dias' },
  { value: '90', label: 'Próximos 90 dias' },
];

const DEFAULT_FILTERS = { status: 'ativos', hidden: [], folderId: '', resourceId: '', taskState: 'todas', period: 'tudo', search: '', groupBy: 'tarefas' };

function storageKey(scope) {
  return 'gp_combined_filters:' + (scope.type === 'folder' ? scope.folderId : 'geral');
}
function readFilters(scope) {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(scope)) || 'null');
    return raw ? { ...DEFAULT_FILTERS, ...raw, search: '' } : DEFAULT_FILTERS;
  } catch { return DEFAULT_FILTERS; }
}

function periodWindow(period) {
  const today = todayLocal();
  if (period === 'mes') {
    const first = today.slice(0, 8) + '01';
    const d = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0);
    return { from: first, to: today.slice(0, 8) + String(d.getDate()).padStart(2, '0') };
  }
  if (period === '30' || period === '90') return { from: today, to: addDaysToDate(today, Number(period)) };
  return null;
}

const normalize = s => (s || '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[̀-ͯ]/g, '');

export default function CombinedScheduleView({ scope, onOpenProject }) {
  const [projects, setProjects] = useState([]);
  const [folders, setFolders] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [dependencies, setDependencies] = useState([]);
  const [resourcesByTaskId, setResourcesByTaskId] = useState({});
  const [calendar, setCalendar] = useState(null);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState('Dia');
  const [filters, setFilters] = useState(() => readFilters(scope));

  useEffect(() => { setFilters(readFilters(scope)); }, [scope.type, scope.folderId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try { localStorage.setItem(storageKey(scope), JSON.stringify({ ...filters, search: '' })); } catch { /* ignora */ }
  }, [filters]); // eslint-disable-line react-hooks/exhaustive-deps

  const setFilter = (key, value) => setFilters(prev => ({ ...prev, [key]: value }));

  const load = useCallback(async () => {
    setLoading(true);
    let query = supabase.from('projects').select('id, name, folder_id, is_archived').order('name', { ascending: true });
    if (scope.type === 'folder') query = query.eq('folder_id', scope.folderId);
    const [{ data: projectsData, error: projErr }, foldersRes, calendarData] = await Promise.all([
      query,
      supabase.from('folders').select('id, name').is('deleted_at', null).order('name'),
      fetchScheduleCalendar(),
    ]);
    if (projErr) { showAlert('Erro ao carregar projetos: ' + projErr.message); setLoading(false); return; }
    setCalendar(calendarData);
    setFolders(foldersRes.data || []);

    const projectIds = (projectsData || []).map(p => p.id);
    if (!projectIds.length) {
      setProjects([]); setTasks([]); setDependencies([]); setResourcesByTaskId({}); setLoading(false);
      return;
    }

    // Tudo filtrado pelo projeto no banco (nada de listas enormes de ids de
    // tarefa na URL, que quebrariam com dezenas de projetos).
    const [tasksRes, depsRes, resRes] = await Promise.all([
      supabase.from('schedule_tasks').select('*').in('project_id', projectIds).is('deleted_at', null).order('position', { ascending: true }),
      supabase.from('schedule_dependencies')
        .select('*, schedule_tasks!schedule_dependencies_task_id_fkey!inner(project_id)')
        .in('schedule_tasks.project_id', projectIds),
      supabase.from('schedule_task_resources')
        .select('task_id, resource_id, resources(name, work_areas(name)), schedule_tasks!inner(project_id)')
        .in('schedule_tasks.project_id', projectIds),
    ]);
    if (tasksRes.error) { showAlert('Erro ao carregar cronogramas: ' + tasksRes.error.message); setLoading(false); return; }

    const taskIds = new Set(tasksRes.data.map(t => t.id));
    const byTask = {};
    (resRes.data || []).forEach(r => {
      if (!byTask[r.task_id]) byTask[r.task_id] = [];
      byTask[r.task_id].push({ id: r.resource_id, label: resourceLabel(r.resources), name: r.resources?.name || '' });
    });
    setProjects(projectsData);
    setTasks(tasksRes.data);
    setDependencies((depsRes.data || []).filter(d => taskIds.has(d.task_id) && taskIds.has(d.predecessor_id)));
    setResourcesByTaskId(byTask);
    setLoading(false);
  }, [scope.type, scope.folderId]);

  useEffect(() => { load(); }, [load]);

  const projectColorById = useMemo(() => {
    const map = {};
    projects.forEach((p, idx) => { map[p.id] = PROJECT_COLOR_PALETTE[idx % PROJECT_COLOR_PALETTE.length]; });
    return map;
  }, [projects]);
  const projectNameById = useMemo(() => Object.fromEntries(projects.map(p => [p.id, p.name])), [projects]);
  const projectOrderIndex = useMemo(() => Object.fromEntries(projects.map((p, i) => [p.id, i])), [projects]);
  const folderNameById = useMemo(() => Object.fromEntries(folders.map(f => [f.id, f.name])), [folders]);
  const taskNameById = useMemo(() => Object.fromEntries(tasks.map(t => [t.id, t.name])), [tasks]);
  const predNamesByTask = useMemo(() => {
    const map = {};
    dependencies.forEach(d => {
      const n = taskNameById[d.predecessor_id];
      if (!n) return;
      (map[d.task_id] = map[d.task_id] || []).push(n);
    });
    return map;
  }, [dependencies, taskNameById]);
  const openTaskCountByProject = useMemo(() => {
    const map = {};
    tasks.forEach(t => { if (!t.completed_at) map[t.project_id] = (map[t.project_id] || 0) + 1; });
    return map;
  }, [tasks]);

  const resourceOptions = useMemo(() => {
    const map = new Map();
    Object.values(resourcesByTaskId).flat().forEach(r => { if (r.id && !map.has(r.id)) map.set(r.id, r.label); });
    return Array.from(map, ([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }, [resourcesByTaskId]);

  // Projetos que passam pela situação (ativos/arquivados) e pela pasta.
  const eligibleProjects = useMemo(() => projects.filter(p => {
    if (filters.status === 'ativos' && p.is_archived) return false;
    if (filters.status === 'arquivados' && !p.is_archived) return false;
    if (filters.folderId && (p.folder_id || '') !== (filters.folderId === 'none' ? '' : filters.folderId)) return false;
    return true;
  }), [projects, filters.status, filters.folderId]);

  const hiddenSet = useMemo(() => new Set(filters.hidden), [filters.hidden]);
  const shownProjects = useMemo(() => eligibleProjects.filter(p => !hiddenSet.has(p.id)), [eligibleProjects, hiddenSet]);

  const visibleTasks = useMemo(() => {
    const shown = new Set(shownProjects.map(p => p.id));
    const today = todayLocal();
    const win = periodWindow(filters.period);
    const q = normalize(filters.search.trim());
    return tasks
      .filter(t => {
        if (!shown.has(t.project_id)) return false;
        if (filters.taskState === 'abertas' && t.completed_at) return false;
        if (filters.taskState === 'concluidas' && !t.completed_at) return false;
        if (filters.taskState === 'atrasadas' && (t.completed_at || !(t.end_date < today))) return false;
        if (win && !(t.start_date <= win.to && t.end_date >= win.from)) return false;
        if (filters.resourceId && !(resourcesByTaskId[t.id] || []).some(r => r.id === filters.resourceId)) return false;
        if (q && !normalize(t.name).includes(q) && !normalize(projectNameById[t.project_id]).includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        const pa = projectOrderIndex[a.project_id] ?? 0;
        const pb = projectOrderIndex[b.project_id] ?? 0;
        if (pa !== pb) return pa - pb;
        return (a.position ?? 0) - (b.position ?? 0);
      })
      .map(t => ({ ...t, color: t.color || projectColorById[t.project_id], predecessorNames: predNamesByTask[t.id] || [] }));
  }, [tasks, shownProjects, filters, resourcesByTaskId, projectNameById, projectOrderIndex, projectColorById, predNamesByTask]);

  // Visão "Por projeto": uma linha por projeto, do início da primeira tarefa
  // (filtrada) ao Término da última, com o percentual de tarefas concluídas.
  const projectRows = useMemo(() => {
    const byProject = new Map();
    visibleTasks.forEach(t => {
      if (!byProject.has(t.project_id)) byProject.set(t.project_id, []);
      byProject.get(t.project_id).push(t);
    });
    return Array.from(byProject, ([pid, list]) => {
      const start = list.reduce((m, t) => (t.start_date < m ? t.start_date : m), list[0].start_date);
      const end = list.reduce((m, t) => (t.end_date > m ? t.end_date : m), list[0].end_date);
      const done = list.filter(t => t.completed_at).length;
      const people = new Set(list.flatMap(t => (resourcesByTaskId[t.id] || []).map(r => r.label)));
      return {
        id: 'p-' + pid, project_id: pid, level: 0, position: projectOrderIndex[pid] ?? 0,
        name: projectNameById[pid] || 'Projeto',
        summaryLabel: `${list.length} tarefa${list.length > 1 ? 's' : ''} · ${list.length - done} aberta${list.length - done === 1 ? '' : 's'}`,
        start_date: start, end_date: end, duration_value: 1, duration_unit: 'dias',
        durationLabel: '—', progress_percent: Math.round((done / list.length) * 100),
        color: projectColorById[pid], predecessorNames: [],
        peopleLabel: people.size ? `${people.size} pessoa${people.size > 1 ? 's' : ''}` : '—', peopleTitle: Array.from(people).join(', '),
        isProjectRow: true,
      };
    }).sort((a, b) => a.position - b.position);
  }, [visibleTasks, resourcesByTaskId, projectOrderIndex, projectColorById, projectNameById]);

  const byProjectMode = filters.groupBy === 'projetos';
  const rows = byProjectMode ? projectRows : visibleTasks;

  const resourceSummaryByTaskId = useMemo(() => {
    const map = {};
    Object.entries(resourcesByTaskId).forEach(([id, list]) => { map[id] = list.map(r => r.label).join(', '); });
    projectRows.forEach(r => { map[r.id] = r.peopleLabel || '—'; });
    return map;
  }, [resourcesByTaskId, projectRows]);

  const visibleDependencies = useMemo(() => {
    const ids = new Set(visibleTasks.map(t => t.id));
    return dependencies.filter(d => ids.has(d.task_id) && ids.has(d.predecessor_id));
  }, [dependencies, visibleTasks]);

  const { rangeStart, totalDays } = useMemo(() => computeDateRange(rows), [rows]);
  const projectsWithVisibleTasks = useMemo(() => new Set(visibleTasks.map(t => t.project_id)).size, [visibleTasks]);

  const activeChips = [];
  if (filters.status !== 'ativos') activeChips.push({ key: 'status', label: STATUS_OPTIONS.find(o => o.value === filters.status)?.label + ' (situação)', clear: () => setFilter('status', 'ativos') });
  if (filters.folderId) activeChips.push({ key: 'folder', label: 'Pasta: ' + (filters.folderId === 'none' ? 'sem pasta' : folderNameById[filters.folderId] || '—'), clear: () => setFilter('folderId', '') });
  const hiddenEligible = eligibleProjects.filter(p => hiddenSet.has(p.id)).length;
  if (hiddenEligible) activeChips.push({ key: 'hidden', label: `${hiddenEligible} projeto(s) ocultos`, clear: () => setFilter('hidden', []) });
  if (filters.resourceId) activeChips.push({ key: 'res', label: 'Pessoa: ' + (resourceOptions.find(r => r.id === filters.resourceId)?.label || '—'), clear: () => setFilter('resourceId', '') });
  if (filters.taskState !== 'todas') activeChips.push({ key: 'state', label: TASK_STATE_OPTIONS.find(o => o.value === filters.taskState)?.label, clear: () => setFilter('taskState', 'todas') });
  if (filters.period !== 'tudo') activeChips.push({ key: 'period', label: PERIOD_OPTIONS.find(o => o.value === filters.period)?.label, clear: () => setFilter('period', 'tudo') });
  if (filters.search.trim()) activeChips.push({ key: 'search', label: `“${filters.search.trim()}”`, clear: () => setFilter('search', '') });

  const title = scope.type === 'folder' ? 'Cronograma da pasta: ' + scope.folderName : 'Cronograma geral';

  if (loading || !calendar) {
    return (
      <div>
        <div className="project-header"><h1>{title}</h1></div>
        <Spinner />
      </div>
    );
  }

  return (
    <div>
      <div className="project-header">
        <h1>{title}</h1>
      </div>

      {projects.length === 0 ? (
        <p className="empty-state">Nenhum projeto encontrado{scope.type === 'folder' ? ' nesta pasta' : ''}.</p>
      ) : (
        <>
          <div className="cs-filters" role="search" aria-label="Filtros do cronograma">
            <div className="cs-filters-row">
              <div className="cs-segment" role="radiogroup" aria-label="Situação do projeto">
                {STATUS_OPTIONS.map(o => (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={filters.status === o.value}
                    className={filters.status === o.value ? 'active' : ''}
                    onClick={() => setFilter('status', o.value)}
                  >{o.label}</button>
                ))}
              </div>

              <ProjectPicker
                projects={eligibleProjects}
                hiddenSet={hiddenSet}
                colorById={projectColorById}
                folderNameById={folderNameById}
                openCountById={openTaskCountByProject}
                onChangeHidden={ids => setFilter('hidden', ids)}
                allHidden={filters.hidden}
              />

              {scope.type !== 'folder' && folders.length > 0 && (
                <select className="cs-select" value={filters.folderId} onChange={e => setFilter('folderId', e.target.value)} aria-label="Pasta">
                  <option value="">Todas as pastas</option>
                  {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                  <option value="none">Sem pasta</option>
                </select>
              )}

              <select className="cs-select" value={filters.resourceId} onChange={e => setFilter('resourceId', e.target.value)} aria-label="Pessoa">
                <option value="">Todas as pessoas</option>
                {resourceOptions.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>

              <select className="cs-select" value={filters.taskState} onChange={e => setFilter('taskState', e.target.value)} aria-label="Situação da tarefa">
                {TASK_STATE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>

              <select className="cs-select" value={filters.period} onChange={e => setFilter('period', e.target.value)} aria-label="Período">
                {PERIOD_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>

              <label className="cs-search">
                <SearchIcon width={15} />
                <input
                  type="search"
                  placeholder="Buscar tarefa ou projeto"
                  value={filters.search}
                  onChange={e => setFilter('search', e.target.value)}
                />
              </label>

              <div className="cs-segment cs-group" role="radiogroup" aria-label="Mostrar">
                {[{ v: 'tarefas', l: 'Tarefas' }, { v: 'projetos', l: 'Por projeto' }].map(o => (
                  <button key={o.v} type="button" role="radio" aria-checked={filters.groupBy === o.v}
                    className={filters.groupBy === o.v ? 'active' : ''} onClick={() => setFilter('groupBy', o.v)}>{o.l}</button>
                ))}
              </div>

              <div className="view-mode-toggle cs-view">
                {['Dia', 'Semana', 'Mês'].map(mode => (
                  <button
                    key={mode}
                    type="button"
                    className={'secondary small' + (viewMode === mode ? ' active-toggle' : '')}
                    onClick={() => setViewMode(mode)}
                  >{mode}</button>
                ))}
              </div>
            </div>

            <div className="cs-filters-summary">
              <span className="cs-count">
                <strong>{visibleTasks.length}</strong> tarefa{visibleTasks.length === 1 ? '' : 's'} em <strong>{projectsWithVisibleTasks}</strong> de {eligibleProjects.length} projeto{eligibleProjects.length === 1 ? '' : 's'}
              </span>
              {activeChips.map(c => (
                <button key={c.key} type="button" className="cs-chip" onClick={c.clear} title="Remover este filtro">
                  {c.label} <XIcon width={12} />
                </button>
              ))}
              {activeChips.length > 0 && (
                <button type="button" className="cs-clear" onClick={() => setFilters(DEFAULT_FILTERS)}>Limpar filtros</button>
              )}
            </div>
          </div>

          {visibleTasks.length === 0 ? (
            <div className="empty-state cs-empty">
              <p>Nenhuma tarefa com esses filtros.</p>
              {activeChips.length > 0 && <button type="button" className="secondary small" onClick={() => setFilters(DEFAULT_FILTERS)}>Limpar filtros</button>}
            </div>
          ) : (
            <div className="gantt-unified-wrap">
              <div className="gantt-unified-table-pane combined-table-pane">
                <CombinedScheduleTable
                  tasks={rows}
                  byProject={byProjectMode}
                  projectColorById={projectColorById}
                  projectNameById={projectNameById}
                  resourceSummaryByTaskId={resourceSummaryByTaskId}
                  onRowClick={onOpenProject}
                />
              </div>
              <GanttChart
                tasks={rows}
                dependencies={byProjectMode ? [] : visibleDependencies}
                viewMode={viewMode}
                rangeStart={rangeStart}
                totalDays={totalDays}
                calendar={calendar}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

// Seletor de projetos para listas longas: busca, agrupado por pasta,
// marcar/desmarcar todos (do que a busca mostra) e por pasta.
function ProjectPicker({ projects, hiddenSet, colorById, folderNameById, openCountById, onChangeHidden, allHidden }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    inputRef.current?.focus();
    function onDown(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false); }
    function onKey(e) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const shownCount = projects.filter(p => !hiddenSet.has(p.id)).length;
  const nq = normalize(q.trim());
  const filtered = projects.filter(p => !nq || normalize(p.name).includes(nq) || normalize(folderNameById[p.folder_id]).includes(nq));

  const groups = useMemo(() => {
    const map = new Map();
    filtered.forEach(p => {
      const key = p.folder_id || '';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(p);
    });
    return Array.from(map, ([key, list]) => ({ key, name: key ? (folderNameById[key] || 'Pasta') : 'Sem pasta', list }))
      .sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : a.name.localeCompare(b.name, 'pt-BR')));
  }, [filtered, folderNameById]);

  function setHiddenFor(ids, hide) {
    const next = new Set(allHidden);
    ids.forEach(id => (hide ? next.add(id) : next.delete(id)));
    onChangeHidden(Array.from(next));
  }
  function only(ids) {
    const keep = new Set(ids);
    const next = new Set(allHidden);
    projects.forEach(p => (keep.has(p.id) ? next.delete(p.id) : next.add(p.id)));
    onChangeHidden(Array.from(next));
  }

  const label = shownCount === projects.length ? `Todos os projetos (${projects.length})` : `${shownCount} de ${projects.length} projetos`;

  return (
    <div className="cs-picker" ref={ref}>
      <button type="button" className={'cs-picker-btn' + (shownCount !== projects.length ? ' filtered' : '')} onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <FolderIcon width={15} /> {label} <ChevronIcon width={14} className="cs-picker-caret" />
      </button>
      {open && (
        <div className="cs-picker-pop" role="dialog" aria-label="Escolher projetos">
          <label className="cs-search cs-picker-search">
            <SearchIcon width={15} />
            <input ref={inputRef} type="search" placeholder="Buscar projeto ou pasta" value={q} onChange={e => setQ(e.target.value)} />
          </label>
          <div className="cs-picker-actions">
            <button type="button" onClick={() => setHiddenFor(filtered.map(p => p.id), false)}>Marcar {nq ? 'os encontrados' : 'todos'}</button>
            <button type="button" onClick={() => setHiddenFor(filtered.map(p => p.id), true)}>Desmarcar {nq ? 'os encontrados' : 'todos'}</button>
            {nq && filtered.length > 0 && <button type="button" onClick={() => only(filtered.map(p => p.id))}>Só os encontrados</button>}
          </div>
          <div className="cs-picker-list">
            {groups.length === 0 && <p className="cs-picker-empty">Nenhum projeto encontrado.</p>}
            {groups.map(g => {
              const allOn = g.list.every(p => !hiddenSet.has(p.id));
              return (
                <div key={g.key || 'none'} className="cs-picker-group">
                  <button type="button" className="cs-picker-group-head" onClick={() => setHiddenFor(g.list.map(p => p.id), allOn)} title={allOn ? 'Desmarcar a pasta' : 'Marcar a pasta'}>
                    <input type="checkbox" readOnly checked={allOn} tabIndex={-1} aria-hidden="true" />
                    <span>{g.name}</span>
                    <small>{g.list.length}</small>
                  </button>
                  {g.list.map(p => (
                    <label key={p.id} className="cs-picker-item">
                      <input type="checkbox" checked={!hiddenSet.has(p.id)} onChange={e => setHiddenFor([p.id], !e.target.checked)} />
                      <span className="project-chip-dot" style={{ background: colorById[p.id] }} />
                      <span className="cs-picker-name">{p.name}</span>
                      {p.is_archived && <span className="cs-picker-tag">arquivado</span>}
                      <small className="cs-picker-count" title="Tarefas abertas">{openCountById[p.id] || 0}</small>
                    </label>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
