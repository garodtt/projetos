import { useState, useMemo } from 'react';
import { useCurrentUser } from '../lib/currentUser';
import { useModalShortcuts } from '../hooks/useModalShortcuts';
import { topicsForRole, topicText } from '../help/helpContent';
import { slugify } from '../help/manualSlug';
import {
  CompassIcon, DashboardIcon, FolderIcon, MeetingIcon, KanbanIcon, GanttIcon, ClockIcon, InboxIcon, LockIcon,
  UsersIcon, CalendarIcon, SearchIcon, HelpIcon, XIcon, InfoIcon, AlertTriangleIcon, BookIcon, VideoIcon,
} from './icons/Icons';

const ICONS = {
  compass: CompassIcon, dashboard: DashboardIcon, folder: FolderIcon, meeting: MeetingIcon, kanban: KanbanIcon,
  gantt: GanttIcon, clock: ClockIcon, inbox: InboxIcon, lock: LockIcon, users: UsersIcon, calendar: CalendarIcon,
  search: SearchIcon, help: HelpIcon, video: VideoIcon,
};

// Central de ajuda: o manual dentro do sistema, por assunto, com busca.
// O conteúdo vem de src/help/helpContent.js e se adapta ao papel de quem lê.
// Tópico da ajuda → seção do manual completo.
const MANUAL_SECTION = {
  inicio: 'Primeiro acesso', painel: 'Primeiro acesso', projetos: 'Projetos e pastas', atividades: 'Atividades e reuniões',
  kanban: 'Quadro de tarefas (Kanban)', cronograma: 'Cronograma (Gantt)', horas: 'Horas da equipe', ajustes: 'Horas da equipe',
  fechamento: 'Horas da equipe', recursos: 'Pessoas, áreas e administração', permissoes: 'Papéis e permissões',
  calendario: 'Cronograma (Gantt)', atalhos: 'Primeiro acesso', faq: 'Perguntas frequentes',
  google: 'Google Drive e Meet',
};

export default function HelpCenterModal({ initialTopic = 'inicio', onClose, onStartTour, onOpenManual }) {
  const { role } = useCurrentUser();
  const topics = useMemo(() => topicsForRole(role || 'usuario'), [role]);
  const [activeId, setActiveId] = useState(initialTopic);
  const [query, setQuery] = useState('');

  useModalShortcuts(onClose, null);

  const q = query.trim().toLowerCase();
  const visible = q ? topics.filter(t => topicText(t).toLowerCase().includes(q)) : topics;
  const active = topics.find(t => t.id === activeId) || topics[0];

  return (
    <div className="overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal help-modal" role="dialog" aria-label="Central de ajuda">
        <aside className="help-nav">
          <div className="help-nav-head">
            <BookIcon width={18} />
            <strong>Central de ajuda</strong>
          </div>
          <label className="help-search">
            <SearchIcon width={14} />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar na ajuda" aria-label="Buscar na ajuda" />
          </label>
          <nav>
            {visible.map(t => {
              const Icon = ICONS[t.icon] || HelpIcon;
              return (
                <button key={t.id} className={'help-nav-item' + (t.id === active.id ? ' active' : '')} onClick={() => setActiveId(t.id)}>
                  <Icon width={15} />
                  <span>{t.title}</span>
                </button>
              );
            })}
            {visible.length === 0 && <p className="help-nav-empty">Nada encontrado para "{query}".</p>}
          </nav>
          {onOpenManual && (
            <button type="button" className="help-manual-btn" onClick={() => onOpenManual()}>
              <BookIcon width={16} />
              <span><strong>Manual completo</strong><small>Tudo em uma página, com índice e PDF</small></span>
            </button>
          )}
          <div className="help-tours">
            <button className="secondary small" onClick={() => onStartTour('geral')}><CompassIcon width={14} /> Tour geral</button>
            <button className="secondary small" onClick={() => onStartTour('projeto')}><CompassIcon width={14} /> Tour do projeto</button>
          </div>
        </aside>

        <article className="help-content">
          <button className="icon-btn help-close" onClick={onClose} aria-label="Fechar ajuda"><XIcon width={18} /></button>
          <h2>{active.title}</h2>
          <p className="help-summary">{active.summary}</p>
          {onOpenManual && MANUAL_SECTION[active.id] && (
            <button type="button" className="help-to-manual" onClick={() => onOpenManual(slugify(MANUAL_SECTION[active.id]))}>
              <BookIcon width={14} /> Ver no manual completo
            </button>
          )}
          {active.body.map((b, i) => {
            if (b.h) return <h3 key={i}>{b.h}</h3>;
            if (b.p) return <p key={i}>{b.p}</p>;
            if (b.steps) return <ol key={i} className="help-steps">{b.steps.map((s, j) => <li key={j}>{s}</li>)}</ol>;
            if (b.list) return <ul key={i} className="help-list">{b.list.map((s, j) => <li key={j}>{s}</li>)}</ul>;
            if (b.note) {
              const Icon = b.tone === 'warn' ? AlertTriangleIcon : InfoIcon;
              return <div key={i} className={'help-note tone-' + (b.tone || 'info')}><Icon width={16} /><span>{b.note}</span></div>;
            }
            return null;
          })}
        </article>
      </div>
    </div>
  );
}
