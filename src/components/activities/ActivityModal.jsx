import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { ACTIVITY_LABELS, ACTIVITY_TAG_LABEL, COMPLEXITY_OPTIONS } from '../../constants';
import { useToast } from '../Toast';
import AttachmentsField from '../AttachmentsField';
import ParticipantsField from '../ParticipantsField';
import ResourcePicker, { assignmentFromResource } from '../ResourcePicker';
import { formatHours } from '../../utils/resources';
import { todayLocal } from '../../utils/format';
import { uploadProjectFile } from '../../utils/storage';

function parseParticipants(personName) {
  if (!personName) return [];
  return personName.split(',').map(p => p.trim()).filter(Boolean);
}

function splitDuration(hours) {
  const total = Math.round((Number(hours) || 0) * 60);
  return { h: total ? String(Math.floor(total / 60)) : '', m: total ? String(total % 60) : '' };
}

export default function ActivityModal({ projectId, activity, currentUserId, onClose, onSaved, onDataChanged, onTaskCreatedElsewhere }) {
  const showToast = useToast();
  const isEditing = Boolean(activity);
  const [type, setType] = useState(activity?.type || 'reuniao');
  const [personName, setPersonName] = useState(activity?.type && activity.type !== 'reuniao' ? (activity.person_name || '') : '');
  // Reunião tem dois tipos de participante: pessoas da empresa (recursos —
  // recebem a duração da reunião como horas no projeto) e externos
  // (cliente, fornecedor — só ficam registrados pelo nome).
  const [participants, setParticipants] = useState(() =>
    !activity || activity.type === 'reuniao' ? parseParticipants(activity?.person_name) : []
  );
  const [internalParticipants, setInternalParticipants] = useState([]);
  const [participantsLoading, setParticipantsLoading] = useState(true);
  const [durationH, setDurationH] = useState(() => splitDuration(activity?.duration_hours).h);
  const [durationM, setDurationM] = useState(() => splitDuration(activity?.duration_hours).m);
  const [date, setDate] = useState(activity?.activity_date || '');
  const [description, setDescription] = useState(activity?.description || '');
  const [status, setStatus] = useState(activity?.status || 'pendente');
  const [title, setTitle] = useState(activity?.title || '');
  const [complexity, setComplexity] = useState(activity?.complexity || 'media');
  const [priority, setPriority] = useState(activity?.priority || 'normal');
  const [attachments, setAttachments] = useState(activity?.attachments || []);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  // Editando: carrega os participantes internos e tira os nomes deles da
  // lista de externos (person_name guarda todos juntos, pra exibição/PDF).
  // Nova reunião: já entra com o recurso de quem está logado, se houver.
  useEffect(() => {
    let cancelled = false;
    async function loadParticipants() {
      if (isEditing && activity.type === 'reuniao') {
        const { data } = await supabase
          .from('activity_participants').select('resource_id, resources(id, name, work_areas(name))').eq('activity_id', activity.id);
        if (cancelled) return;
        const internal = (data || []).filter(p => p.resources).map(p => assignmentFromResource(p.resources));
        const internalNames = new Set(internal.map(p => p.resource_name.toLowerCase()));
        setInternalParticipants(internal);
        setParticipants(prev => prev.filter(name => !internalNames.has(name.toLowerCase())));
      } else if (!isEditing && currentUserId) {
        const { data } = await supabase
          .from('resources').select('id, name, work_areas(name)').eq('user_id', currentUserId).is('deleted_at', null).maybeSingle();
        if (cancelled) return;
        if (data) setInternalParticipants([assignmentFromResource(data)]);
      }
      if (!cancelled) setParticipantsLoading(false);
    }
    loadParticipants();
    return () => { cancelled = true; };
  }, [isEditing, activity?.id, activity?.type, currentUserId]);

  const durationHours = (Number(durationH) || 0) + (Number(durationM) || 0) / 60;

  function handleTypeChange(newType) {
    setType(newType);
    if (newType === 'correcao') setPriority('urgente');
    else if (newType === 'melhoria') setPriority('normal');
  }

  async function handleAddAttachment(file) {
    setUploadingAttachment(true);
    let uploaded;
    try { uploaded = await uploadProjectFile('activities', projectId, file); }
    catch (uploadError) { setUploadingAttachment(false); showToast('Erro ao enviar arquivo: ' + uploadError.message, { variant: 'error' }); return; }

    if (isEditing) {
      const { data, error } = await supabase.from('attachments')
        .insert({ project_id: projectId, activity_id: activity.id, file_url: uploaded.file_url, file_name: uploaded.file_name })
        .select().single();
      setUploadingAttachment(false);
      if (error) { showToast('Erro ao salvar anexo: ' + error.message, { variant: 'error' }); return; }
      setAttachments(prev => [...prev, data]);
    } else {
      setUploadingAttachment(false);
      setAttachments(prev => [...prev, { id: 'temp-' + Date.now() + '-' + Math.random().toString(36).slice(2), ...uploaded }]);
    }
  }

  async function handleRemoveAttachment(att) {
    if (isEditing) {
      const { error } = await supabase.from('attachments').delete().eq('id', att.id);
      if (error) { showToast('Erro ao remover anexo: ' + error.message, { variant: 'error' }); return; }
    }
    setAttachments(prev => prev.filter(a => a.id !== att.id));
  }

  async function handleSave() {
    const finalPersonName = type === 'reuniao'
      ? [...internalParticipants.map(p => p.resource_name), ...participants.map(p => p.trim())].filter(Boolean).join(', ')
      : personName.trim();
    const activity_date = date || todayLocal();
    const desc = description.trim();
    const finalTitle = title.trim();

    if (!finalPersonName || !desc) {
      showToast(type === 'reuniao' ? 'Adicione ao menos um participante e preencha a descrição.' : 'Preencha o nome e a descrição.', { variant: 'error' });
      return;
    }
    if (type !== 'reuniao' && !finalTitle) { showToast('Informe um título.', { variant: 'error' }); return; }
    if (type === 'reuniao' && !(durationHours > 0)) {
      showToast('Informe a duração da reunião — ela entra nas horas de projeto de cada participante da empresa.', { variant: 'error' });
      return;
    }

    const payload = {
      type,
      person_name: finalPersonName,
      activity_date,
      description: desc,
      status: type === 'reuniao' ? null : status,
      title: type === 'reuniao' ? null : finalTitle,
      complexity: type === 'reuniao' ? null : complexity,
      priority: type === 'reuniao' ? null : priority,
      duration_hours: type === 'reuniao' ? Math.round(durationHours * 100) / 100 : null,
    };

    // Atividade + participantes + anexos + card no Kanban (melhoria/correção
    // nova) numa única transação no banco (save_activity).
    const { error } = await supabase.rpc('save_activity', {
      p_activity_id: isEditing ? activity.id : null,
      p_project_id: projectId,
      p_data: payload,
      p_participants: type === 'reuniao' ? internalParticipants.map(p => p.resource_id) : [],
      p_attachments: isEditing ? [] : attachments.map(a => ({ file_url: a.file_url, file_name: a.file_name })),
    });
    if (error) { showToast('Erro ao salvar atividade: ' + error.message, { variant: 'error' }); return; }

    const shouldGoToTasks = !isEditing && type !== 'reuniao';
    if (shouldGoToTasks) {
      onDataChanged?.();
      onTaskCreatedElsewhere?.();
      showToast('Atividade salva e tarefa criada em "Não atribuídos"');
    } else if (type === 'reuniao' && internalParticipants.length) {
      showToast(`Reunião salva — ${formatHours(durationHours)} lançadas para ${internalParticipants.length} ${internalParticipants.length === 1 ? 'pessoa' : 'pessoas'}`);
    } else {
      showToast(isEditing ? 'Atividade atualizada' : 'Atividade salva');
    }
    onSaved(shouldGoToTasks);
  }

  async function handleDelete() {
    if (!isEditing) return;
    const { error } = await supabase.from('activities').update({ deleted_at: new Date().toISOString() }).eq('id', activity.id);
    if (error) { showToast('Erro ao excluir atividade: ' + error.message, { variant: 'error' }); return; }
    showToast('Atividade excluída', {
      actionLabel: 'Desfazer',
      onAction: async () => {
        await supabase.from('activities').update({ deleted_at: null }).eq('id', activity.id);
        onSaved(false);
      },
    });
    onSaved(false);
  }

  return (
    <div className="overlay">
      <div className="modal">
        <h3>{isEditing ? 'Editar atividade' : 'Nova atividade'}</h3>
        <div className="type-toggle">
          {['reuniao', 'melhoria', 'correcao'].map(t => (
            <button
              key={t}
              type="button"
              className={'type-btn' + (type === t ? ' active' : '')}
              onClick={() => handleTypeChange(t)}
            >
              {ACTIVITY_TAG_LABEL[t]}
            </button>
          ))}
        </div>

        {type !== 'reuniao' && (
          <>
            <label>Título</label>
            <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Título da solicitação" />
          </>
        )}

        {type === 'reuniao' ? (
          <>
            <label>Participantes da empresa <small className="label-hint">(recebem a duração como horas no projeto)</small></label>
            {participantsLoading ? <p className="field-hint">Carregando...</p> : (
              <ResourcePicker projectId={projectId} assignments={internalParticipants} onChange={setInternalParticipants} minRequired={0} />
            )}
            <label>Participantes externos <small className="label-hint">(cliente, fornecedor — não recebem horas)</small></label>
            <ParticipantsField participants={participants} onChange={setParticipants} />
            <div className="row">
              <div>
                <label>Data</label>
                <input type="date" value={date} onChange={e => setDate(e.target.value)} />
              </div>
              <div>
                <label>Duração (obrigatório)</label>
                <div className="duration-hm">
                  <input type="number" min="0" step="1" value={durationH} onChange={e => setDurationH(e.target.value)} placeholder="0" aria-label="Horas" />
                  <span>h</span>
                  <select value={durationM || '0'} onChange={e => setDurationM(e.target.value)} aria-label="Minutos">
                    {['0', '15', '30', '45'].includes(durationM || '0') ? null : <option value={durationM}>{durationM}</option>}
                    <option value="0">00</option>
                    <option value="15">15</option>
                    <option value="30">30</option>
                    <option value="45">45</option>
                  </select>
                  <span>min</span>
                </div>
              </div>
            </div>
            {internalParticipants.length > 0 && durationHours > 0 && (
              <p className="field-hint">
                Ao salvar: {formatHours(durationHours)} no projeto para {internalParticipants.map(p => p.resource_name + (p.area_name ? ' (' + p.area_name + ')' : '')).join(', ')}.
              </p>
            )}
          </>
        ) : (
          <div className="row">
            <div>
              <label>{ACTIVITY_LABELS[type].person}</label>
              <input value={personName} onChange={e => setPersonName(e.target.value)} placeholder="Nome" />
            </div>
            <div>
              <label>Data</label>
              <input type="date" value={date} onChange={e => setDate(e.target.value)} />
            </div>
          </div>
        )}

        {type !== 'reuniao' && (
          <div className="row">
            <div>
              <label>Complexidade</label>
              <select value={complexity} onChange={e => setComplexity(e.target.value)}>
                {COMPLEXITY_OPTIONS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label>Prioridade</label>
              <select value={priority} onChange={e => setPriority(e.target.value)}>
                <option value="normal">Normal</option>
                <option value="urgente">Urgente</option>
              </select>
            </div>
          </div>
        )}

        {type !== 'reuniao' && (
          <div>
            <label>Status</label>
            <select value={status} onChange={e => setStatus(e.target.value)}>
              <option value="pendente">Pendente</option>
              <option value="em_andamento">Em andamento</option>
              <option value="concluido">Concluído</option>
            </select>
          </div>
        )}

        <label>{ACTIVITY_LABELS[type].desc}</label>
        <textarea rows={3} value={description} onChange={e => setDescription(e.target.value)} />

        <AttachmentsField
          attachments={attachments}
          uploading={uploadingAttachment}
          onAdd={handleAddAttachment}
          onRemove={handleRemoveAttachment}
        />

        <div className="actions">
          <button className="secondary" onClick={onClose}>Cancelar</button>
          {isEditing && <button className="danger push-left" onClick={handleDelete}>Excluir</button>}
          <button className="primary" onClick={handleSave}>Salvar</button>
        </div>
      </div>
    </div>
  );
}