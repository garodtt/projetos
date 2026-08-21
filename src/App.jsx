import { useState, useEffect, useCallback } from 'react';
import { supabase } from './lib/supabaseClient';
import LoginScreen from './components/LoginScreen';
import UpdatePasswordScreen from './components/UpdatePasswordScreen';
import Sidebar from './components/Sidebar';
import ProjectModal from './components/ProjectModal';
import ProjectView from './components/ProjectView';
import GlobalSearchModal from './components/GlobalSearchModal';
import TrashModal from './components/TrashModal';
import ArchivedProjectsModal from './components/ArchivedProjectsModal';
import ResourcesModal from './components/ResourcesModal';
import ConflictsModal from './components/ConflictsModal';
import AdminPanelModal from './components/AdminPanelModal';
import CompletionsModal from './components/CompletionsModal';
import MyAccountModal from './components/MyAccountModal';
import { XIcon } from './components/icons/Icons';
import CombinedScheduleView from './components/schedule/CombinedScheduleView';
import Spinner from './components/Spinner';
import { computeAllConflicts } from './utils/resources';

const OPEN_TABS_KEY = 'gp_open_project_tabs';
const ACTIVE_TAB_KEY = 'gp_active_project_tab';
const MAIN_VIEW_KEY = 'gp_main_view';
const COMBINED_SCOPE_KEY = 'gp_combined_scope';

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  // undefined = ainda checando se há sessão; null = deslogado; objeto = logado
  const [session, setSession] = useState(undefined);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [projects, setProjects] = useState([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [pendingCounts, setPendingCounts] = useState({});
  const [projectProgress, setProjectProgress] = useState({});
  const [resourceConflictProjectIds, setResourceConflictProjectIds] = useState(new Set());
  const [openProjectIds, setOpenProjectIds] = useState(() => readJSON(OPEN_TABS_KEY, []));
  const [activeProjectId, setActiveProjectId] = useState(() => {
    try { return localStorage.getItem(ACTIVE_TAB_KEY) || null; } catch { return null; }
  });
  const [jumpRequest, setJumpRequest] = useState(null);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [projectModalMode, setProjectModalMode] = useState('new');
  const [initialFolderId, setInitialFolderId] = useState(null);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [trashModalOpen, setTrashModalOpen] = useState(false);
  const [archivedModalOpen, setArchivedModalOpen] = useState(false);
  const [resourcesModalOpen, setResourcesModalOpen] = useState(false);
  const [conflictsModalOpen, setConflictsModalOpen] = useState(false);
  const [adminPanelOpen, setAdminPanelOpen] = useState(false);
  const [myAccountOpen, setMyAccountOpen] = useState(false);
  const [completionsOpen, setCompletionsOpen] = useState(false);
  const [currentUserRole, setCurrentUserRole] = useState(null);

  const [mainView, setMainView] = useState(() => {
    try { return localStorage.getItem(MAIN_VIEW_KEY) || 'projectTabs'; } catch { return 'projectTabs'; }
  });
  const [combinedScope, setCombinedScope] = useState(() => readJSON(COMBINED_SCOPE_KEY, null));
  const [globalTaskRefreshTick, setGlobalTaskRefreshTick] = useState(0);

  const loadProjects = useCallback(async () => {
    const { data, error } = await supabase
      .from('projects').select('*, areas(name)').order('created_at', { ascending: false });
    if (error) { alert('Erro ao carregar projetos: ' + error.message); setProjectsLoading(false); return; }
    setProjects(data);
    setProjectsLoading(false);
  }, []);

  const loadPendingCounts = useCallback(async () => {
    const { data: indicatorCols, error: colsError } = await supabase
      .from('kanban_columns').select('id, project_id').eq('is_indicator', true).is('deleted_at', null);
    if (colsError) { console.error(colsError); return; }
    if (!indicatorCols || !indicatorCols.length) { setPendingCounts({}); return; }

    const colIds = indicatorCols.map(c => c.id);
    const { data: cards, error: cardsError } = await supabase
      .from('versions').select('column_id').in('column_id', colIds).is('deleted_at', null);
    if (cardsError) { console.error(cardsError); return; }

    const colToProject = {};
    indicatorCols.forEach(c => { colToProject[c.id] = c.project_id; });

    const counts = {};
    cards.forEach(v => {
      const pid = colToProject[v.column_id];
      if (pid) counts[pid] = (counts[pid] || 0) + 1;
    });
    setPendingCounts(counts);
  }, []);

  // Progresso do projeto como um todo: soma TODOS os itens de checklist de
  // TODOS os cards do projeto (não coluna por coluna) — concluídos / total.
  // 2 tarefas com 2 itens cada = 4 no total; completar 1 tarefa inteira
  // (2 itens) = 50%.
  const loadProjectProgress = useCallback(async () => {
    const { data, error } = await supabase.from('versions').select('project_id, checklist').is('deleted_at', null);
    if (error) { console.error(error); return; }

    const totals = {};
    (data || []).forEach(v => {
      const items = v.checklist || [];
      if (!totals[v.project_id]) totals[v.project_id] = { done: 0, total: 0 };
      totals[v.project_id].total += items.length;
      totals[v.project_id].done += items.filter(i => i.done).length;
    });

    const percents = {};
    Object.entries(totals).forEach(([pid, t]) => {
      percents[pid] = t.total > 0 ? Math.round((t.done / t.total) * 100) : null;
    });
    setProjectProgress(percents);
  }, []);

  const refreshConflicts = useCallback(async () => {
    const conflicts = await computeAllConflicts();
    const ids = new Set();
    conflicts.forEach(c => c.tasks.forEach(t => ids.add(t.projectId)));
    setResourceConflictProjectIds(ids);
  }, []);

  // Junta os dois refreshes que dependem dos cards (pendências + progresso)
  // num só, pra não precisar espalhar duas props de refresh pelos
  // componentes filhos — quem já chamava loadPendingCounts como
  // onDataChanged agora chama isso, e ganha o progresso de brinde.
  const refreshCardAggregates = useCallback(async () => {
    await Promise.all([loadPendingCounts(), loadProjectProgress()]);
  }, [loadPendingCounts, loadProjectProgress]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      // O link do e-mail de redefinição loga a pessoa temporariamente — sem
      // esse flag, ela cairia direto no app em vez de definir a senha nova.
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
      setSession(newSession);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) { setCurrentUserRole(null); return; }
    supabase.from('user_profiles').select('role').eq('id', session.user.id).single()
      .then(({ data, error }) => setCurrentUserRole(error ? 'usuario' : data.role));
  }, [session]);

  useEffect(() => {
    if (!session) return;
    loadProjects();
    refreshCardAggregates();
    refreshConflicts();
  }, [session, loadProjects, refreshCardAggregates, refreshConflicts]);

  useEffect(() => { localStorage.setItem(OPEN_TABS_KEY, JSON.stringify(openProjectIds)); }, [openProjectIds]);
  useEffect(() => {
    if (activeProjectId) localStorage.setItem(ACTIVE_TAB_KEY, activeProjectId);
    else localStorage.removeItem(ACTIVE_TAB_KEY);
  }, [activeProjectId]);
  useEffect(() => { localStorage.setItem(MAIN_VIEW_KEY, mainView); }, [mainView]);
  useEffect(() => { localStorage.setItem(COMBINED_SCOPE_KEY, JSON.stringify(combinedScope)); }, [combinedScope]);

  async function handleLogout() {
    await supabase.auth.signOut();
  }

  async function createDefaultColumns(projectId) {
    const defaults = [
      { name: 'Planejado', position: 0 },
      { name: 'Em andamento', position: 1 },
      { name: 'Concluído', position: 2 },
    ];
    const { error } = await supabase.from('kanban_columns').insert(
      defaults.map(c => ({ project_id: projectId, ...c }))
    );
    if (error) alert('Não foi possível criar as colunas padrão: ' + error.message);
  }

  // Abre um projeto numa aba — se já estiver aberto, só troca pra ela (sem
  // recarregar nada, o estado da aba continua onde estava). Se não, cria
  // uma aba nova. 'tab' é a sub-aba (Atividades/Tarefas/Cronograma) que
  // deve ficar ativa dentro dessa aba de projeto, se especificado.
  function selectProject(id, tab) {
    setMainView('projectTabs');
    setOpenProjectIds(prev => (prev.includes(id) ? prev : [...prev, id]));
    setActiveProjectId(id);
    if (tab) setJumpRequest({ projectId: id, tab, nonce: Date.now() });
  }

  function closeProjectTab(id, e) {
    e?.stopPropagation();
    setOpenProjectIds(prev => {
      const idx = prev.indexOf(id);
      const next = prev.filter(pid => pid !== id);
      if (activeProjectId === id) {
        setActiveProjectId(next[idx - 1] || next[0] || null);
      }
      return next;
    });
  }

  function openNewProjectModal(folderId = null) {
    setProjectModalMode('new');
    setInitialFolderId(folderId || null);
    setProjectModalOpen(true);
  }

  async function handleProjectSaved(savedProject, isNew) {
    setProjectModalOpen(false);
    await loadProjects();
    if (isNew) await createDefaultColumns(savedProject.id);
    selectProject(savedProject.id);
  }

  function handleProjectDeletedFromTab(projectId) {
    closeProjectTab(projectId);
    loadProjects();
    refreshCardAggregates();
    refreshConflicts();
  }

  function openGlobalSchedule() {
    setMainView('combinedSchedule');
    setCombinedScope({ type: 'global' });
  }

  function openFolderSchedule(folder) {
    setMainView('combinedSchedule');
    setCombinedScope({ type: 'folder', folderId: folder.id, folderName: folder.name });
  }

  function handleOpenProjectFromCombined(projectId) {
    selectProject(projectId, 'schedule');
  }

  function handleSearchNavigate(target) {
    setSearchModalOpen(false);
    if (target.type === 'project') selectProject(target.projectId, target.tab);
  }

  function handleOpenProjectFromConflicts(projectId) {
    setConflictsModalOpen(false);
    selectProject(projectId, 'schedule');
  }

  if (session === undefined) {
    return <div className="login-loading"><Spinner /></div>;
  }

  if (passwordRecovery) {
    return <UpdatePasswordScreen onDone={() => setPasswordRecovery(false)} />;
  }

  if (!session) {
    return <LoginScreen />;
  }

  return (
    <div className="app">
      <Sidebar
        projects={projects}
        loading={projectsLoading}
        pendingCounts={pendingCounts}
        projectProgress={projectProgress}
        resourceConflictProjectIds={resourceConflictProjectIds}
        currentProjectId={activeProjectId}
        onSelect={selectProject}
        onNewProject={openNewProjectModal}
        onOpenGlobalSchedule={openGlobalSchedule}
        onOpenFolderSchedule={openFolderSchedule}
        isGlobalScheduleActive={mainView === 'combinedSchedule' && combinedScope?.type === 'global'}
        activeFolderScheduleId={mainView === 'combinedSchedule' && combinedScope?.type === 'folder' ? combinedScope.folderId : null}
        onOpenSearch={() => setSearchModalOpen(true)}
        onOpenTrash={() => setTrashModalOpen(true)}
        onOpenArchived={() => setArchivedModalOpen(true)}
        onOpenResources={() => setResourcesModalOpen(true)}
        onOpenConflicts={() => setConflictsModalOpen(true)}
        isAdmin={currentUserRole === 'admin'}
        onOpenAdminPanel={() => setAdminPanelOpen(true)}
        canSeeCompletions={currentUserRole === 'admin' || currentUserRole === 'coordenador'}
        onOpenCompletions={() => setCompletionsOpen(true)}
        userEmail={session.user.email}
        onLogout={handleLogout}
        onOpenMyAccount={() => setMyAccountOpen(true)}
      />

      <main className="content">
        {mainView === 'combinedSchedule' && combinedScope && (
          <CombinedScheduleView scope={combinedScope} onOpenProject={handleOpenProjectFromCombined} />
        )}

        {mainView === 'projectTabs' && (
          <>
            {openProjectIds.length > 0 && (
              <div className="project-tabs-bar">
                {openProjectIds.map(id => {
                  const proj = projects.find(p => p.id === id);
                  return (
                    <div
                      key={id}
                      className={'project-tab-chip' + (id === activeProjectId ? ' active' : '')}
                      onClick={() => setActiveProjectId(id)}
                    >
                      <span className="project-tab-chip-name">{proj?.name || '...'}</span>
                      <button
                        type="button"
                        className="project-tab-chip-close"
                        onClick={e => closeProjectTab(id, e)}
                        aria-label={'Fechar aba ' + (proj?.name || '')}
                      >
                        <XIcon width={11} height={11} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {openProjectIds.length === 0 && (
              <div className="empty-state"><p>Selecione um projeto na lateral ou crie um novo para começar.</p></div>
            )}

            {openProjectIds.map(id => (
              <ProjectView
                key={id}
                projectId={id}
                isActive={id === activeProjectId}
                currentUserRole={currentUserRole}
                currentUserId={session.user.id}
                jumpRequest={jumpRequest}
                onDataChanged={refreshCardAggregates}
                onResourcesChanged={refreshConflicts}
                onProjectSaved={loadProjects}
                onProjectDeleted={handleProjectDeletedFromTab}
                globalTaskRefreshTick={globalTaskRefreshTick}
              />
            ))}
          </>
        )}
      </main>

      {projectModalOpen && (
        <ProjectModal
          mode={projectModalMode}
          project={null}
          initialFolderId={initialFolderId}
          currentUserRole={currentUserRole}
          currentUserId={session.user.id}
          onClose={() => setProjectModalOpen(false)}
          onSaved={handleProjectSaved}
        />
      )}

      {searchModalOpen && (
        <GlobalSearchModal
          onClose={() => setSearchModalOpen(false)}
          onNavigate={handleSearchNavigate}
        />
      )}

      {trashModalOpen && (
        <TrashModal
          onClose={() => setTrashModalOpen(false)}
          onRestored={() => { refreshCardAggregates(); refreshConflicts(); setGlobalTaskRefreshTick(t => t + 1); }}
        />
      )}

      {archivedModalOpen && (
        <ArchivedProjectsModal
          projects={projects}
          onClose={() => setArchivedModalOpen(false)}
          onUnarchived={loadProjects}
        />
      )}

      {resourcesModalOpen && (
        <ResourcesModal onClose={() => { setResourcesModalOpen(false); refreshConflicts(); }} />
      )}

      {conflictsModalOpen && (
        <ConflictsModal
          onClose={() => setConflictsModalOpen(false)}
          onOpenProject={handleOpenProjectFromConflicts}
        />
      )}

      {adminPanelOpen && (
        <AdminPanelModal onClose={() => setAdminPanelOpen(false)} />
      )}

      {myAccountOpen && (
        <MyAccountModal session={session} currentUserRole={currentUserRole} onClose={() => setMyAccountOpen(false)} />
      )}

      {completionsOpen && (
        <CompletionsModal onClose={() => setCompletionsOpen(false)} />
      )}
    </div>
  );
}