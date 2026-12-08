import { lazy, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useToast } from '../Toast';
import Spinner from '../Spinner';
import ScheduleTaskTable from './ScheduleTaskTable';
import GanttChart from './GanttChart';
const NewScheduleTaskModal = lazy(() => import('./NewScheduleTaskModal'));
const TaskResourcesModal = lazy(() => import('./TaskResourcesModal'));
const TaskChecklistModal = lazy(() => import('./TaskChecklistModal'));
const HolidaySettingsModal = lazy(() => import('./HolidaySettingsModal'));
import { computeDateRange, daysBetweenDates, hasCircularDependency, parsePredecessorTokens, formatPredecessorToken } from '../../utils/schedule';
import { formatDate } from '../../utils/format';
import { computeEndDateWithCalendar, fetchScheduleCalendar, resolveBusinessDayChoice, requiredStartAfter, isBusinessDay } from '../../utils/businessDays';
import { exportSchedulePdf } from '../../utils/exportPdf';
import { resourceLabel } from '../../utils/resources';
import { showAlert, showConfirm, showPrompt } from '../../utils/dialog';
import ModalSuspense from '../ModalSuspense';
import { BarChartIcon, CalendarIcon, FileDownIcon } from '../icons/Icons';
import { GanttIcon } from '../icons/Icons';
import EmptyState, { HelpLink } from '../EmptyState';

const TABLE_WIDTH_STORAGE_KEY = 'cronograma_table_width';

