import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useToast } from '../Toast';
import ResourcePicker from '../ResourcePicker';
import AttachmentsField from '../AttachmentsField';
import { computeEndDateWithCalendar, resolveBusinessDayChoice, snapToNextBusinessDay } from '../../utils/businessDays';

const DURATION_UNITS = [
  { value: 'horas', label: 'Horas' },
  { value: 'dias', label: 'Dias' },
  { value: 'semanas', label: 'Semanas' },
];

export default function NewScheduleTaskModal({ projectId, nextPosition, calendar, onClose, onCreated }) {
  const showToast = useToast();
  const [name, setName] = useState('');
  const [requester, setRequester] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('normal');
  const [checklist, setChecklist] = useState([]);
  const [newChecklistItem, setNewChecklistItem] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [startDate, setStartDate] = useState(() => snapToNextBusinessDay(new Date().toISOString().slice(0, 10), calendar));
  const [durationValue, setDurationValue] = useState(1);
  const [durationUnit, setDurationUnit] = useState('dias');
  const [dailyHoursOverride, setDailyHoursOverride] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [userOptions, setUserOptions] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [saving, setSaving] = useState(false);

  function addChecklistItem() {
    const text = newChecklistItem.trim();
    if (!text) return;
    setChecklist(prev => [...prev, { id: Date.now().toString(36) + Math.random().toString(36).slice(2), text, done: false }]);
    setNewChecklistItem('');
  }
  function toggleChecklistItem(id) {
    setChecklist(prev => prev.map(item => (item.id === id ? { ...item, done: !item.done } : item)));
  }
  function removeChecklistItem(id) {
    setChecklist(prev => prev.filter(item => item.id !== id));
  }

  async function handleAddAttachment(file) {
    setUploadingAttachment(true);
    const ext = file.name.split('.').pop();
    const path = `tasks/${projectId}/${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from('attachments').upload(path, file);
    setUploadingAttachment(false);
    if (uploadError) { alert('Erro ao enviar arquivo: ' + uploadError.message); return; }
    const { data: urlData } = supabase.storage.from('attachments').getPublicUrl(path);
    setAttachments(prev => [...prev, { id: path, file_url: urlData.publicUrl, file_name: file.name }]);
  }
  function handleRemoveAttachment(att) {
    setAttachments(prev => prev.filter(a => a.id !== att.id));
  }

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
    const finalRequester = requester.trim();
    if (!finalRequester) { alert('Informe quem solicitou.'); return; }
    if (!assignments.length) { alert('Selecione ao menos um recurso.'); return; }

    setSaving(true);
    const endDate = computeEndDateWithCalendar(startDate, durationValue, durationUnit, calendar, dailyHoursOverride);

    const { data: task, error } = await supabase.from('schedule_tasks').insert({
      project_id: projectId, name: finalName, level: 0, position: nextPosition,
      duration_value: durationValue, duration_unit: durationUnit,
      start_date: startDate, end_date: endDate, assignee_id: assigneeId || null,
      daily_hours_override: durationUnit === 'horas' && dailyHoursOverride ? Number(dailyHoursOverride) : null,
      requester_name: finalRequester, description: description.trim(), priority, checklist,
    }).select().single();
    if (error) { setSaving(false); alert('Erro ao criar tarefa: ' + error.message); return; }

    const rows = assignments.map(a => ({ task_id: task.id, resource_id: a.resource_id }));
    const { error: resError } = await supabase.from('schedule_task_resources').insert(rows);
    if (resError) { setSaving(false); alert('Tarefa criada, mas houve um erro ao salvar os recursos: ' + resError.message); }

    // O card em Tarefas já nasceu sozinho (gatilho no banco) com esses
    // mesmos dados — só falta ligar os anexos a ele, já que anexo é uma
    // tabela à parte e precisa do id do card, que só existe agora.
    if (attachments.length) {
      const { data: linkedCard } = await supabase.from('versions').select('id').eq('schedule_task_id', task.id).single();
      if (linkedCard) {
        const attRows = attachments.map(a => ({ project_id: projectId, version_id: linkedCard.id, file_url: a.file_url, file_name: a.file_name }));
        const { error: attError } = await supabase.from('attachments').insert(attRows);
        if (attError) alert('Tarefa criada, mas houve um erro ao salvar os anexos: ' + attError.message);
      }
    }

    setSaving(false);
    showToast('Tarefa criada');
    onCreated();
  }

  return (
    <div className="overlay">
      <div className="modal wide">
        <h3>Nova tarefa</h3>
        <label>Nome da tarefa</label>
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Nome da tarefa" />

        <div className="row">
          <div>
            <label>Quem solicitou</label>
            <input value={requester} onChange={e => setRequester(e.target.value)} placeholder="Quem pediu essa tarefa" />
          </div>
          <div>
            <label>Prioridade</label>
            <select value={priority} onChange={e => setPriority(e.target.value)}>
              <option value="normal">Normal</option>
              <option value="urgente">Urgente</option>
            </select>
          </div>
        </div>

        <label>Descrição (opcional)</label>
        <textarea rows={3} value={description} onChange={e => setDescription(e.target.value)} placeholder="Detalhes da tarefa..." />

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
        />

        <label>Checklist (opcional)</label>
        {checklist.length > 0 && (
          <div className="version-checklist">
            {checklist.map(item => (
              <div key={item.id} className="version-checklist-item">
                <input type="checkbox" checked={item.done} onChange={() => toggleChecklistItem(item.id)} />
                <span className={item.done ? 'version-checklist-text done' : 'version-checklist-text'}>{item.text}</span>
                <button type="button" className="version-checklist-remove" onClick={() => removeChecklistItem(item.id)} title="Remover item">×</button>
              </div>
            ))}
          </div>
        )}
        <div className="version-checklist-add-row">
          <input
            type="text"
            placeholder="Novo item da checklist"
            value={newChecklistItem}
            onChange={e => setNewChecklistItem(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addChecklistItem(); } }}
          />
          <button type="button" className="secondary small" onClick={addChecklistItem}>+ Item</button>
        </div>

        <AttachmentsField
          attachments={attachments}
          uploading={uploadingAttachment}
          onAdd={handleAddAttachment}
          onRemove={handleRemoveAttachment}
        />

        <div className="actions">
          <button className="secondary" onClick={onClose}>Cancelar</button>
          <button className="primary" disabled={saving} onClick={handleCreate}>{saving ? 'Criando...' : 'Criar tarefa'}</button>
        </div>
      </div>
    </div>
  );
}