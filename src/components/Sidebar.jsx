import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabaseClient';
import { useToast } from './Toast';
import TextPromptModal from './TextPromptModal';
import ProjectPickerModal from './ProjectPickerModal';
import {
  FolderIcon, CalendarIcon, SearchIcon, TrashIcon, UsersIcon, AlertTriangleIcon,
  SettingsIcon, ArchiveIcon, UserCircleIcon, PlusIcon, CheckSquareIcon,
  ChevronIcon, LogOutIcon, ClockIcon, DashboardIcon, HelpIcon, MoonIcon, SunIcon, VideoIcon,
} from './icons/Icons';
import { isDarkNow, setThemePref } from '../utils/theme';
import { showAlert } from '../utils/dialog';
import useMediaQuery from '../hooks/useMediaQuery';
import NotificationsBell from './NotificationsBell';

const COLLAPSED_KEY = 'gp_sidebar_collapsed';

export default function Sidebar({
  projects, loading, pendingCounts, projectProgress, currentProjectId, onSelect, onNewProject,
  onOpenGlobalSchedule, onOpenFolderSchedule, isGlobalScheduleActive, activeFolderScheduleId,
  onOpenSearch, onOpenTrash, onOpenArchived, onOpenResources, onOpenConflicts, onOpenTeamHours,
  onOpenHome, isHomeActive, onOpenHelp, pendingAdjustments = 0, pendingMeet = 0, onOpenMeetInbox, showMeetInbox = false,
  resourceConflictProjectIds, isAdmin, onOpenAdminPanel, canSeeCompletions, onOpenCompletions, userEmail, onLogout, onOpenMyAccount,
}) {
  const showToast = useToast();
  const [folders, setFolders] = useState([]);
  const [textPromptConfig, setTextPromptConfig] = useState(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [collapsedPref, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSED_KEY) === '1'; } catch { return false; }
  });
  // No celular o menu vira uma gaveta e sempre abre completo.
  const isMobile = useMediaQuery('(max-width: 768px)');
  const [dark, setDark] = useState(isDarkNow);
  useEffect(() => {
    const onTheme = e => setDark(e.detail === 'dark');
    window.addEventListener('gp:theme', onTheme);
    return () => window.removeEventListener('gp:theme', onTheme);
  }, []);
  const themeToggle = (
    <button
      type="button"
      data-keep-nav
      className="sidebar-theme-btn"
      onClick={() => setThemePref(dark ? 'claro' : 'escuro')}
      title={dark ? 'Mudar para o modo claro' : 'Mudar para o modo escuro'}
      aria-label={dark ? 'Mudar para o modo claro' : 'Mudar para o modo escuro'}
    >
      {dark ? <SunIcon width={15} /> : <MoonIcon width={15} />}
    </button>
  );
  const collapsed = collapsedPref && !isMobile;

  function toggleCollapsed() {
    setCollapsed(prev => {
      const next = !prev;
      try { localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0'); } catch { /* ignora se bloqueado */ }
      return next;
    });
  }

  const loadFolders = useCallback(async () => {
    const { data, error } = await supabase.from('folders').select('*').is('deleted_at', null).order('created_at', { ascending: false });
    if (error) { showAlert('Erro ao carregar pastas: ' + error.message); return; }
    setFolders(data);
  }, []);

  useEffect(() => { loadFolders(); }, [loadFolders]);

  function openAddFolderPrompt() {
    setTextPromptConfig({
      title: 'Nova pasta',
      label: 'Nome da pasta',
      initialValue: '',
      confirmLabel: 'Criar',
      onConfirm: async (value) => {
        setTextPromptConfig(null);
        const { error } = await supabase.from('folders').insert({ name: value });
        if (error) { showAlert('Erro ao criar pasta: ' + error.message); return; }
        showToast('Pasta criada');
        loadFolders();
      },
    });
  }

  function openRenameFolderPrompt(folder) {
    setTextPromptConfig({
      title: 'Renomear pasta',
      label: 'Nome da pasta',
      initialValue: folder.name,
      confirmLabel: 'Salvar',
      onConfirm: async (value) => {
        setTextPromptConfig(null);
        const { error } = await supabase.from('folders').update({ name: value }).eq('id', folder.id);
        if (error) { showAlert('Erro ao renomear pasta: ' + error.message); return; }
        showToast('Pasta renomeada');
        loadFolders();
      },
    });
  }

  async function deleteFolder(folder) {
    const hasProjects = projects.some(p => p.folder_id === folder.id);
    if (hasProjects) { showAlert('Mova os projetos pra fora dessa pasta antes de excluí-la.'); return; }
    const { error } = await supabase.from('folders').update({ deleted_at: new Date().toISOString() }).eq('id', folder.id);
    if (error) { showAlert('Erro ao excluir pasta: ' + error.message); return; }
    showToast('Pasta excluída', {
      actionLabel: 'Desfazer',
      onAction: async () => {
        await supabase.from('folders').update({ deleted_at: null }).eq('id', folder.id);
        loadFolders();
      },
    });
    loadFolders();
  }

  function handleNewProjectInFolder(folderId) {
    setPickerOpen(false);
    onNewProject(folderId);
  }

  function handleOpenFolderSchedule(folder) {
    setPickerOpen(false);
    onOpenFolderSchedule(folder);
  }

  const activeProjects = projects.filter(p => !p.is_archived);
  const archivedCount = projects.length - activeProjects.length;
  const currentProject = activeProjects.find(p => p.id === currentProjectId);
  const currentPending = currentProjectId ? (pendingCounts?.[currentProjectId] || 0) : 0;
  const currentHasConflict = currentProjectId ? resourceConflictProjectIds?.has(currentProjectId) : false;

  // As janelas abertas pela barra lateral vão direto para o <body>: a barra
  // é fixa (sticky) e prenderia a janela na camada dela, por baixo do conteúdo.
  const pickerModal = pickerOpen && createPortal(
    <ProjectPickerModal
      folders={folders}
      projects={projects}
      currentProjectId={currentProjectId}
      pendingCounts={pendingCounts}
      projectProgress={projectProgress}
      resourceConflictProjectIds={resourceConflictProjectIds}
      activeFolderScheduleId={activeFolderScheduleId}
      onSelect={onSelect}
      onClose={() => setPickerOpen(false)}
      onNewFolder={() => { setPickerOpen(false); openAddFolderPrompt(); }}
      onNewProjectInFolder={handleNewProjectInFolder}
      onRenameFolder={folder => { setPickerOpen(false); openRenameFolderPrompt(folder); }}
      onDeleteFolder={folder => { setPickerOpen(false); deleteFolder(folder); }}
      onOpenFolderSchedule={handleOpenFolderSchedule}
    />,
    document.body
  );

  const promptModal = textPromptConfig && createPortal(
    <TextPromptModal
      title={textPromptConfig.title}
      label={textPromptConfig.label}
      initialValue={textPromptConfig.initialValue}
      confirmLabel={textPromptConfig.confirmLabel}
      onConfirm={textPromptConfig.onConfirm}
      onClose={() => setTextPromptConfig(null)}
    />,
    document.body
  );

  if (collapsed) {
    return (
      <aside className="sidebar sidebar-collapsed">
        <button className="sidebar-icon-btn" onClick={toggleCollapsed} title="Expandir menu" aria-label="Expandir menu">
          <ChevronIcon direction="right" width={16} height={16} />
        </button>
        <NotificationsBell onOpenProject={onSelect} onOpenTeamHours={onOpenTeamHours} onOpenMeetInbox={onOpenMeetInbox} variant="collapsed" />
        <button className={'sidebar-icon-btn' + (isHomeActive ? ' active' : '')} onClick={onOpenHome} title="Início" aria-label="Início"><DashboardIcon width={17} height={17} /></button>
        <button className="sidebar-icon-btn" onClick={() => onNewProject()} title="Novo projeto" aria-label="Novo projeto"><PlusIcon width={17} height={17} /></button>
        <button className="sidebar-icon-btn" onClick={() => setPickerOpen(true)} title="Projetos" aria-label="Projetos"><FolderIcon width={17} height={17} /></button>
        <button
          className={'sidebar-icon-btn' + (isGlobalScheduleActive ? ' active' : '')}
          onClick={onOpenGlobalSchedule}
          title="Cronograma Geral"
          aria-label="Cronograma Geral"
        ><CalendarIcon width={17} height={17} /></button>

        <div className="sidebar-collapsed-divider" />

        <button className="sidebar-icon-btn" onClick={onOpenSearch} title="Buscar (Ctrl + K)" aria-label="Buscar"><SearchIcon width={17} height={17} /></button>
        <button className="sidebar-icon-btn" onClick={onOpenTrash} title="Lixeira" aria-label="Lixeira"><TrashIcon width={17} height={17} /></button>
        <button className="sidebar-icon-btn" onClick={onOpenResources} title="Recursos" aria-label="Recursos"><UsersIcon width={17} height={17} /></button>
        <button className="sidebar-icon-btn sidebar-icon-btn-badged" onClick={onOpenTeamHours} title="Horas da equipe" aria-label="Horas da equipe">
          <ClockIcon width={17} height={17} />
          {pendingAdjustments > 0 && <span className="sidebar-dot" />}
        </button>
        {showMeetInbox && (
          <button className="sidebar-icon-btn sidebar-icon-btn-badged" onClick={onOpenMeetInbox} title="Atas do Meet" aria-label="Atas do Meet">
            <VideoIcon width={17} height={17} />
            {pendingMeet > 0 && <span className="sidebar-dot" />}
          </button>
        )}
        <button className="sidebar-icon-btn" onClick={onOpenConflicts} title="Conflitos" aria-label="Conflitos"><AlertTriangleIcon width={17} height={17} /></button>
        {isAdmin && (
          <button className="sidebar-icon-btn" onClick={onOpenAdminPanel} title="Administração" aria-label="Administração"><SettingsIcon width={17} height={17} /></button>
        )}
        {canSeeCompletions && (
          <button className="sidebar-icon-btn" onClick={onOpenCompletions} title="Conclusões" aria-label="Conclusões"><CheckSquareIcon width={17} height={17} /></button>
        )}

        <div className="sidebar-collapsed-spacer" />

        {themeToggle}
        <button className="sidebar-icon-btn" onClick={onOpenHelp} title="Ajuda" aria-label="Ajuda"><HelpIcon width={17} height={17} /></button>
        {userEmail && (
          <button className="sidebar-icon-btn" onClick={onOpenMyAccount} title={userEmail} aria-label="Minha conta"><UserCircleIcon width={17} height={17} /></button>
        )}
        <button className="sidebar-icon-btn" onClick={onLogout} title="Sair" aria-label="Sair"><LogOutIcon width={17} height={17} /></button>

        {promptModal}
        {pickerModal}
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-title-row">
        <span className="sidebar-title"><FolderIcon width={19} height={19} className="sidebar-title-icon" /> Projetos</span>
        {!isMobile && <NotificationsBell onOpenProject={onSelect} onOpenTeamHours={onOpenTeamHours} onOpenMeetInbox={onOpenMeetInbox} />}
        <button className="sidebar-icon-btn sidebar-collapse-btn" onClick={toggleCollapsed} title="Recolher menu" aria-label="Recolher menu">
          <ChevronIcon direction="left" width={16} height={16} />
        </button>
      </div>
      <div className="sidebar-actions">
        <button className="new-project-btn" data-tour="new-project" onClick={() => onNewProject()}><PlusIcon width={15} height={15} /> Novo projeto</button>

        <button className="sidebar-open-picker-btn" data-tour="open-projects" onClick={() => setPickerOpen(true)}>
          <FolderIcon width={15} height={15} /> Ver projetos e pastas
        </button>

        <nav className="sidebar-nav" aria-label="Navegação">
          <button className={'sidebar-icon-row-btn' + (isHomeActive ? ' active' : '')} onClick={onOpenHome}>
            <DashboardIcon width={16} height={16} /> Início
          </button>
          <button
            data-tour="global-schedule"
            className={'sidebar-icon-row-btn sidebar-schedule-general-btn' + (isGlobalScheduleActive ? ' active' : '')}
            onClick={onOpenGlobalSchedule}
          >
            <CalendarIcon width={16} height={16} /> Cronograma geral
          </button>
          <button className="sidebar-icon-row-btn sidebar-schedule-general-btn" data-tour="team-hours" onClick={onOpenTeamHours}>
            <ClockIcon width={16} height={16} /> Horas da equipe
            {pendingAdjustments > 0 && (
              <span className="sidebar-count-badge" title={pendingAdjustments + ' ajuste(s) de horas esperando aprovação'}>{pendingAdjustments}</span>
            )}
          </button>
          {showMeetInbox && (
            <button className="sidebar-icon-row-btn sidebar-schedule-general-btn" data-tour="meet-inbox" onClick={onOpenMeetInbox}>
              <VideoIcon width={16} height={16} /> Atas do Meet
              {pendingMeet > 0 && (
                <span className="sidebar-count-badge" title={pendingMeet + ' reunião(ões) esperando revisão'}>{pendingMeet}</span>
              )}
            </button>
          )}
        </nav>

        <button type="button" className="sidebar-tools-toggle" data-keep-nav data-tour="more-options" aria-expanded={toolsOpen} onClick={() => setToolsOpen(o => !o)}>
          <ChevronIcon direction={toolsOpen ? 'down' : 'right'} width={14} /> Mais opções
        </button>
        {toolsOpen && (
          <div className="sidebar-utility-list">
            <button className="sidebar-utility-btn" onClick={onOpenSearch}><SearchIcon width={14} height={14} /> Buscar <kbd className="sidebar-kbd">Ctrl K</kbd></button>
            <button className="sidebar-utility-btn" onClick={onOpenTrash}><TrashIcon width={14} height={14} /> Lixeira</button>
            <button className="sidebar-utility-btn" onClick={onOpenResources}><UsersIcon width={14} height={14} /> Recursos (pessoas)</button>
            <button className="sidebar-utility-btn" onClick={onOpenConflicts}><AlertTriangleIcon width={14} height={14} /> Conflitos</button>
            {isAdmin && (
              <button className="sidebar-utility-btn" onClick={onOpenAdminPanel}><SettingsIcon width={14} height={14} /> Administração</button>
            )}
            {canSeeCompletions && (
              <button className="sidebar-utility-btn" onClick={onOpenCompletions}><CheckSquareIcon width={14} height={14} /> Conclusões</button>
            )}
          </div>
        )}
      </div>

      <div className="sidebar-current-project-box">
        <span className="sidebar-current-project-label">Projeto atual</span>
        {currentProject ? (
          <>
            <button className="sidebar-current-project-name" onClick={() => setPickerOpen(true)}>
              {currentProject.name}
              {currentHasConflict && (
                <span className="conflict-badge" title="Conflito de recurso">
                  <AlertTriangleIcon width={11} height={11} />
                </span>
              )}
              {currentPending > 0 && <span className="pending-badge">{currentPending}</span>}
            </button>
            {(() => {
              const progress = projectProgress?.[currentProject.id];
              if (progress === null || progress === undefined) {
                return <p className="sidebar-project-progress-empty">Sem itens de checklist ainda pra medir progresso.</p>;
              }
              return (
                <div className="sidebar-project-progress-row" title={progress + '% dos itens de checklist do projeto concluídos'}>
                  <div className="sidebar-project-progress-bar">
                    <div className="sidebar-project-progress-fill" style={{ width: progress + '%' }} />
                  </div>
                  <span className="sidebar-project-progress-text">{progress}%</span>
                </div>
              );
            })()}
          </>
        ) : (
          <p className="sidebar-empty">Nenhum projeto selecionado ainda.</p>
        )}
      </div>

      <div className="sidebar-collapsed-spacer" />

      <div className="sidebar-help-row" data-tour="help">
        <button className="sidebar-icon-row-btn" onClick={onOpenHelp} title="Central de ajuda e tours guiados"><HelpIcon width={16} height={16} /> Ajuda e tour</button>
      </div>

      {archivedCount > 0 && (
        <button className="archived-link" onClick={onOpenArchived}><ArchiveIcon width={13} height={13} /> Arquivados ({archivedCount})</button>
      )}

      {userEmail && (
        <div className="sidebar-user-row">
          <button className="sidebar-user-email" title="Minha conta" onClick={onOpenMyAccount}>
            <UserCircleIcon width={16} height={16} /> <span className="sidebar-user-email-text">{userEmail}</span>
          </button>
          {themeToggle}
          <button className="sidebar-logout-btn" onClick={onLogout}>Sair</button>
        </div>
      )}

      {promptModal}
      {pickerModal}
    </aside>
  );
}