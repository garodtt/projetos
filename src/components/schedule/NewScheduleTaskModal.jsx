import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useToast } from '../Toast';
import ResourcePicker from '../ResourcePicker';
import { computeEndDateWithCalendar, resolveBusinessDayChoice, snapToNextBusinessDay } from '../../utils/businessDays';
import { findConflictsForAssignment } from '../../utils/resources';

const DURATION_UNITS = [
  { value: 'horas', label: 'Horas' },
  { value: 'dias', label: 'Dias' },
  { value: 'semanas', label: 'Semanas' },
];

function buildConflictLines(allConflicts) {
  const grouped = {};
  allConflicts.forEach(c => {
    if (!grouped[c.resourceName]) grouped[c.resourceName] = { total: c.total, capacity: c.capacity, items: [] };
    grouped[c.resourceName].items.push(`${c.projectName} / ${c.taskName} (${c.existingHours}h)`);
  });
  return Object.entries(grouped).map(([name, g]) => `${name}: ${g.items.join(', ')} + esta nova = ${g.total}h de ${g.capacity}h`);
}

export default function NewScheduleTaskModal({ projectId, nextPosition, calendar, onClose, onCreated }) {
  const showToast = useToast();
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState(() => snapToNextBusinessDay(new Date().toISOString().slice(0, 10), calendar));
  const [durationValue, setDurationValue] = useState(1);
  const [durationUnit, setDurationUnit] = useState('dias');
  const [dailyHoursOverride, setDailyHoursOverride] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [userOptions, setUserOptions] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase.rpc('assignable_users_for_project', { p_project_id: projectId }).then(({ data, error }) => {
      if (error) { console.error(error); return; }
      setUserOptions(data || []);
    });
  }, [projectId]);

  function handleStartDateChange(value) {
    setStartDate(resolveBusinessDayChoice(value, calendar));
  }

  async function handleCreate() {
    const finalName = name.trim() || 'Nova tarefa';
    if (!assignments.length) { alert('Selecione ao menos um recurso.'); return; }

    setSaving(true);
    const endDate = computeEndDateWithCalendar(startDate, durationValue, durationUnit, calendar, dailyHoursOverride);
    const conflictChecks = await Promise.all(
      assignments.map(a => findConflictsForAssignment(a.resource_id, startDate, endDate, a.hours_per_day, null))
    );
    const allConflicts = conflictChecks.flat();
    if (allConflicts.length) {
      const lines = buildConflictLines(allConflicts);
      const proceed = confirm('Aviso de conflito de recurso:\n\n' + lines.join('\n') + '\n\nCriar tarefa mesmo assim?');
      if (!proceed) { setSaving(false); return; }
    }

    const { data: task, error } = await supabase.from('schedule_tasks').insert({
      project_id: projectId, name: finalName, level: 0, position: nextPosition,
      duration_value: durationValue, duration_unit: durationUnit,
      start_date: startDate, end_date: endDate, assignee_id: assigneeId || null,
      daily_hours_override: durationUnit === 'horas' && dailyHoursOverride ? Number(dailyHoursOverride) : null,
    }).select().single();
    if (error) { setSaving(false); alert('Erro ao criar tarefa: ' + error.message); return; }

    const rows = assignments.map(a => ({ task_id: task.id, resource_id: a.resource_id, hours_per_day: a.hours_per_day }));
    const { error: resError } = await supabase.from('schedule_task_resources').insert(rows);
    if (resError) { setSaving(false); alert('Tarefa criada, mas houve um erro ao salvar os recursos: ' + resError.message); }

    setSaving(false);
    showToast('Tarefa criada');
    onCreated();
  }

  return (
    <div className="overlay">
      <div className="modal">
        <h3>Nova tarefa</h3>
        <label>Nome da tarefa</label>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Nome da tarefa" />
        <div className="row">
          <div>
            <label>Início</label>
            <input type="date" value={startDate} onChange={e => handleStartDateChange(e.target.value)} />
          </div>
          <div>
            <label>Duração</label>
            <div className="schedule-duration-cell">
              <input type="number" min="0" step="0.5" value={durationValue} onChange={e => setDurationValue(e.target.value)} />
              <select value={durationUnit} onChange={e => setDurationUnit(e.target.value)}>
                {DURATION_UNITS.map(u => <option key={u.value} value={u.value}>{u.label}</option>)}
              </select>
            </div>
          </div>
        </div>
        {durationUnit === 'horas' && (
          <>
            <label>Horas/dia dedicadas a esta tarefa (opcional)</label>
            <input
              type="number" min="0.5" step="0.5"
              value={dailyHoursOverride}
              onChange={e => setDailyHoursOverride(e.target.value)}
              placeholder={'Padrão do Calendário (' + (calendar?.settings?.daily_working_hours || 8) + 'h)'}
            />
          </>
        )}
        <label>Responsável (opcional)</label>
        <select value={assigneeId} onChange={e => setAssigneeId(e.target.value)}>
          <option value="">Sem responsável definido</option>
          {userOptions.map(u => <option key={u.id} value={u.id}>{u.email}</option>)}
        </select>

        <label>Recursos (obrigatório)</label>
        <ResourcePicker
          assignments={assignments}
          onChange={setAssignments}
          minRequired={0}
          taskDurationUnit={durationUnit}
          taskDurationValue={durationValue}
        />

        <div className="actions">
          <button className="secondary" onClick={onClose}>Cancelar</button>
          <button className="primary" disabled={saving} onClick={handleCreate}>{saving ? 'Criando...' : 'Criar tarefa'}</button>
        </div>
      </div>
    </div>
  );
}