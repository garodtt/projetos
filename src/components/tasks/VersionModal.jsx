import { useState, useEffect } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useToast } from '../Toast';
import AttachmentsField from '../AttachmentsField';
import { COMPLEXITY_OPTIONS } from '../../constants';
import { registerVersionColumnArrival } from '../../utils/versioning';
import { useModalShortcuts } from '../../hooks/useModalShortcuts';

export default function VersionModal({ projectId, columnId, version, nextPosition, isVersionColumn, onClose, onSaved }) {
  const showToast = useToast();
  const isEditing = Boolean(version);
  const [title, setTitle] = useState(version?.title || '');
  const [requester, setRequester] = useState(version?.requester_name || '');
  const [assigneeId, setAssigneeId] = useState(version?.assignee_id || '');
  const [userOptions, setUserOptions] = useState([]);
  const [date, setDate] = useState(version?.change_date || '');
  const [dueDate, setDueDate] = useState(version?.due_date || '');
  const [description, setDescription] = useState(version?.description || '');
  const [priority, setPriority] = useState(version?.priority || 'normal');
  const [complexity, setComplexity] = useState(version?.complexity || 'media');
  const [checklist, setChecklist] = useState(version?.checklist || []);
  const [newChecklistItem, setNewChecklistItem] = useState('');
  const [attachments, setAttachments] = useState(version?.attachments || []);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [stampEmails, setStampEmails] = useState({});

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

  useModalShortcuts(onClose, handleSave);

  useEffect(() => {
    supabase.rpc('assignable_users_for_project', { p_project_id: projectId }).then(({ data, error }) => {
      if (error) { console.error(error); return; }
      setUserOptions(data || []);
    });
  }, [projectId]);

  useEffect(() => {
    if (!isEditing) return;
    const ids = [version.created_by, version.updated_by].filter(Boolean);
    if (!ids.length) return;
    supabase.from('user_profiles').select('id, email').in('id', ids).then(({ data }) => {
      const map = {};
      (data || []).forEach(p => { map[p.id] = p.email; });
      setStampEmails(map);
    });
  }, [isEditing, version]);

  async function handleAddAttachment(file) {
    setUploadingAttachment(true);
    const ext = file.name.split('.').pop();
    const path = `tasks/${projectId}/${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from('attachments').upload(path, file);
    if (uploadError) { setUploadingAttachment(false); alert('Erro ao enviar arquivo: ' + uploadError.message); return; }
    const { data: urlData } = supabase.storage.from('attachments').getPublicUrl(path);

    if (isEditing) {
      const { data, error } = await supabase.from('attachments')
        .insert({ project_id: projectId, version_id: version.id, file_url: urlData.publicUrl, file_name: file.name })
        .select().single();
      setUploadingAttachment(false);
      if (error) { alert('Erro ao salvar anexo: ' + error.message); return; }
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
      if (error) { alert('Erro ao remover anexo: ' + error.message); return; }
    }
    setAttachments(prev => prev.filter(a => a.id !== att.id));
  }

  async function handleSave() {
    const finalTitle = title.trim();
    const requester_name = requester.trim();
    const selectedUser = userOptions.find(u => u.id === assigneeId);
    const change_date = date || new Date().toISOString().slice(0, 10);
    const desc = description.trim();
    if (!finalTitle || !requester_name) { alert('Preencha o título e quem solicitou.'); return; }

    const payload = {
      title: finalTitle,
      requester_name,
      assignee_id: assigneeId || null,
      assignee_name: selectedUser?.email || null,
      change_date,
      due_date: dueDate || null,
      description: desc,
      priority,
      complexity,
      checklist,
      progress_percent: checklist.length ? Math.round(100 * checklist.filter(i => i.done).length / checklist.length) : 0,
    };
    let result;
    if (isEditing) {
      result = await supabase.from('versions').update(payload).eq('id', version.id);
    } else {
      result = await supabase.from('versions').insert({ ...payload, project_id: projectId, column_id: columnId, position: nextPosition ?? 0 }).select().single();
    }
    if (result.error) { alert('Erro ao salvar item: ' + result.error.message); return; }

    if (!isEditing && attachments.length) {
      const rows = attachments.map(a => ({ project_id: projectId, version_id: result.data.id, file_url: a.file_url, file_name: a.file_name }));
      const { error: attError } = await supabase.from('attachments').insert(rows);
      if (attError) alert('Item salvo, mas houve um erro ao salvar os anexos: ' + attError.message);
    }

    if (!isEditing && isVersionColumn && result.data) {
      await registerVersionColumnArrival(projectId, complexity, result.data.id, result.data.title);
    }

    showToast(isEditing ? 'Item atualizado' : 'Item criado');
    onSaved();
  }

  async function handleDelete() {
    if (!isEditing) return;
    const { error } = await supabase.from('versions').update({ deleted_at: new Date().toISOString() }).eq('id', version.id);
    if (error) { alert('Erro ao excluir item: ' + error.message); return; }
    showToast('Item excluído', {
      actionLabel: 'Desfazer',
      onAction: async () => {
        await supabase.from('versions').update({ deleted_at: null }).eq('id', version.id);
        onSaved();
      },
    });
    onSaved();
  }

  return (
    <div className="overlay">
      <div className="modal">
        <h3>{isEditing ? 'Editar item' : 'Novo item'}</h3>
        {isEditing && (version.created_by || version.updated_by) && (
          <p className="stamp-info">
            {version.created_by && <>Criado por {stampEmails[version.created_by] || '—'}. </>}
            {version.updated_by && <>Última alteração por {stampEmails[version.updated_by] || '—'}.</>}
          </p>
        )}
        <label>Título</label>
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Título da tarefa" />
        <div className="row">
          <div>
            <label>Quem solicitou</label>
            <input value={requester} onChange={e => setRequester(e.target.value)} placeholder="Nome" />
          </div>
          <div>
            <label>Responsável</label>
            <select value={assigneeId} onChange={e => setAssigneeId(e.target.value)}>
              <option value="">Ninguém definido</option>
              {userOptions.map(u => <option key={u.id} value={u.id}>{u.email}</option>)}
            </select>
            {!assigneeId && version?.assignee_name && (
              <p className="version-column-hint">Responsável anterior (texto livre, sem conta vinculada): {version.assignee_name}</p>
            )}
          </div>
        </div>
        <div className="row">
          <div>
            <label>Data da alteração</label>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} />
          </div>
          <div>
            <label>Prazo (opcional){version?.schedule_task_id && ' — vem do Cronograma'}</label>
            {version?.schedule_task_id ? (
              <input type="date" value={dueDate} disabled title="Esse card veio do Cronograma — o prazo é o término da tarefa lá, não dá pra editar aqui" />
            ) : (
              <input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} />
            )}
          </div>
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
        <label>Descrição</label>
        <textarea rows={3} value={description} onChange={e => setDescription(e.target.value)} placeholder="O que foi alterado..." />

        <label>
          Checklist (opcional)
          {checklist.length > 0 && (
            <span className="version-checklist-progress">
              {' '}— {Math.round(100 * checklist.filter(i => i.done).length / checklist.length)}% ({checklist.filter(i => i.done).length}/{checklist.length})
            </span>
          )}
        </label>
        {version?.schedule_task_id && (
          <p className="version-column-hint">
            Este card veio de uma tarefa do Cronograma — o checklist e o progresso ficam sincronizados nos dois lugares automaticamente.
          </p>
        )}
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
          {isEditing && <button className="danger push-left" onClick={handleDelete}>Excluir</button>}
          <button className="primary" onClick={handleSave}>Salvar</button>
        </div>
      </div>
    </div>
  );
}