import { useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { ACTIVITY_LABELS, ACTIVITY_TAG_LABEL, UNASSIGNED_COLUMN_NAME, COMPLEXITY_OPTIONS } from '../../constants';
import { useToast } from '../Toast';
import AttachmentsField from '../AttachmentsField';
import ParticipantsField from '../ParticipantsField';

function parseParticipants(personName) {
  if (!personName) return [];
  return personName.split(',').map(p => p.trim()).filter(Boolean);
}

export default function ActivityModal({ projectId, activity, onClose, onSaved, onDataChanged, onTaskCreatedElsewhere }) {
  const showToast = useToast();
  const isEditing = Boolean(activity);
  const [type, setType] = useState(activity?.type || 'reuniao');
  const [personName, setPersonName] = useState(activity?.type && activity.type !== 'reuniao' ? (activity.person_name || '') : '');
  const [participants, setParticipants] = useState(() =>
    !activity || activity.type === 'reuniao' ? parseParticipants(activity?.person_name) : []
  );
  const [date, setDate] = useState(activity?.activity_date || '');
  const [description, setDescription] = useState(activity?.description || '');
  const [status, setStatus] = useState(activity?.status || 'pendente');
  const [title, setTitle] = useState(activity?.title || '');
  const [complexity, setComplexity] = useState(activity?.complexity || 'media');
  const [priority, setPriority] = useState(activity?.priority || 'normal');
  const [attachments, setAttachments] = useState(activity?.attachments || []);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  function handleTypeChange(newType) {
    setType(newType);
    if (newType === 'correcao') setPriority('urgente');
    else if (newType === 'melhoria') setPriority('normal');
  }

  async function handleAddAttachment(file) {
    setUploadingAttachment(true);
    const ext = file.name.split('.').pop();
    const path = `activities/${projectId}/${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from('attachments').upload(path, file);
    if (uploadError) { setUploadingAttachment(false); showToast('Erro ao enviar arquivo: ' + uploadError.message, { variant: 'error' }); return; }
    const { data: urlData } = supabase.storage.from('attachments').getPublicUrl(path);

    if (isEditing) {
      const { data, error } = await supabase.from('attachments')
        .insert({ project_id: projectId, activity_id: activity.id, file_url: urlData.publicUrl, file_name: file.name })
        .select().single();
      setUploadingAttachment(false);
      if (error) { showToast('Erro ao salvar anexo: ' + error.message, { variant: 'error' }); return; }
      setAttachments(prev => [...prev, data]);
    } else {
      setUploadingAttachment(false);
      setAttachments(prev => [...prev, {
        id: 'temp-' + Date.now() + '-' + Math.random().toString(36).slice(2),
        file_url: urlData.publicUrl,
        file_name: file.name,
      }]);
    }
  }

  async function handleRemoveAttachment(att) {
    if (isEditing) {
      const { error } = await supabase.from('attachments').delete().eq('id', att.id);
      if (error) { showToast('Erro ao remover anexo: ' + error.message, { variant: 'error' }); return; }
    }
    setAttachments(prev => prev.filter(a => a.id !== att.id));
  }

  async function getOrCreateUnassignedColumnId() {
    const { data: existing, error: fetchError } = await supabase
      .from('kanban_columns').select('*').eq('project_id', projectId).is('deleted_at', null);
    if (fetchError) { showToast('Erro ao buscar colunas: ' + fetchError.message, { variant: 'error' }); return null; }

    const found = existing.find(c => c.name.trim().toLowerCase() === UNASSIGNED_COLUMN_NAME.toLowerCase());
    if (found) return found.id;

    const minPos = existing.length ? Math.min(...existing.map(c => c.position)) : 0;
    const { data, error } = await supabase
      .from('kanban_columns')
      .insert({ project_id: projectId, name: UNASSIGNED_COLUMN_NAME, position: minPos - 1, is_indicator: true })
      .select().single();
    if (error) { showToast('Erro ao criar coluna "Não atribuídos": ' + error.message, { variant: 'error' }); return null; }
    return data.id;
  }

  async function createTaskFromActivity(payloadActivity, attachmentsList) {
    const columnId = await getOrCreateUnassignedColumnId();
    if (!columnId) return;

    const { data: existingCards } = await supabase
      .from('versions').select('position').eq('column_id', columnId).is('deleted_at', null)
      .order('position', { ascending: false }).limit(1);
    const nextPosition = existingCards && existingCards.length ? (existingCards[0].position ?? -1) + 1 : 0;

    const { data: newVersion, error } = await supabase.from('versions').insert({
      project_id: projectId,
      column_id: columnId,
      title: payloadActivity.title || ACTIVITY_TAG_LABEL[payloadActivity.type],
      requester_name: payloadActivity.person_name,
      change_date: payloadActivity.activity_date,
      description: payloadActivity.description,
      position: nextPosition,
      priority: payloadActivity.priority || (payloadActivity.type === 'correcao' ? 'urgente' : 'normal'),
      complexity: payloadActivity.complexity || 'media',
    }).select().single();
    if (error) { showToast('Erro ao criar tarefa a partir da solicitação: ' + error.message, { variant: 'error' }); return; }

    if (attachmentsList && attachmentsList.length) {
      const rows = attachmentsList.map(a => ({ project_id: projectId, version_id: newVersion.id, file_url: a.file_url, file_name: a.file_name }));
      const { error: attError } = await supabase.from('attachments').insert(rows);
      if (attError) showToast('Tarefa criada, mas houve um erro ao copiar os anexos: ' + attError.message, { variant: 'error' });
    }

    onDataChanged?.();
    onTaskCreatedElsewhere?.();
  }

  async function handleSave() {
    const finalPersonName = type === 'reuniao'
      ? participants.map(p => p.trim()).filter(Boolean).join(', ')
      : personName.trim();
    const activity_date = date || new Date().toISOString().slice(0, 10);
    const desc = description.trim();
    const finalTitle = title.trim();

    if (!finalPersonName || !desc) {
      showToast(type === 'reuniao' ? 'Adicione ao menos um participante e preencha a descrição.' : 'Preencha o nome e a descrição.', { variant: 'error' });
      return;
    }
    if (type !== 'reuniao' && !finalTitle) { showToast('Informe um título.', { variant: 'error' }); return; }

    const payload = {
      type,
      person_name: finalPersonName,
      activity_date,
      description: desc,
      status: type === 'reuniao' ? null : status,
      title: type === 'reuniao' ? null : finalTitle,
      complexity: type === 'reuniao' ? null : complexity,
      priority: type === 'reuniao' ? null : priority,
    };

    let result;
    if (isEditing) {
      result = await supabase.from('activities').update(payload).eq('id', activity.id);
    } else {
      result = await supabase.from('activities').insert({ ...payload, project_id: projectId }).select().single();
    }
    if (result.error) { showToast('Erro ao salvar atividade: ' + result.error.message, { variant: 'error' }); return; }

    if (!isEditing && attachments.length) {
      const rows = attachments.map(a => ({ project_id: projectId, activity_id: result.data.id, file_url: a.file_url, file_name: a.file_name }));
      const { error: attError } = await supabase.from('attachments').insert(rows);
      if (attError) showToast('Atividade salva, mas houve um erro ao salvar os anexos: ' + attError.message, { variant: 'error' });
    }

    const shouldGoToTasks = !isEditing && type !== 'reuniao';
    if (shouldGoToTasks) {
      await createTaskFromActivity(payload, attachments);
      showToast('Atividade salva e tarefa criada em "Não atribuídos"');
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
            <label>{ACTIVITY_LABELS.reuniao.person}</label>
            <ParticipantsField participants={participants} onChange={setParticipants} />
            <label>Data</label>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} />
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