export default function ScheduleTab({ projectId, projectName, onResourcesChanged, onDataChanged }) {
  const showToast = useToast();
  const [tasks, setTasks] = useState([]);
  const [dependencies, setDependencies] = useState([]);
  const [resourceSummaryByTaskId, setResourceSummaryByTaskId] = useState({});
  const [userOptions, setUserOptions] = useState([]);
  const [calendar, setCalendar] = useState(null);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState('Dia');
  const [showActual, setShowActual] = useState(false);
  const [predecessorDrafts, setPredecessorDrafts] = useState({});
  const [collapsedIds, setCollapsedIds] = useState(() => new Set());
  const [newTaskModalOpen, setNewTaskModalOpen] = useState(false);
  const [resourcesModalTask, setResourcesModalTask] = useState(null);
  const [checklistModalTask, setChecklistModalTask] = useState(null);
  const [calendarModalOpen, setCalendarModalOpen] = useState(false);
  const durationEditOriginalEnd = useRef({});

  const [tableWidth, setTableWidth] = useState(() => {
    const saved = Number(localStorage.getItem(TABLE_WIDTH_STORAGE_KEY));
    return Number.isFinite(saved) && saved > 0 ? saved : 700;
  });
  const tableWidthRef = useRef(tableWidth);
  const wrapRef = useRef(null);

  const load = useCallback(async () => {
    const [tasksRes, calendarData] = await Promise.all([
      supabase.from('schedule_tasks').select('*').eq('project_id', projectId).is('deleted_at', null).order('position', { ascending: true }),
      fetchScheduleCalendar(),
    ]);
    if (tasksRes.error) { showAlert('Erro ao carregar cronograma: ' + tasksRes.error.message); setLoading(false); return; }
    setTasks(tasksRes.data);
    setCalendar(calendarData);
    const taskIds = new Set(tasksRes.data.map(t => t.id));
    // Só as dependências das tarefas DESTE projeto (antes baixava a tabela inteira).
    const depsRes = taskIds.size
      ? await supabase.from('schedule_dependencies')
        .select('*, schedule_tasks!schedule_dependencies_task_id_fkey!inner(project_id)')
        .eq('schedule_tasks.project_id', projectId)
      : { data: [] };
    if (depsRes.error) { showAlert('Erro ao carregar dependências: ' + depsRes.error.message); setLoading(false); return; }
    setDependencies((depsRes.data || []).filter(d => taskIds.has(d.task_id) && taskIds.has(d.predecessor_id)));

    if (tasksRes.data.length) {
      const { data: resRows, error: resError } = await supabase
        .from('schedule_task_resources').select('task_id, resources(name, work_areas(name))')
        .in('task_id', tasksRes.data.map(t => t.id));
      if (!resError) {
        const summary = {};
        (resRows || []).forEach(r => {
          const label = resourceLabel(r.resources);
          summary[r.task_id] = summary[r.task_id] ? summary[r.task_id] + ', ' + label : label;
        });
        setResourceSummaryByTaskId(summary);
      }
    } else {
      setResourceSummaryByTaskId({});
    }

    setLoading(false);
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    supabase.rpc('assignable_users_for_project', { p_project_id: projectId }).then(({ data, error }) => {
      if (error) { console.error(error); return; }
      setUserOptions(data || []);
    });
  }, [projectId]);

  async function refreshCalendar() {
    const data = await fetchScheduleCalendar();
    setCalendar(data);
  }

  const displayNumberByTaskId = useMemo(() => {
    const map = {};
    tasks.forEach((t, idx) => { map[t.id] = idx + 1; });
    return map;
  }, [tasks]);

  const taskIdByDisplayNumber = useMemo(() => {
    const map = {};
    tasks.forEach((t, idx) => { map[idx + 1] = t.id; });
    return map;
  }, [tasks]);

  const predecessorsTextByTaskId = useMemo(() => {
    const map = {};
    tasks.forEach(t => {
      const tokens = dependencies
        .filter(d => d.task_id === t.id)
        .map(d => ({ num: displayNumberByTaskId[d.predecessor_id], lag: d.lag_days || 0 }))
        .filter(x => x.num)
        .sort((a, b) => a.num - b.num)
        .map(x => formatPredecessorToken(x.num, x.lag));
      map[t.id] = tokens.join(', ');
    });
    return map;
  }, [tasks, dependencies, displayNumberByTaskId]);

  const hasChildrenByTaskId = useMemo(() => {
    const map = {};
    tasks.forEach((t, idx) => {
      const next = tasks[idx + 1];
      map[t.id] = Boolean(next && next.level > t.level);
    });
    return map;
  }, [tasks]);

  const visibleTasks = useMemo(() => {
    const result = [];
    let skipUntilLevel = null;
    for (const t of tasks) {
      if (skipUntilLevel !== null) {
        if (t.level > skipUntilLevel) continue;
        skipUntilLevel = null;
      }
      result.push(t);
      if (collapsedIds.has(t.id)) skipUntilLevel = t.level;
    }
    return result;
  }, [tasks, collapsedIds]);

  const { rangeStart, totalDays } = useMemo(() => computeDateRange(tasks), [tasks]);

  function toggleCollapse(taskId) {
    setCollapsedIds(prev => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  function handleDividerPointerDown(e) {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = tableWidth;
    const containerWidth = wrapRef.current ? wrapRef.current.getBoundingClientRect().width : 1200;
    const minWidth = 240;
    const maxWidth = Math.max(minWidth, containerWidth - 200);

    function onMove(moveEvt) {
      const dx = moveEvt.clientX - startX;
      const next = Math.min(maxWidth, Math.max(minWidth, startWidth + dx));
      tableWidthRef.current = next;
      setTableWidth(next);
    }
    function onUp() {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      localStorage.setItem(TABLE_WIDTH_STORAGE_KEY, String(tableWidthRef.current));
    }
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
  }

  function updateLocalTask(taskId, changes) {
    setTasks(prev => prev.map(t => (t.id === taskId ? { ...t, ...changes } : t)));
  }

  async function persistTask(taskId, changes) {
    const { error } = await supabase
      .from('schedule_tasks')
      .update({ ...changes, updated_at: new Date().toISOString() })
      .eq('id', taskId);
    if (error) { showAlert('Erro ao salvar: ' + error.message); load(); }
  }

  function computeCascadeUpdates(rootTaskId, rootSelfChanges, oldEndDate) {
    const taskById = new Map(tasks.map(t => [t.id, t]));
    const updates = new Map();
    updates.set(rootTaskId, rootSelfChanges);

    const initialDelta = daysBetweenDates(oldEndDate, rootSelfChanges.end_date);
    if (initialDelta === 0) return updates;

    // 1. Descobre todas as tarefas alcançáveis a partir da raiz seguindo
    //    "quem depende de quem" — só essas são candidatas a mudar.
    const affected = new Set();
    {
      const queue = [rootTaskId];
      while (queue.length) {
        const currentId = queue.shift();
        dependencies
          .filter(d => d.predecessor_id === currentId)
          .forEach(d => {
            if (d.task_id !== rootTaskId && !affected.has(d.task_id)) {
              affected.add(d.task_id);
              queue.push(d.task_id);
            }
          });
      }
    }
    if (!affected.size) return updates;

    // 2. Pra cada tarefa afetada, guarda só as predecessoras que também
    //    mudaram nessa rodada (a raiz ou outra tarefa afetada) — as demais
    //    não contribuem porque não se moveram.
    const relevantPredsOf = new Map();
    affected.forEach(id => {
      const preds = dependencies
        .filter(d => d.task_id === id && (d.predecessor_id === rootTaskId || affected.has(d.predecessor_id)))
        .map(d => ({ id: d.predecessor_id, lag: d.lag_days || 0 }));
      relevantPredsOf.set(id, preds);
    });

    // 3. Ordena topologicamente o subconjunto afetado (Kahn), pra processar
    //    cada tarefa só depois de todas as predecessoras relevantes dela —
    //    isso é o que permite, no passo 4, olhar o resultado JÁ ATUALIZADO
    //    de cada predecessora quando ela também mudou nesta cascata.
    const inDegree = new Map();
    affected.forEach(id => {
      const preds = relevantPredsOf.get(id) || [];
      inDegree.set(id, preds.filter(p => affected.has(p.id)).length);
    });
    const ready = Array.from(affected).filter(id => inDegree.get(id) === 0);
    const order = [];
    const done = new Set();
    while (ready.length) {
      const id = ready.shift();
      if (done.has(id)) continue;
      done.add(id);
      order.push(id);
      dependencies
        .filter(d => d.predecessor_id === id && affected.has(d.task_id))
        .forEach(d => {
          const remaining = inDegree.get(d.task_id) - 1;
          inDegree.set(d.task_id, remaining);
          if (remaining === 0) ready.push(d.task_id);
        });
    }
    // Se sobrar algo (só aconteceria com um ciclo, já bloqueado ao salvar
    // predecessoras), fica de fora com segurança — não trava nada.

    // 4. Processa em ordem: pra cada tarefa, calcula o início exigido por
    //    CADA predecessora relevante (fim dela + atraso configurado) e usa
    //    o maior entre eles. Só empurra pra frente — nunca antecipa uma
    //    tarefa que já começava com folga (folga "por acaso" pode encolher;
    //    atraso configurado explicitamente sempre é respeitado).
    order.forEach(id => {
      const succTask = taskById.get(id);
      if (!succTask) return;
      const base = updates.get(id) || succTask;
      const preds = relevantPredsOf.get(id) || [];

      let latestRequiredStart = null;
      preds.forEach(p => {
        const predTask = taskById.get(p.id);
        const predState = p.id === rootTaskId ? rootSelfChanges : (updates.get(p.id) || predTask);
        const predEnd = predState?.end_date;
        if (!predEnd) return;
        const required = requiredStartAfter(predEnd, p.lag, calendar);
        if (latestRequiredStart === null || required > latestRequiredStart) latestRequiredStart = required;
      });
      if (latestRequiredStart === null || latestRequiredStart <= base.start_date) return;

      const shiftedStart = latestRequiredStart;
      const shiftedEnd = computeEndDateWithCalendar(shiftedStart, succTask.duration_value, succTask.duration_unit, calendar, succTask.daily_hours_override);
      if (shiftedStart === base.start_date && shiftedEnd === base.end_date) return;
      updates.set(id, { start_date: shiftedStart, end_date: shiftedEnd });
    });

    return updates;
  }

  async function commitTaskDatesWithCascade(taskId, selfChanges, oldEndDate) {
    const updates = computeCascadeUpdates(taskId, selfChanges, oldEndDate);

    setTasks(prev => prev.map(t => (updates.has(t.id) ? { ...t, ...updates.get(t.id) } : t)));

    // Uma chamada só: ou todas as datas da cascata mudam, ou nenhuma.
    const entries = Array.from(updates.entries());
    const { error } = await supabase.rpc('update_task_dates', {
      p_updates: entries.map(([id, changes]) => ({ id, ...changes })),
    });
    if (error) { showAlert('Erro ao salvar datas: ' + error.message); load(); return; }

    if (entries.length > 1) {
      showToast('Datas ajustadas em ' + (entries.length - 1) + ' tarefa(s) dependente(s)');
    }

    onResourcesChanged?.();
  }

  function handleNameChange(task, value) { updateLocalTask(task.id, { name: value }); }
  function handleNameBlur(task) { persistTask(task.id, { name: task.name }); }

  function handleDurationValueChange(task, value) {
    if (!(task.id in durationEditOriginalEnd.current)) {
      durationEditOriginalEnd.current[task.id] = task.end_date;
    }
    const newEnd = computeEndDateWithCalendar(task.start_date, value, task.duration_unit, calendar, task.daily_hours_override);
    updateLocalTask(task.id, { duration_value: value, end_date: newEnd });
  }
  function handleDurationValueBlur(task) {
    const oldEnd = durationEditOriginalEnd.current[task.id] ?? task.end_date;
    delete durationEditOriginalEnd.current[task.id];
    commitTaskDatesWithCascade(task.id, { duration_value: task.duration_value, end_date: task.end_date }, oldEnd);
  }

  function handleDurationUnitChange(task, unit) {
    const newEnd = computeEndDateWithCalendar(task.start_date, task.duration_value, unit, calendar, task.daily_hours_override);
    commitTaskDatesWithCascade(task.id, { duration_unit: unit, end_date: newEnd }, task.end_date);
  }

  async function handleDailyHoursChange(task) {
    const current = task.daily_hours_override ? String(task.daily_hours_override) : '';
    const input = await showPrompt(
      `Quantas horas por dia são dedicadas a "${task.name}"?\n\nDeixe em branco pra usar o padrão do Calendário (${calendar?.settings?.daily_working_hours || 8}h/dia).`,
      current,
      { title: 'Horas por dia', inputType: 'number' }
    );
    if (input === null) return;
    const trimmed = input.trim();
    const value = trimmed === '' ? null : Number(trimmed);
    if (trimmed !== '' && (!Number.isFinite(value) || value <= 0)) {
      showAlert('Informe um número maior que zero, ou deixe em branco.');
      return;
    }
    const newEnd = computeEndDateWithCalendar(task.start_date, task.duration_value, task.duration_unit, calendar, value);
    commitTaskDatesWithCascade(task.id, { daily_hours_override: value, end_date: newEnd }, task.end_date);
  }

  // Primeiro dia possível para a tarefa, pelas predecessoras (ou null).
  function earliestStartFor(taskId) {
    return dependencies
      .filter(d => d.task_id === taskId)
      .map(d => ({ pred: tasks.find(t => t.id === d.predecessor_id), lag: d.lag_days }))
      .filter(v => v.pred)
      .map(v => ({ date: requiredStartAfter(v.pred.end_date, v.lag, calendar), name: v.pred.name }))
      .reduce((best, x) => (!best || x.date > best.date ? x : best), null);
  }

  async function handleStartDateChange(task, value) {
    let finalValue = await resolveBusinessDayChoice(value, calendar);
    if (!finalValue) return;
    const earliest = earliestStartFor(task.id);
    if (earliest && finalValue < earliest.date) {
      await showAlert(`"${task.name}" depende de "${earliest.name}" e só pode começar no próximo dia útil depois do Término dela: ${formatDate(earliest.date)}.`, { title: 'Dependência' });
      finalValue = earliest.date;
    }
    const newEnd = computeEndDateWithCalendar(finalValue, task.duration_value, task.duration_unit, calendar, task.daily_hours_override);
    commitTaskDatesWithCascade(task.id, { start_date: finalValue, end_date: newEnd }, task.end_date);
  }

  function handleColorChange(task, color) {
    updateLocalTask(task.id, { color });
    persistTask(task.id, { color });
  }

  function handleEstimatedHoursChange(task, value) {
    updateLocalTask(task.id, { estimated_hours: value });
  }
  function handleEstimatedHoursBlur(task) {
    const value = Number(task.estimated_hours);
    if (!Number.isFinite(value) || value < 0) {
      showAlert('Informe um número de horas maior ou igual a zero.');
      load();
      return;
    }
    persistTask(task.id, { estimated_hours: value });
  }

  // Concluir = lança as horas da tarefa pra cada recurso alocado (feito
  // por gatilho no banco, em time_entries). Reabrir remove esses lançamentos.
  async function handleToggleCompleted(task) {
    const completing = !task.completed_at;
    if (completing && !(Number(task.estimated_hours) > 0)) {
      const proceed = await showConfirm(`"${task.name}" está com 0 horas — ninguém vai receber horas por ela. Concluir mesmo assim?`, { confirmLabel: 'Concluir' });
      if (!proceed) return;
    }
    if (!completing && !(await showConfirm(`Reabrir "${task.name}"? As horas lançadas por ela serão removidas até ela ser concluída de novo (lançamentos de meses já fechados não mudam).`, { confirmLabel: 'Reabrir' }))) return;
    const completed_at = completing ? new Date().toISOString() : null;
    updateLocalTask(task.id, { completed_at });
    await persistTask(task.id, { completed_at });
    showToast(completing ? 'Tarefa concluída — horas lançadas para os recursos' : 'Tarefa reaberta');
    onResourcesChanged?.();
  }

  function handleAssigneeChange(task, assigneeId) {
    updateLocalTask(task.id, { assignee_id: assigneeId });
    persistTask(task.id, { assignee_id: assigneeId });
  }

  function handleChecklistSaved() {
    setChecklistModalTask(null);
    load();
    onDataChanged?.();
    // checklist em 100% conclui a tarefa sozinha (gatilho no banco)
    onResourcesChanged?.();
  }

  function handleActualStartChange(task, value) {
    const newValue = value || null;
    if (newValue && task.actual_end_date && newValue > task.actual_end_date) {
      showAlert('A data real de início (' + formatDate(newValue) + ') não pode ser depois da data real de término já registrada (' + formatDate(task.actual_end_date) + ').');
      return;
    }
    updateLocalTask(task.id, { actual_start_date: newValue });
    persistTask(task.id, { actual_start_date: newValue });
  }
  function handleActualEndChange(task, value) {
    const newValue = value || null;
    if (newValue && task.actual_start_date && newValue < task.actual_start_date) {
      showAlert('A data real de término (' + formatDate(newValue) + ') não pode ser antes da data real de início já registrada (' + formatDate(task.actual_start_date) + ').');
      return;
    }
    updateLocalTask(task.id, { actual_end_date: newValue });
    persistTask(task.id, { actual_end_date: newValue });
  }

  async function indentTask(task) {
    updateLocalTask(task.id, { level: task.level + 1 });
    await persistTask(task.id, { level: task.level + 1 });
  }
  async function outdentTask(task) {
    if (task.level <= 0) return;
    updateLocalTask(task.id, { level: task.level - 1 });
    await persistTask(task.id, { level: task.level - 1 });
  }

  async function moveTask(task, direction) {
    const idx = tasks.findIndex(t => t.id === task.id);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= tasks.length) return;
    const other = tasks[swapIdx];
    const [r1, r2] = await Promise.all([
      supabase.from('schedule_tasks').update({ position: other.position }).eq('id', task.id),
      supabase.from('schedule_tasks').update({ position: task.position }).eq('id', other.id),
    ]);
    if (r1.error || r2.error) { showAlert('Erro ao reordenar: ' + (r1.error || r2.error).message); return; }
    load();
  }

  async function deleteTask(task) {
    const { error } = await supabase.from('schedule_tasks').update({ deleted_at: new Date().toISOString() }).eq('id', task.id);
    if (error) { showAlert('Erro ao excluir: ' + error.message); return; }
    showToast('Tarefa excluída', {
      actionLabel: 'Desfazer',
      onAction: async () => {
        await supabase.from('schedule_tasks').update({ deleted_at: null }).eq('id', task.id);
        load();
      },
    });
    load();
    onResourcesChanged?.();
  }

  function handlePredecessorsInputChange(taskId, text) {
    setPredecessorDrafts(prev => ({ ...prev, [taskId]: text }));
  }

  async function savePredecessors(task) {
    const text = predecessorDrafts[task.id];
    if (text === undefined) return;
    const { parsed, invalid } = parsePredecessorTokens(text);
    const validEntries = [];
    parsed.forEach(({ displayNumber, lag }) => {
      const id = taskIdByDisplayNumber[displayNumber];
      if (id && id !== task.id) validEntries.push({ id, lag });
      else invalid.push(String(displayNumber));
    });
    if (invalid.length) {
      showAlert('Predecessora(s) inválida(s): ' + invalid.join(', ') + '. Use o ID mostrado na primeira coluna, com atraso opcional (ex: 3+2 ou 3-1).');
    }

    const validIds = validEntries.map(e => e.id);

    // Item 3 (5 tópicos anteriores) — não deixa criar dependência circular.
    if (hasCircularDependency(task.id, validIds, dependencies)) {
      showAlert('Essa combinação criaria uma dependência circular (uma tarefa não pode depender, direta ou indiretamente, dela mesma). Nenhuma predecessora foi salva — ajuste os números e tente de novo.');
      setPredecessorDrafts(prev => {
        const next = { ...prev };
        delete next[task.id];
        return next;
      });
      return;
    }

    // Item 2 (5 tópicos anteriores) — agora considerando o atraso/antecedência
    // configurado em cada predecessora, não só o término dela.
    // Regra fixa: a tarefa só começa no próximo dia útil depois do Término
    // de cada predecessora (+ atraso). Se não respeita, move (com as
    // dependentes dela) e avisa — começar antes não é permitido.
    const latestRequired = validEntries
      .map(e => ({ pred: tasks.find(t => t.id === e.id), lag: e.lag }))
      .filter(v => v.pred)
      .map(v => requiredStartAfter(v.pred.end_date, v.lag, calendar))
      .reduce((max, d) => (max === null || d > max ? d : max), null);

    if (latestRequired && latestRequired > task.start_date && !task.completed_at) {
      const newEnd = computeEndDateWithCalendar(latestRequired, task.duration_value, task.duration_unit, calendar, task.daily_hours_override);
      await commitTaskDatesWithCascade(task.id, { start_date: latestRequired, end_date: newEnd }, task.end_date);
      showAlert(`"${task.name}" depende de uma tarefa que termina depois de ${formatDate(task.start_date)}, então passou a começar em ${formatDate(latestRequired)} (próximo dia útil depois do Término da predecessora).`, { title: 'Predecessora' });
    }

    const { error: depError } = await supabase.rpc('set_task_dependencies', {
      p_task_id: task.id,
      p_deps: validEntries.map(e => ({ predecessor_id: e.id, lag_days: e.lag })),
    });
    if (depError) showAlert('Erro ao salvar predecessoras: ' + depError.message);
    setPredecessorDrafts(prev => {
      const next = { ...prev };
      delete next[task.id];
      return next;
    });
    load();
  }

  function handleTaskCreated() {
    setNewTaskModalOpen(false);
    load();
    onResourcesChanged?.();
  }

  function handleExportPdf() {
    exportSchedulePdf(projectName, tasks, displayNumberByTaskId);
  }

  function handleResourcesSaved() {
    setResourcesModalTask(null);
    load();
    onResourcesChanged?.();
  }

  // Tarefas abertas fora das regras (dados antigos ou importados): início em
  // dia não útil, Término que não bate com a duração e o calendário, ou
  // início antes do fim de uma predecessora.
  const scheduleIssues = useMemo(() => {
    if (!calendar) return 0;
    const byId = new Map(tasks.map(t => [t.id, t]));
    return tasks.filter(t => {
      if (t.completed_at) return false;
      if (!isBusinessDay(t.start_date, calendar)) return true;
      if (computeEndDateWithCalendar(t.start_date, t.duration_value, t.duration_unit, calendar, t.daily_hours_override) !== t.end_date) return true;
      return dependencies.some(d => d.task_id === t.id && byId.get(d.predecessor_id)
        && t.start_date < requiredStartAfter(byId.get(d.predecessor_id).end_date, d.lag_days, calendar));
    }).length;
  }, [tasks, dependencies, calendar]);

  const [fixingSchedule, setFixingSchedule] = useState(false);
  async function fixSchedule() {
    setFixingSchedule(true);
    const { data, error } = await supabase.rpc('reschedule_project', { p_project: projectId });
    setFixingSchedule(false);
    if (error) { showAlert('Não foi possível corrigir o cronograma: ' + error.message); return; }
    showToast(`Cronograma corrigido: ${Number(data) || 0} tarefa(s) mudaram de data`);
    load();
    onResourcesChanged?.();
  }

  if (loading || !calendar) {
    return (
      <div>
        <div className="section-header"><h3>Cronograma</h3></div>
        <Spinner />
      </div>
    );
  }



  return (
    <div>
      <div className="section-header">
        <h3>Cronograma <HelpLink topic="cronograma" /></h3>
        <div className="section-header-buttons">
          <div className="view-mode-toggle">
            {['Dia', 'Semana', 'Mês'].map(mode => (
              <button
                key={mode}
                type="button"
                className={'secondary small' + (viewMode === mode ? ' active-toggle' : '')}
                onClick={() => setViewMode(mode)}
              >
                {mode}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={'secondary small' + (showActual ? ' active-toggle' : '')}
            onClick={() => setShowActual(v => !v)}
          >
            <BarChartIcon width={14} /> Datas reais
          </button>
          <button type="button" className="secondary small" onClick={() => setCalendarModalOpen(true)}><CalendarIcon width={14} /> Calendário</button>
          <button type="button" className="secondary small" onClick={handleExportPdf}><FileDownIcon width={14} /> Exportar PDF</button>
          <button className="primary small" data-tour="new-task" onClick={() => setNewTaskModalOpen(true)}>+ Nova Tarefa</button>
        </div>
      </div>

      {scheduleIssues > 0 && (
        <div className="schedule-issues" role="status">
          <span><strong>{scheduleIssues} tarefa{scheduleIssues > 1 ? 's' : ''} fora das regras</strong> — começa{scheduleIssues > 1 ? 'm' : ''} antes do fim de uma predecessora, em dia não útil ou com Término que não bate com o calendário.</span>
          <button type="button" className="primary small" onClick={fixSchedule} disabled={fixingSchedule}>{fixingSchedule ? 'Corrigindo…' : 'Corrigir cronograma'}</button>
        </div>
      )}

      {tasks.length === 0 ? (
        <EmptyState
          icon={<GanttIcon width={22} />}
          title="O cronograma está vazio"
          helpTopic="cronograma"
          action={<button className="primary small" onClick={() => setNewTaskModalOpen(true)}>Criar a primeira tarefa</button>}
        >
          Cada tarefa tem datas, horas e as pessoas que trabalham nela. Ao concluir, as horas vão para cada pessoa no projeto — e o Gantt se reorganiza sozinho quando uma data muda.
        </EmptyState>
      ) : (
        <div className="gantt-unified-wrap" ref={wrapRef}>
          <div className="gantt-unified-table-pane" style={{ width: tableWidth }}>
            <ScheduleTaskTable
              tasks={visibleTasks}
              displayNumberByTaskId={displayNumberByTaskId}
              hasChildrenByTaskId={hasChildrenByTaskId}
              collapsedIds={collapsedIds}
              onToggleCollapse={toggleCollapse}
              predecessorDrafts={predecessorDrafts}
              predecessorsTextByTaskId={predecessorsTextByTaskId}
              resourceSummaryByTaskId={resourceSummaryByTaskId}
              showActual={showActual}
              onNameChange={handleNameChange}
              onNameBlur={handleNameBlur}
              onDurationValueChange={handleDurationValueChange}
              onDurationValueBlur={handleDurationValueBlur}
              onDurationUnitChange={handleDurationUnitChange}
              onDailyHoursChange={handleDailyHoursChange}
              onStartDateChange={handleStartDateChange}
              onColorChange={handleColorChange}
              onEditChecklist={setChecklistModalTask}
              onAssigneeChange={handleAssigneeChange}
              onEstimatedHoursChange={handleEstimatedHoursChange}
              onEstimatedHoursBlur={handleEstimatedHoursBlur}
              onToggleCompleted={handleToggleCompleted}
              userOptions={userOptions}
              onEditResources={setResourcesModalTask}
              onActualStartChange={handleActualStartChange}
              onActualEndChange={handleActualEndChange}
              onIndent={indentTask}
              onOutdent={outdentTask}
              onMoveUp={t => moveTask(t, 'up')}
              onMoveDown={t => moveTask(t, 'down')}
              onDelete={deleteTask}
              onPredecessorsInputChange={handlePredecessorsInputChange}
              onPredecessorsBlur={savePredecessors}
            />
          </div>

          <div
            className="gantt-resize-handle"
            onPointerDown={handleDividerPointerDown}
            title="Arraste para redimensionar"
          >
            <span className="gantt-resize-handle-grip" />
          </div>

          <GanttChart
            tasks={visibleTasks}
            dependencies={dependencies}
            viewMode={viewMode}
            rangeStart={rangeStart}
            totalDays={totalDays}
            calendar={calendar}
            showActual={showActual}
          />
        </div>
      )}

      {newTaskModalOpen && (
        <ModalSuspense><NewScheduleTaskModal
          projectId={projectId}
          nextPosition={tasks.length ? Math.max(...tasks.map(t => t.position)) + 1 : 0}
          calendar={calendar}
          onClose={() => setNewTaskModalOpen(false)}
          onCreated={handleTaskCreated}
        /></ModalSuspense>
      )}

      {resourcesModalTask && (
        <ModalSuspense><TaskResourcesModal
          task={resourcesModalTask}
          onClose={() => setResourcesModalTask(null)}
          onSaved={handleResourcesSaved}
        /></ModalSuspense>
      )}

      {checklistModalTask && (
        <ModalSuspense><TaskChecklistModal
          task={checklistModalTask}
          onClose={() => setChecklistModalTask(null)}
          onSaved={handleChecklistSaved}
        /></ModalSuspense>
      )}

      {calendarModalOpen && (
        <ModalSuspense><HolidaySettingsModal
          onClose={() => setCalendarModalOpen(false)}
          onSaved={() => { refreshCalendar(); load(); }}
        /></ModalSuspense>
      )}
    </div>
  );
}