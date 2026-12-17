import { lazy, useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
const ProjectModal = lazy(() => import('./ProjectModal'));
const ProjectVersionModal = lazy(() => import('./ProjectVersionModal'));
const DuplicateProjectModal = lazy(() => import('./DuplicateProjectModal'));
import ProjectHistoryTab from './ProjectHistoryTab';
import { FileTextIcon, HistoryIcon, MeetingIcon, KanbanIcon, GanttIcon, PrinterIcon, CopyIcon, DriveIcon } from './icons/Icons';
import ActivitiesTab from './activities/ActivitiesTab';
import TasksTab from './tasks/TasksTab';
import ScheduleTab from './schedule/ScheduleTab';
import Spinner from './Spinner';
import ModalSuspense, { InlineSuspense } from './ModalSuspense';
const DriveTab = lazy(() => import('./drive/DriveTab'));

// Uma instância disso existe por aba de projeto aberta — cada uma mantém
// sua própria sub-aba ativa (Atividades/Tarefas/Cronograma), scroll, etc,
// mesmo enquanto outra aba está sendo exibida (isActive=false só esconde
// via CSS, não desmonta).
export default function ProjectView({
  projectId, isActive, currentUserRole, currentUserId,
  jumpRequest, onDataChanged, onResourcesChanged,
  onProjectSaved, onProjectDeleted, onProjectDuplicated, globalTaskRefreshTick,
}) {
  const [currentProject, setCurrentProject] = useState(null);
  const [projectLoading, setProjectLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('activities');
  const [taskRefreshTick, setTaskRefreshTick] = useState(0);
  const [versionModalOpen, setVersionModalOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [generatingReport, setGeneratingReport] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);

  const bumpTaskRefresh = useCallback(() => setTaskRefreshTick(t => t + 1), []);

  const loadProject = useCallback(async () => {
    setProjectLoading(true);
    const { data, error } = await supabase.from('projects').select('*').eq('id', projectId).single();
    if (error) { console.error(error); setProjectLoading(false); return; }
    setCurrentProject(data);
    setProjectLoading(false);
  }, [projectId]);

  useEffect(() => { loadProject(); }, [loadProject]);

  // Pedido de pular pra uma sub-aba especifica (vindo de busca global,
  // tela de conflitos, etc) — só se aplica se for pra ESTA aba de projeto.
  useEffect(() => {
    if (jumpRequest && jumpRequest.projectId === projectId && jumpRequest.tab) {
      setActiveTab(jumpRequest.tab);
    }
  }, [jumpRequest, projectId]);

  async function handleSaved(savedProject) {
    setProjectModalOpen(false);
    setCurrentProject(savedProject);
    onProjectSaved?.();
  }

  async function handleDeleted() {
    setProjectModalOpen(false);
    onProjectDeleted?.(projectId);
  }

  if (projectLoading) {
    return <div className={'project-view-panel' + (isActive ? ' active' : '')}><div className="empty-state"><Spinner /></div></div>;
  }

  if (!currentProject) {
    return null;
  }

  return (
    <div className={'project-view-panel' + (isActive ? ' active' : '')}>
      <div className="project-header-block">
        <div className="project-header">
          <div className="project-title-group">
            <h1>{currentProject.name}</h1>
            <button className="version-pill" onClick={() => setVersionModalOpen(true)} title="Versão do projeto — clique para ver o versionamento">
              v{currentProject.version_major}.{currentProject.version_minor}.{currentProject.version_patch}
            </button>
          </div>
          <div className="project-header-actions" data-tour="project-actions">
            <button
              className="secondary"
              disabled={generatingReport}
              title="Relatório de status em PDF (andamento, horas, atrasos, próximas entregas e reuniões)"
              onClick={async () => {
                setGeneratingReport(true);
                const { exportProjectReportPdf } = await import('../utils/projectReport');
                await exportProjectReportPdf(projectId, { includeCost: currentUserRole === 'admin' || currentUserRole === 'coordenador' });
                setGeneratingReport(false);
              }}
            >
              <PrinterIcon width={15} /> {generatingReport ? 'Gerando…' : 'Relatório'}
            </button>
            <button className="secondary" onClick={() => setProjectModalOpen(true)}><FileTextIcon width={15} /> Resumo do projeto</button>
            <button className="secondary" onClick={() => setDuplicateOpen(true)} title="Criar um projeto novo usando este como modelo"><CopyIcon width={15} /> Duplicar</button>
          </div>
        </div>
        {currentProject.description && <p className="project-description">{currentProject.description}</p>}
      </div>

      <div className="tabs" data-tour="project-tabs">
        <button data-tour="tab-activities" className={'tab-btn' + (activeTab === 'activities' ? ' active' : '')} onClick={() => setActiveTab('activities')}><MeetingIcon width={15} /> Atividades</button>
        <button data-tour="tab-kanban" className={'tab-btn' + (activeTab === 'kanban' ? ' active' : '')} onClick={() => setActiveTab('kanban')}><KanbanIcon width={15} /> Tarefas</button>
        <button data-tour="tab-schedule" className={'tab-btn' + (activeTab === 'schedule' ? ' active' : '')} onClick={() => setActiveTab('schedule')}><GanttIcon width={15} /> Cronograma</button>
        <button data-tour="tab-drive" className={'tab-btn' + (activeTab === 'drive' ? ' active' : '')} onClick={() => setActiveTab('drive')}><DriveIcon width={15} /> Drive</button>
        {currentUserRole === 'admin' && (
          <button className={'tab-btn' + (activeTab === 'history' ? ' active' : '')} onClick={() => setActiveTab('history')}><HistoryIcon width={14} height={14} /> Histórico</button>
        )}
      </div>

      <div className={'panel' + (activeTab === 'activities' ? ' active' : '')}>
        <ActivitiesTab
          projectId={projectId}
          projectName={currentProject.name}
          currentUserId={currentUserId}
          onActivityConvertedToTask={() => setActiveTab('kanban')}
          onDataChanged={onDataChanged}
          onTaskCreatedElsewhere={bumpTaskRefresh}
        />
      </div>
      <div className={'panel' + (activeTab === 'kanban' ? ' active' : '')}>
        <TasksTab
          projectId={projectId}
          onDataChanged={onDataChanged}
          refreshTick={taskRefreshTick + (globalTaskRefreshTick || 0)}
          onVersionChanged={loadProject}
          onOpenVersionModal={() => setVersionModalOpen(true)}
        />
      </div>
      <div className={'panel' + (activeTab === 'schedule' ? ' active' : '')}>
        <ScheduleTab projectId={projectId} projectName={currentProject.name} onResourcesChanged={onResourcesChanged} onDataChanged={onDataChanged} />
      </div>
      <div className={'panel' + (activeTab === 'drive' ? ' active' : '')}>
        {activeTab === 'drive' && (
          <InlineSuspense><DriveTab project={currentProject} active={activeTab === 'drive'} onProjectSaved={loadProject} /></InlineSuspense>
        )}
      </div>
      {currentUserRole === 'admin' && (
        <div className={'panel' + (activeTab === 'history' ? ' active' : '')}>
          <ProjectHistoryTab projectId={projectId} />
        </div>
      )}

      {projectModalOpen && (
        <ModalSuspense><ProjectModal
          mode="edit"
          project={currentProject}
          currentUserRole={currentUserRole}
          currentUserId={currentUserId}
          onClose={() => setProjectModalOpen(false)}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
        /></ModalSuspense>
      )}

      {duplicateOpen && (
        <ModalSuspense><DuplicateProjectModal
          project={currentProject}
          onClose={() => setDuplicateOpen(false)}
          onDuplicated={(newId, newName) => { setDuplicateOpen(false); onProjectDuplicated?.(newId, newName); }}
        /></ModalSuspense>
      )}

      {versionModalOpen && (
        <ModalSuspense><ProjectVersionModal
          projectId={projectId}
          onClose={() => { setVersionModalOpen(false); loadProject(); }}
        /></ModalSuspense>
      )}
    </div>
  );
}