import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabaseClient';
import { useCurrentUser } from '../lib/currentUser';
import { formatDate, localDateString, todayLocal } from '../utils/format';
import { formatHours } from '../utils/resources';
import { BellIcon, AlertTriangleIcon, MeetingIcon, InboxIcon, CircleCheckIcon, LockIcon, CalendarRangeIcon, XIcon, VideoIcon } from './icons/Icons';

const SEEN_KEY = 'gp_notifications_seen_at';
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function readSeen() {
  try { return localStorage.getItem(SEEN_KEY) || ''; } catch { return ''; }
}

function signed(h) {
  const n = Number(h) || 0;
  return (n > 0 ? '+' : '') + formatHours(n);
}

// Avisos montados a partir do que já existe no banco (sem tabela própria):
// ajustes revisados, horas de reunião recebidas, tarefas atrasadas ou
// vencendo, e — para gestores — aprovações pendentes e mês por fechar.
async function loadNotifications({ userId, isManager }) {
  const today = todayLocal();
  const startOfToday = today + 'T00:00:00';
  const since = localDateString(new Date(Date.now() - 14 * 86400000));
  const items = [];

  const { data: me } = await supabase.from('resources').select('id').eq('user_id', userId).is('deleted_at', null).maybeSingle();
  const myId = me?.id;

  const jobs = [];
  if (myId) {
    jobs.push(
      supabase.from('hour_adjustments').select('id, hours, status, reviewed_at, review_note, project_id, projects(name)')
        .eq('resource_id', myId).neq('status', 'pendente').gte('reviewed_at', since).limit(20),
      supabase.from('time_entries').select('id, hours, created_at, entry_date, project_id, projects(name), activities(description)')
        .eq('resource_id', myId).eq('source', 'reuniao').gte('entry_date', since).order('created_at', { ascending: false }).limit(10),
      supabase.from('schedule_task_resources').select('schedule_tasks(id, name, end_date, completed_at, deleted_at, project_id, projects(name, is_archived))')
        .eq('resource_id', myId),
    );
  } else {
    jobs.push(Promise.resolve({ data: [] }), Promise.resolve({ data: [] }), Promise.resolve({ data: [] }));
  }
  if (isManager) {
    const now = new Date();
    const prevMonth = localDateString(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    jobs.push(
      supabase.from('hour_adjustments').select('id, created_at').eq('status', 'pendente').order('created_at', { ascending: false }).limit(50),
      supabase.from('hour_closures').select('month').eq('month', prevMonth).maybeSingle(),
    );
  }
  const [adjRes, meetRes, taskRes, pendRes, closeRes] = await Promise.all(jobs);

  (adjRes.data || []).forEach(a => items.push({
    id: 'adj-' + a.id + '-' + a.status,
    tone: a.status === 'aprovado' ? 'go' : 'risk',
    icon: a.status === 'aprovado' ? <CircleCheckIcon width={15} /> : <XIcon width={15} />,
    title: `Seu ajuste de ${signed(a.hours)} foi ${a.status}`,
    detail: [a.projects?.name, a.review_note].filter(Boolean).join(' · '),
    at: a.reviewed_at,
    action: { kind: 'teamHours' },
  }));

  (meetRes.data || []).forEach(e => items.push({
    id: 'meet-' + e.id,
    tone: 'info',
    icon: <MeetingIcon width={15} />,
    title: `Reunião: ${signed(e.hours)} para você`,
    detail: [e.activities?.description, e.projects?.name].filter(Boolean).join(' · '),
    at: e.created_at,
    action: { kind: 'project', projectId: e.project_id, tab: 'activities' },
  }));

  const tomorrow = localDateString(new Date(Date.now() + 86400000));
  (taskRes.data || []).map(r => r.schedule_tasks)
    .filter(t => t && !t.deleted_at && !t.completed_at && !t.projects?.is_archived && t.end_date && t.end_date <= tomorrow)
    .forEach(t => {
      const late = t.end_date < today;
      items.push({
        id: 'task-' + t.id + '-' + today,
        tone: late ? 'risk' : 'wait',
        icon: late ? <AlertTriangleIcon width={15} /> : <CalendarRangeIcon width={15} />,
        title: late ? `Tarefa atrasada: ${t.name}` : `Vence ${t.end_date === today ? 'hoje' : 'amanhã'}: ${t.name}`,
        detail: `${t.projects?.name || ''} · prazo ${formatDate(t.end_date)}`,
        at: startOfToday,
        action: { kind: 'project', projectId: t.project_id, tab: 'schedule' },
      });
    });

  // Atas do Meet esperando revisão (as que esta pessoa pode ver).
  const { data: meet } = await supabase.from('meet_imports').select('id, title, created_at').eq('status', 'pendente').order('created_at', { ascending: false }).limit(20);
  if (meet?.length) {
    items.push({
      id: 'meet-' + meet[0].id,
      tone: 'info',
      icon: <VideoIcon width={15} />,
      title: meet.length === 1 ? `Ata do Meet para revisar: ${meet[0].title || 'reunião'}` : `${meet.length} atas do Meet para revisar`,
      detail: 'Escolha o projeto e lance no Diário',
      at: meet[0].created_at,
      action: { kind: 'meetInbox' },
    });
  }

  if (isManager) {
    const pending = pendRes?.data || [];
    if (pending.length) {
      items.push({
        id: 'pend-' + pending[0].id,
        tone: 'wait',
        icon: <InboxIcon width={15} />,
        title: pending.length === 1 ? '1 ajuste de horas esperando sua aprovação' : `${pending.length} ajustes de horas esperando sua aprovação`,
        detail: 'Horas da equipe › Ajustes',
        at: pending[0].created_at,
        action: { kind: 'teamHours' },
      });
    }
    const now = new Date();
    if (!closeRes?.data && now.getDate() >= 3) {
      items.push({
        id: 'close-' + today,
        tone: 'wait',
        icon: <LockIcon width={15} />,
        title: `As horas de ${MONTHS[(now.getMonth() + 11) % 12]} ainda estão abertas`,
        detail: 'Feche o mês para congelar os lançamentos.',
        at: startOfToday,
        action: { kind: 'teamHours' },
      });
    }
  }

  return items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

export default function NotificationsBell({ onOpenProject, onOpenTeamHours, onOpenMeetInbox, variant = 'sidebar' }) {
  const { userId, isManager } = useCurrentUser();
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [seenAt, setSeenAt] = useState(readSeen);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);

  const refresh = useCallback(() => {
    if (!userId) return;
    loadNotifications({ userId, isManager }).then(setItems).catch(err => console.error('Avisos:', err));
  }, [userId, isManager]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 120000);
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    window.addEventListener('gp:data-changed', onFocus);
    window.addEventListener('gp:notifications-refresh', onFocus);
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); window.removeEventListener('gp:data-changed', onFocus); window.removeEventListener('gp:notifications-refresh', onFocus); };
  }, [refresh]);

  useEffect(() => {
    if (!open) return undefined;
    function onKey(e) { if (e.key === 'Escape') setOpen(false); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const unread = items.filter(i => !seenAt || String(i.at) > seenAt).length;

  function toggle() {
    if (open) { setOpen(false); return; }
    const r = btnRef.current?.getBoundingClientRect();
    if (r) {
      const width = Math.min(360, window.innerWidth - 16);
      const left = Math.min(Math.max(8, variant === 'topbar' ? r.right - width : r.left), window.innerWidth - width - 8);
      setPos({ top: r.bottom + 8, left, width });
    }
    setOpen(true);
    refresh();
  }

  function markAllSeen() {
    const now = new Date().toISOString();
    try { localStorage.setItem(SEEN_KEY, now); } catch { /* ignora */ }
    setSeenAt(now);
  }

  function go(item) {
    setOpen(false);
    if (item.action?.kind === 'project') onOpenProject?.(item.action.projectId, item.action.tab);
    else if (item.action?.kind === 'teamHours') onOpenTeamHours?.();
    else if (item.action?.kind === 'meetInbox') onOpenMeetInbox?.();
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        data-keep-nav
        className={'notif-btn notif-btn-' + variant}
        onClick={toggle}
        aria-label={unread ? `Avisos: ${unread} novo(s)` : 'Avisos'}
        aria-expanded={open}
        title="Avisos"
      >
        <BellIcon width={variant === 'topbar' ? 19 : 16} />
        {unread > 0 && <span className="notif-count">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && pos && createPortal(
        <>
          <div className="notif-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="notif-pop" role="dialog" aria-label="Avisos" style={{ top: pos.top, left: pos.left, width: pos.width }}>
            <div className="notif-head">
              <strong>Avisos</strong>
              {unread > 0 && <button type="button" className="notif-mark" onClick={markAllSeen}>Marcar como lidos</button>}
            </div>
            {items.length === 0 ? (
              <p className="notif-empty">Nada por aqui. Quando você receber horas de uma reunião, tiver um ajuste revisado ou uma tarefa vencendo, o aviso aparece aqui.</p>
            ) : (
              <ul className="notif-list">
                {items.map(i => {
                  const isNew = !seenAt || String(i.at) > seenAt;
                  return (
                    <li key={i.id}>
                      <button type="button" className={'notif-item' + (isNew ? ' is-new' : '')} onClick={() => go(i)}>
                        <span className={'notif-icon tone-' + i.tone}>{i.icon}</span>
                        <span className="notif-text">
                          <span className="notif-title">{i.title}</span>
                          {i.detail && <span className="notif-detail">{i.detail}</span>}
                        </span>
                        {isNew && <span className="notif-dot" aria-label="Novo" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>,
        document.body
      )}
    </>
  );
}
