import { useState, useMemo } from 'react';
import { FolderIcon, SearchIcon, PlusIcon, PencilIcon, XIcon, CalendarIcon, AlertTriangleIcon } from './icons/Icons';

export default function ProjectPickerModal({
  folders, projects, currentProjectId, pendingCounts, projectProgress, resourceConflictProjectIds,
  activeFolderScheduleId, onSelect, onClose,
  onNewFolder, onNewProjectInFolder, onRenameFolder, onDeleteFolder, onOpenFolderSchedule,
}) {
  const [filterText, setFilterText] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [expandedFolderIds, setExpandedFolderIds] = useState(() => new Set());
  const normalizedFilter = filterText.trim().toLowerCase();
  const NO_FOLDER_KEY = '__sem_pasta__';

  function toggleFolderCollapse(folderId) {
    setExpandedFolderIds(prev => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId); else next.add(folderId);
      return next;
    });
  }

  function matchesFilter(name) {
    return !normalizedFilter || (name || '').toLowerCase().includes(normalizedFilter);
  }

  const areaOptions = useMemo(() => {
    const map = new Map();
    projects.forEach(p => {
      if (p.area_id && p.areas?.name) map.set(p.area_id, p.areas.name);
    });
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [projects]);

  const activeProjects = useMemo(
    () => projects.filter(p => !p.is_archived && (!areaFilter || p.area_id === areaFilter)),
    [projects, areaFilter]
  );

  const topLevelProjects = useMemo(
    () => activeProjects.filter(p => !p.folder_id && matchesFilter(p.name)),
    [activeProjects, normalizedFilter]
  );

  const folderGroups = useMemo(() => {
    return folders
      .map(folder => {
        const allChildren = activeProjects.filter(p => p.folder_id === folder.id);
        const folderNameMatches = matchesFilter(folder.name);
        const children = normalizedFilter && !folderNameMatches
          ? allChildren.filter(p => matchesFilter(p.name))
          : allChildren;
        return { folder, children, visible: !normalizedFilter || folderNameMatches || children.length > 0 };
      })
      .filter(g => g.visible);
  }, [folders, activeProjects, normalizedFilter]);

  function handlePick(projectId) {
    onSelect(projectId);
    onClose();
  }

  function renderProjectItem(p) {
    const count = pendingCounts?.[p.id] || 0;
    const hasConflict = resourceConflictProjectIds?.has(p.id);
    const progress = projectProgress?.[p.id];
    return (
      <button
        key={p.id}
        className={'project-picker-item' + (p.id === currentProjectId ? ' active' : '')}
        onClick={() => handlePick(p.id)}
      >
        <span className="project-picker-item-name">
          {p.name}
          {hasConflict && (
            <span className="conflict-badge" title="Conflito de recurso">
              <AlertTriangleIcon width={11} height={11} />
            </span>
          )}
        </span>
        {count > 0 && <span className="pending-badge">{count}</span>}
        {progress !== null && progress !== undefined && (
          <span className="project-picker-item-progress" title={progress + '% dos itens de checklist do projeto concluídos'}>
            {progress}%
          </span>
        )}
      </button>
    );
  }

  const nothingFound = (normalizedFilter || areaFilter) && !topLevelProjects.length && !folderGroups.length;

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal project-picker-modal" onClick={e => e.stopPropagation()}>
        <div className="project-picker-header">
          <h3>Projetos</h3>
          <button className="secondary small" onClick={onNewFolder}><PlusIcon width={12} height={12} /> Nova pasta</button>
        </div>

        <div className="project-picker-filters">
          <label className="cs-search project-picker-search">
            <SearchIcon width={15} height={15} />
            <input
              type="search"
              placeholder="Buscar pasta ou projeto"
              value={filterText}
              onChange={e => setFilterText(e.target.value)}
              aria-label="Buscar pasta ou projeto"
              autoFocus
            />
          </label>
          {areaOptions.length > 0 && (
            <select className="cs-select project-picker-area-select" aria-label="Área de acesso" value={areaFilter} onChange={e => setAreaFilter(e.target.value)}>
              <option value="">Todas as áreas</option>
              {areaOptions.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}
        </div>

        <div className="project-picker-list">
          {nothingFound ? (
            <p className="sidebar-empty">Nada encontrado{normalizedFilter ? ' pra "' + filterText + '"' : ''}.</p>
          ) : (
            <>
              {folderGroups.map(({ folder, children }) => {
                const folderPending = children.reduce((sum, p) => sum + (pendingCounts?.[p.id] || 0), 0);
                const folderHasConflict = children.some(p => resourceConflictProjectIds?.has(p.id));
                const isOpen = normalizedFilter ? true : expandedFolderIds.has(folder.id);
                return (
                  <div key={folder.id} className="project-picker-folder">
                    <div className="project-picker-folder-name" onClick={() => toggleFolderCollapse(folder.id)}>
                      <span className="project-picker-folder-chevron">{isOpen ? '▾' : '▸'}</span>
                      <FolderIcon width={14} height={14} />
                      <span className="project-picker-folder-label">
                        {folder.name}
                        {folderHasConflict && (
                          <span className="conflict-badge" title="Conflito de recurso em algum projeto">
                            <AlertTriangleIcon width={11} height={11} />
                          </span>
                        )}
                      </span>
                      {folderPending > 0 && <span className="pending-badge">{folderPending}</span>}
                      <div className="project-picker-folder-actions">
                        <button className="icon-btn" onClick={e => { e.stopPropagation(); onNewProjectInFolder(folder.id); }} title="Novo projeto nesta pasta"><PlusIcon width={12} height={12} /></button>
                        <button
                          className={'icon-btn' + (activeFolderScheduleId === folder.id ? ' active' : '')}
                          onClick={e => { e.stopPropagation(); onOpenFolderSchedule(folder); }}
                          title="Cronograma desta pasta"
                        ><CalendarIcon width={12} height={12} /></button>
                        <button className="icon-btn" onClick={e => { e.stopPropagation(); onRenameFolder(folder); }} title="Renomear pasta"><PencilIcon width={12} height={12} /></button>
                        <button className="icon-btn delete-col" onClick={e => { e.stopPropagation(); onDeleteFolder(folder); }} title="Excluir pasta"><XIcon width={12} height={12} /></button>
                      </div>
                    </div>
                    {isOpen && (
                      children.length === 0 ? (
                        <p className="folder-empty">Nenhum projeto aqui ainda.</p>
                      ) : (
                        children.map(renderProjectItem)
                      )
                    )}
                  </div>
                );
              })}
              {topLevelProjects.length > 0 && (
                <div className="project-picker-folder">
                  {folderGroups.length > 0 && (
                    <div className="project-picker-folder-name" onClick={() => toggleFolderCollapse(NO_FOLDER_KEY)}>
                      <span className="project-picker-folder-chevron">
                        {(normalizedFilter ? true : expandedFolderIds.has(NO_FOLDER_KEY)) ? '▾' : '▸'}
                      </span>
                      <span className="project-picker-folder-label project-picker-folder-label-plain">Sem pasta</span>
                    </div>
                  )}
                  {(folderGroups.length === 0 || normalizedFilter || expandedFolderIds.has(NO_FOLDER_KEY)) && topLevelProjects.map(renderProjectItem)}
                </div>
              )}
            </>
          )}
        </div>

        <div className="actions">
          <button className="secondary" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>
  );
}