import { useState, useEffect, useCallback, lazy } from 'react';
import { supabase } from './lib/supabaseClient';
import LoginScreen from './components/LoginScreen';
import UpdatePasswordScreen from './components/UpdatePasswordScreen';
import Sidebar from './components/Sidebar';
import ProjectView from './components/ProjectView';
import { XIcon, MenuIcon, SearchIcon } from './components/icons/Icons';
import ErrorBoundary from './components/ErrorBoundary';
import NotificationsBell from './components/NotificationsBell';
import useMediaQuery from './hooks/useMediaQuery';
import { adoptProfileTheme } from './utils/theme';
import { isGoogleConfigured } from './lib/google';
import Spinner from './components/Spinner';
import { CurrentUserProvider } from './lib/currentUser';
import ModalSuspense, { InlineSuspense } from './components/ModalSuspense';

// Janelas e telas que não aparecem na abertura do app são carregadas só
// quando usadas (deixa o pacote inicial bem menor).
const ProjectModal = lazy(() => import('./components/ProjectModal'));
const GlobalSearchModal = lazy(() => import('./components/GlobalSearchModal'));
const TrashModal = lazy(() => import('./components/TrashModal'));
const ArchivedProjectsModal = lazy(() => import('./components/ArchivedProjectsModal'));
const ResourcesModal = lazy(() => import('./components/ResourcesModal'));
const ConflictsModal = lazy(() => import('./components/ConflictsModal'));
const AdminPanelModal = lazy(() => import('./components/AdminPanelModal'));
const CompletionsModal = lazy(() => import('./components/CompletionsModal'));
const TeamHoursModal = lazy(() => import('./components/TeamHoursModal'));
const MyAccountModal = lazy(() => import('./components/MyAccountModal'));
const CombinedScheduleView = lazy(() => import('./components/schedule/CombinedScheduleView'));
const ManualView = lazy(() => import('./components/ManualView'));
const MeetInboxModal = lazy(() => import('./components/MeetInboxModal'));
const HomeDashboard = lazy(() => import('./components/HomeDashboard'));
const HelpCenterModal = lazy(() => import('./components/HelpCenterModal'));

