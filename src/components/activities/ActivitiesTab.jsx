import { lazy, useState, useEffect, useCallback } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { ACTIVITY_TAG_LABEL, COMPLEXITY_LABEL } from '../../constants';
import { formatDate } from '../../utils/format';
import { isImageFile, fileIcon } from '../../utils/files';
import { exportMeetingsPdf } from '../../utils/exportPdf';
import { formatHours } from '../../utils/resources';
const ActivityModal = lazy(() => import('./ActivityModal'));
import Spinner from '../Spinner';
import { useToast } from '../Toast';
import { StorageImage, StorageLink } from '../StorageFile';
import ModalSuspense from '../ModalSuspense';
import { PaperclipIcon, FileDownIcon, ExternalLinkIcon } from '../icons/Icons';
import { MeetingIcon } from '../icons/Icons';
import EmptyState, { HelpLink } from '../EmptyState';

function renderAttachmentsPreview(attachments) {
  if (!attachments || attachments.length === 0) return null;
  if (attachments.length === 1) {
    const att = attachments[0];
    return isImageFile(att.file_name) ? (
      <StorageImage className="activity-card-thumb" src={att.file_url} />
    ) : (
      <StorageLink
        className="attachment-chip"
        href={att.file_url}
        onClick={e => e.stopPropagation()}
      >
        {fileIcon(att.file_name)} {att.file_name}
      </StorageLink>
    );
  }
  return <span className="attachment-chip attachment-chip-count"><PaperclipIcon width={12} /> {attachments.length} anexos</span>;
}

export default function ActivitiesTab({ projectId, projectName, currentUserId, onActivityConvertedToTask, onDataChanged, onTaskCreatedElsewhere }) {
  const showToast = useToast();
  const [activities, setActivities] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingActivity, setEditingActivity] = useState(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('activities')
      .select('*, attachments!activity_id(*)')
      .eq('project_id', projectId)
      .is('deleted_at', null)
      .order('activity_date', { ascending: false });
    if (error) { showToast('Erro ao carregar atividades: ' + error.message, { variant: 'error' }); setLoading(false); return; }
    setActivities(data);
    setLoading(false);
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  const visible = filter === 'all' ? activities : activities.filter(a => a.type === filter);

  function openNew() { setEditingActivity(null); setModalOpen(true); }
  function openEdit(activity) { setEditingActivity(activity); setModalOpen(true); }

  async function handleSaved(isNewMelhoriaOuCorrecao) {
    setModalOpen(false);
    await load();
    if (isNewMelhoriaOuCorrecao) onActivityConvertedToTask();
  }

  function handleExportAgenda() {
    exportMeetingsPdf(projectName, activities);
  }

  return (
    <div>
      <div className="section-header">
        <div className="filter-chips">
          <HelpLink topic="atividades" />
          {['all', 'reuniao', 'melhoria', 'correcao'].map(f => (
            <button key={f} className={'chip' + (filter === f ? ' active' : '')} onClick={() => setFilter(f)}>
              {f === 'all' ? 'Todos' : f === 'reuniao' ? 'Reuniões' : f === 'melhoria' ? 'Melhorias' : 'Implementações'}
            </button>
          ))}
        </div>
        <div className="section-header-buttons">
          <button className="secondary small" onClick={handleExportAgenda}><FileDownIcon width={14} /> Exportar agenda (PDF)</button>
          <button className="primary small" data-tour="new-activity" onClick={openNew}>+ Nova Atividade</button>
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : (
        <div>
          {visible.length === 0 && (
            <EmptyState
              icon={<MeetingIcon width={22} />}
              title={filter === 'all' ? 'Nenhuma atividade ainda' : 'Nada deste tipo por aqui'}
              helpTopic="atividades"
              action={<button className="primary small" onClick={openNew}>Registrar atividade</button>}
            >
              Registre reuniões (com duração e participantes — cada pessoa da empresa recebe as horas) e pedidos de melhoria ou correção do cliente, que viram cards no quadro.
            </EmptyState>
          )}
          {visible.map(a => (
            <div key={a.id} className="card" onClick={() => openEdit(a)}>
              <span className={'tag ' + a.type}>{ACTIVITY_TAG_LABEL[a.type]}</span>
              {a.priority === 'urgente' && <span className="priority-tag">Urgente</span>}
              {a.complexity && <span className={'complexity-tag ' + a.complexity}>{COMPLEXITY_LABEL[a.complexity]}</span>}
              <small> · {a.person_name} · {formatDate(a.activity_date)}{a.duration_hours ? ' · ' + formatHours(a.duration_hours) : ''}{a.status ? ' · status: ' + a.status : ''}</small>
              {a.title && <strong className="activity-card-title">{a.title}</strong>}
              {renderAttachmentsPreview(a.attachments)}
              <p>{a.description}</p>
              {a.source_url && (
                <a className="activity-source-link" href={a.source_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>
                  <ExternalLinkIcon width={13} /> Ata do Meet (Google Docs)
                </a>
              )}
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <ModalSuspense><ActivityModal
          projectId={projectId}
          activity={editingActivity}
          currentUserId={currentUserId}
          onClose={() => setModalOpen(false)}
          onSaved={handleSaved}
          onDataChanged={onDataChanged}
          onTaskCreatedElsewhere={onTaskCreatedElsewhere}
        /></ModalSuspense>
      )}
    </div>
  );
}