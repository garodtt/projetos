import { HelpIcon } from './icons/Icons';
import { openHelp } from '../utils/help';

// Tela vazia que orienta: o que é esta área, como começar e onde aprender mais.
export default function EmptyState({ icon, title, children, action, helpTopic }) {
  return (
    <div className="empty-guide">
      {icon && <div className="empty-guide-icon">{icon}</div>}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      <div className="empty-guide-actions">
        {action}
        {helpTopic && (
          <button type="button" className="secondary small" onClick={() => openHelp(helpTopic)}>
            <HelpIcon width={14} /> Como funciona
          </button>
        )}
      </div>
    </div>
  );
}

// "?" discreto ao lado de um título de seção.
export function HelpLink({ topic, label = 'Ajuda sobre esta tela' }) {
  return (
    <button type="button" className="help-link" onClick={() => openHelp(topic)} title={label} aria-label={label}>
      <HelpIcon width={16} />
    </button>
  );
}