import { computeAllConflicts } from './utils/resources';
import { showAlert } from './utils/dialog';
import { useToast } from './components/Toast';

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
  const showToastGlobal = useToast();
  const [navOpen, setNavOpen] = useState(false); // gaveta do menu no celular
  const [manualSection, setManualSection] = useState(null);
  // Link direto para uma seção do manual (#m-...) abre o manual.
  useEffect(() => {
    if (window.location.hash.startsWith('#m-')) setMainView('manual');
  }, []);
  const isMobile = useMediaQuery('(max-width: 768px)');
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [projectModalMode, setProjectModalMode] = useState('new');
  const [initialFolderId, setInitialFolderId] = useState(null);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [trashModalOpen, setTrashModalOpen] = useState(false);
  const [archivedModalOpen, setArchivedModalOpen] = useState(false);
  const [resourcesModalOpen, setResourcesModalOpen] = useState(false); // false ou a aba inicial
  const [conflictsModalOpen, setConflictsModalOpen] = useState(false);
  const [adminPanelOpen, setAdminPanelOpen] = useState(false);
  const [myAccountOpen, setMyAccountOpen] = useState(false);
  const [completionsOpen, setCompletionsOpen] = useState(false);
  const [teamHoursOpen, setTeamHoursOpen] = useState(false);
  const [helpTopic, setHelpTopic] = useState(null);
  const [pendingAdjustments, setPendingAdjustments] = useState(0);
  const [currentUserRole, setCurrentUserRole] = useState(null);

  const [mainView, setMainView] = useState(() => {
    try { return localStorage.getItem(MAIN_VIEW_KEY) || 'home'; } catch { return 'home'; }
  });
  const [combinedScope, setCombinedScope] = useState(() => readJSON(COMBINED_SCOPE_KEY, null));
  const [globalTaskRefreshTick, setGlobalTaskRefreshTick] = useState(0);

  const loadProjects = useCallback(async () => {
    const { data, error } = await supabase
      .from('projects').select('*, areas(name)').order('created_at', { ascending: false });
    if (error) { showAlert('Erro ao carregar projetos: ' + error.message); setProjectsLoading(false); return; }
    setProjects(data);
    setProjectsLoading(false);
  }, []);

  // Pendências (cards em coluna "indicador") e progresso do checklist de
  // cada projeto, já somados no banco (RPC project_card_stats) — antes o
  // navegador baixava todas as colunas e todos os cards do sistema.
  // Progresso = itens de checklist concluídos / total, somando TODOS os
  // cards do projeto.
  const refreshCardAggregates = useCallback(async () => {
    const { data, error } = await supabase.rpc('project_card_stats');
    if (error) { console.error(error); return; }
    const counts = {};
    const percents = {};
    (data || []).forEach(row => {
      if (Number(row.pending_count)) counts[row.project_id] = Number(row.pending_count);
      const total = Number(row.checklist_total);
      percents[row.project_id] = total > 0 ? Math.round((Number(row.checklist_done) / total) * 100) : null;
    });
    setPendingCounts(counts);
    setProjectProgress(percents);
  }, []);

  const refreshConflicts = useCallback(async () => {
    const conflicts = await computeAllConflicts();
    const ids = new Set();
    conflicts.forEach(c => c.tasks.forEach(t => ids.add(t.projectId)));
    setResourceConflictProjectIds(ids);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); adoptProfileTheme(data.session?.user); });
    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      // O link do e-mail de redefinição loga a pessoa temporariamente — sem
      // esse flag, ela cairia direto no app em vez de definir a senha nova.
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
      if (event === 'SIGNED_IN') adoptProfileTheme(newSession?.user);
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

  // Aviso para gestores: ajustes de horas esperando aprovação (badge na
  // barra lateral). Recarrega ao fechar a tela de Horas da equipe.
  const refreshPendingAdjustments = useCallback(async () => {
    if (currentUserRole !== 'admin' && currentUserRole !== 'coordenador') { setPendingAdjustments(0); return; }
    const { count } = await supabase.from('hour_adjustments').select('id', { count: 'exact', head: true }).eq('status', 'pendente');
    setPendingAdjustments(count || 0);
  }, [currentUserRole]);
  useEffect(() => { if (session) refreshPendingAdjustments(); }, [session, refreshPendingAdjustments]);

  // Atas do Meet esperando revisão (as que esta pessoa pode ver).
  const [pendingMeet, setPendingMeet] = useState(0);
  const [meetInboxOpen, setMeetInboxOpen] = useState(false);
  const refreshPendingMeet = useCallback(async () => {
    const { count, error } = await supabase.from('meet_imports').select('id', { count: 'exact', head: true }).eq('status', 'pendente');
    setPendingMeet(error ? 0 : (count || 0));
  }, []);
  useEffect(() => {
    if (!session) return undefined;
    refreshPendingMeet();
    const on = () => refreshPendingMeet();
    window.addEventListener('gp:meet-inbox-changed', on);
    window.addEventListener('focus', on);
    return () => { window.removeEventListener('gp:meet-inbox-changed', on); window.removeEventListener('focus', on); };
  }, [session, refreshPendingMeet]);

  // Tour guiado (carregado só quando usado) e central de ajuda.
  const isManagerRole = currentUserRole === 'admin' || currentUserRole === 'coordenador';
  const startTour = useCallback(async (kind = 'geral') => {
    setHelpTopic(null);
    if (kind === 'geral') setMainView('home');
    if (kind === 'projeto' && !openProjectIds.length) {
      const first = projects.find(p => !p.is_archived);
      if (first) { setMainView('projectTabs'); setOpenProjectIds([first.id]); setActiveProjectId(first.id); }
    } else if (kind === 'projeto') {
      setMainView('projectTabs');
    }
    const { startGuidedTour } = await import('./tour/tour');
    setTimeout(() => startGuidedTour(kind, { isManager: isManagerRole }), 500);
  }, [openProjectIds.length, projects, isManagerRole]);

  useEffect(() => {
    const onHelp = e => setHelpTopic(e.detail || 'inicio');
    const onTour = e => startTour(e.detail || 'geral');
    window.addEventListener('gp:help', onHelp);
    window.addEventListener('gp:tour', onTour);
    return () => { window.removeEventListener('gp:help', onHelp); window.removeEventListener('gp:tour', onTour); };
  }, [startTour]);

  // Primeiro acesso: tour geral. Primeira vez dentro de um projeto: tour do projeto.
  useEffect(() => {
    if (!session || !currentUserRole || projectsLoading) return;
    let seen = true;
    try { seen = localStorage.getItem('gp_tour_done_v1:geral') === '1'; } catch { /* ignora */ }
    if (!seen && (mainView === 'home' || !openProjectIds.length)) startTour('geral');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, currentUserRole, projectsLoading]);

  useEffect(() => {
    if (mainView !== 'projectTabs' || !activeProjectId || !currentUserRole) return;
    let seenGeral = true; let seenProjeto = true;
    try {
      seenGeral = localStorage.getItem('gp_tour_done_v1:geral') === '1';
      seenProjeto = localStorage.getItem('gp_tour_done_v1:projeto') === '1';
    } catch { /* ignora */ }
    if (seenGeral && !seenProjeto) {
      const t = setTimeout(() => startTour('projeto'), 900);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainView, activeProjectId, currentUserRole]);
  useEffect(() => { localStorage.setItem(COMBINED_SCOPE_KEY, JSON.stringify(combinedScope)); }, [combinedScope]);

  async function handleLogout() {
    await supabase.auth.signOut();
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

  async function handleProjectSaved(savedProject) {
    setProjectModalOpen(false);
    await loadProjects();
    // As colunas padrão do quadro já nascem junto com o projeto (gatilho no banco).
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

  // Ctrl+K (ou ⌘K) abre a busca de qualquer tela; Esc fecha a gaveta do menu.
  useEffect(() => {
    function onKey(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalOpen(true);
      } else if (e.key === 'Escape') {
        setNavOpen(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Na gaveta do celular, qualquer botão que navega (ou abre uma janela) fecha o menu.
  function handleNavClickCapture(e) {
    const target = e.target.closest('button, a, [role="button"], .project-picker-item');
    // (cliques dentro de janelas abertas pela barra também contam: elas
    // ficam no <body>, mas o React propaga o evento pela árvore da barra)
    if (!target || target.closest('[data-keep-nav]')) return;
    setTimeout(() => setNavOpen(false), 0);
  }

  async function handleProjectDuplicated(newId, newName) {
    await loadProjects();
    selectProject(newId, 'schedule');
    refreshCardAggregates();
    refreshConflicts();
    showToastGlobal(`Projeto “${newName}” criado a partir do modelo`);
  }

  const showingHome = mainView === 'home' || (mainView === 'projectTabs' && openProjectIds.length === 0);
  const mobileTitle = showingHome ? 'Início'
    : mainView === 'combinedSchedule' ? 'Cronograma geral'
    : mainView === 'manual' ? 'Manual'
    : (projects.find(p => p.id === activeProjectId)?.name || 'Projetos');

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
    <CurrentUserProvider userId={session.user.id} email={session.user.email} role={currentUserRole}>
    <div className={'app' + (navOpen ? ' nav-open' : '')}>
      <header className="mobile-topbar">
        <button type="button" className="mobile-topbar-btn" onClick={() => setNavOpen(true)} aria-label="Abrir menu" aria-expanded={navOpen}>
          <MenuIcon width={20} />
        </button>
        <span className="mobile-topbar-title">{mobileTitle}</span>
        {isMobile && <NotificationsBell variant="topbar" onOpenProject={selectProject} onOpenTeamHours={() => setTeamHoursOpen(true)} onOpenMeetInbox={() => setMeetInboxOpen(true)} />}
        <button type="button" className="mobile-topbar-btn" onClick={() => setSearchModalOpen(true)} aria-label="Buscar">
          <SearchIcon width={19} />
        </button>
      </header>
      {navOpen && <div className="mobile-nav-backdrop" onClick={() => setNavOpen(false)} aria-hidden="true" />}
      <div className="sidebar-shell" onClickCapture={handleNavClickCapture}>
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
        onOpenHome={() => setMainView('home')}
        isHomeActive={mainView === 'home' || (mainView === 'projectTabs' && openProjectIds.length === 0)}
        onOpenHelp={() => setHelpTopic('inicio')}
        onOpenTeamHours={() => setTeamHoursOpen(true)}
        pendingAdjustments={pendingAdjustments}
        pendingMeet={pendingMeet}
        showMeetInbox={isGoogleConfigured || pendingMeet > 0}
        onOpenMeetInbox={() => setMeetInboxOpen(true)}
        onOpenConflicts={() => setConflictsModalOpen(true)}
        isAdmin={currentUserRole === 'admin'}
        onOpenAdminPanel={() => setAdminPanelOpen(true)}
        canSeeCompletions={currentUserRole === 'admin' || currentUserRole === 'coordenador'}
        onOpenCompletions={() => setCompletionsOpen(true)}
        userEmail={session.user.email}
        onLogout={handleLogout}
        onOpenMyAccount={() => setMyAccountOpen(true)}
      />
      </div>

      <main className="content">
        <ErrorBoundary resetKey={mainView + ':' + (activeProjectId || '')}>
        {(mainView === 'home' || (mainView === 'projectTabs' && openProjectIds.length === 0)) && (
          <InlineSuspense>
            <HomeDashboard
              conflictCount={resourceConflictProjectIds.size}
              onOpenProject={(id, tab) => selectProject(id, tab)}
              onOpenTeamHours={() => setTeamHoursOpen(true)}
              onStartTour={kind => startTour(typeof kind === 'string' ? kind : 'geral')}
              onTasksChanged={() => { setGlobalTaskRefreshTick(t => t + 1); refreshConflicts(); }}
              onOpenResources={tab => setResourcesModalOpen(tab || 'pessoas')}
              onNewProject={() => openNewProjectModal()}
              onOpenMyAccount={() => setMyAccountOpen(true)}
              homeReloadKey={projects.length}
            />
          </InlineSuspense>
        )}

        {mainView === 'manual' && (
          <InlineSuspense><ManualView initialSection={manualSection} onClose={() => setMainView('home')} /></InlineSuspense>
        )}

        {mainView === 'combinedSchedule' && combinedScope && (
          <InlineSuspense><CombinedScheduleView scope={combinedScope} onOpenProject={handleOpenProjectFromCombined} /></InlineSuspense>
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
                onProjectDuplicated={handleProjectDuplicated}
                globalTaskRefreshTick={globalTaskRefreshTick}
              />
            ))}
          </>
        )}
        </ErrorBoundary>
      </main>

      {projectModalOpen && (
        <ModalSuspense><ProjectModal
          mode={projectModalMode}
          project={null}
          initialFolderId={initialFolderId}
          currentUserRole={currentUserRole}
          currentUserId={session.user.id}
          onClose={() => setProjectModalOpen(false)}
          onSaved={handleProjectSaved}
        /></ModalSuspense>
      )}

      {searchModalOpen && (
        <ModalSuspense><GlobalSearchModal
          onClose={() => setSearchModalOpen(false)}
          onNavigate={handleSearchNavigate}
        /></ModalSuspense>
      )}

      {trashModalOpen && (
        <ModalSuspense><TrashModal
          onClose={() => setTrashModalOpen(false)}
          onRestored={() => { refreshCardAggregates(); refreshConflicts(); setGlobalTaskRefreshTick(t => t + 1); }}
        /></ModalSuspense>
      )}

      {archivedModalOpen && (
        <ModalSuspense><ArchivedProjectsModal
          projects={projects}
          onClose={() => setArchivedModalOpen(false)}
          onUnarchived={loadProjects}
        /></ModalSuspense>
      )}

      {resourcesModalOpen && (
        <ModalSuspense><ResourcesModal
          initialTab={typeof resourcesModalOpen === 'string' ? resourcesModalOpen : 'pessoas'}
          onClose={() => { setResourcesModalOpen(false); refreshConflicts(); }}
        /></ModalSuspense>
      )}

      {conflictsModalOpen && (
        <ModalSuspense><ConflictsModal
          onClose={() => setConflictsModalOpen(false)}
          onOpenProject={handleOpenProjectFromConflicts}
        /></ModalSuspense>
      )}

      {adminPanelOpen && (
        <ModalSuspense><AdminPanelModal onClose={() => setAdminPanelOpen(false)} /></ModalSuspense>
      )}

      {myAccountOpen && (
        <ModalSuspense><MyAccountModal session={session} currentUserRole={currentUserRole} onClose={() => setMyAccountOpen(false)} /></ModalSuspense>
      )}

      {meetInboxOpen && (
        <ModalSuspense><MeetInboxModal
          projects={projects}
          onClose={() => { setMeetInboxOpen(false); refreshPendingMeet(); }}
          onChanged={() => { refreshPendingMeet(); window.dispatchEvent(new CustomEvent('gp:notifications-refresh')); }}
          onOpenMyAccount={() => setMyAccountOpen(true)}
        /></ModalSuspense>
      )}

      {helpTopic && (
        <ModalSuspense>
          <HelpCenterModal
            initialTopic={helpTopic}
            onClose={() => setHelpTopic(null)}
            onStartTour={startTour}
            onOpenManual={section => { setHelpTopic(null); setManualSection(section || null); setMainView('manual'); }}
          />
        </ModalSuspense>
      )}

      {teamHoursOpen && (
        <ModalSuspense><TeamHoursModal
          initialProjectId={mainView === 'projectTabs' ? (activeProjectId || '') : ''}
          onClose={() => { setTeamHoursOpen(false); refreshPendingAdjustments(); }}
        /></ModalSuspense>
      )}

      {completionsOpen && (
        <ModalSuspense><CompletionsModal onClose={() => setCompletionsOpen(false)} /></ModalSuspense>
      )}
    </div>
    </CurrentUserProvider>
  );
}