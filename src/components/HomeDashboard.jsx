import { useState, useEffect, useMemo } from 'react';
import { useToast } from './Toast';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { supabase } from '../lib/supabaseClient';
import { useCurrentUser } from '../lib/currentUser';
import { formatDate, localDateString, todayLocal } from '../utils/format';
import { formatHours, formatMoney } from '../utils/resources';
import {
  AlertTriangleIcon, CalendarRangeIcon, InboxIcon, MeetingIcon, GanttIcon, ArrowRightIcon, CompassIcon, ClockIcon, CircleCheckIcon,
} from './icons/Icons';

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SOURCE_COLORS = { tarefa: '#0f8a6c', reuniao: '#3d6fb6', ajuste: '#e39b2d' };
const FALLBACK_AREA_COLORS = ['#0f8a6c', '#3d6fb6', '#e39b2d', '#8a5cc2', '#d1607a', '#3aa0a8', '#7d8ea0'];

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return localDateString(d);
}

function weekStart(iso) {
  const d = new Date(iso + 'T00:00:00');
  const dow = (d.getDay() + 6) % 7; // segunda = 0
  d.setDate(d.getDate() - dow);
  return localDateString(d);
}

// Tela inicial: o que está acontecendo na equipe agora — horas do mês por
// área, o ritmo das últimas semanas, previsto × realizado dos projetos e o
// que precisa de atenção (atrasos, entregas próximas, aprovações).
export default function HomeDashboard({
  onOpenProject, onOpenTeamHours, onStartTour, onTasksChanged, onOpenResources, onNewProject, onOpenMyAccount,
  homeReloadKey = 0, conflictCount = 0,
}) {
  const { userId, isManager } = useCurrentUser();
  const showToast = useToast();
  const [data, setData] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [busyTaskId, setBusyTaskId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const today = todayLocal();
      const now = new Date();
      const monthStart = localDateString(new Date(now.getFullYear(), now.getMonth(), 1));
      const prevMonthStart = localDateString(new Date(now.getFullYear(), now.getMonth() - 1, 1));
      // Mesmo período do mês anterior (1 até o mesmo dia), pra comparação justa no começo do mês.
      const lastDayPrev = new Date(now.getFullYear(), now.getMonth(), 0).getDate();
      const prevSamePeriodEnd = localDateString(new Date(now.getFullYear(), now.getMonth() - 1, Math.min(now.getDate(), lastDayPrev)));
      const weeksStart = weekStart(addDays(today, -7 * 9));
      const since = weeksStart < prevMonthStart ? weeksStart : prevMonthStart;

      const [entriesRes, summaryRes, tasksRes, meetingsRes, pendingRes, meRes] = await Promise.all([
        supabase.from('time_entries').select('hours, entry_date, source, area_id, project_id, work_areas(name, color)').gte('entry_date', since).limit(10000),
        supabase.rpc('project_hours_summary'),
        supabase.from('schedule_tasks').select('id, name, start_date, end_date, project_id, projects(name, is_archived)')
          .is('deleted_at', null).is('completed_at', null).lte('end_date', addDays(today, 14)).order('end_date', { ascending: true }).limit(200),
        supabase.from('activities').select('id, activity_date, description, duration_hours, person_name, project_id, projects(name)')
          .eq('type', 'reuniao').is('deleted_at', null).order('activity_date', { ascending: false }).limit(5),
        isManager
          ? supabase.from('hour_adjustments').select('id', { count: 'exact', head: true }).eq('status', 'pendente')
          : Promise.resolve({ count: 0 }),
        supabase.from('resources').select('id, name').eq('user_id', userId).is('deleted_at', null).maybeSingle(),
      ]);
      // Primeiros passos: o que ainda falta configurar num sistema novo.
      const [areasCount, peopleCount, projectsCount, tasksCount] = await Promise.all([
        supabase.from('work_areas').select('id', { count: 'exact', head: true }).neq('name', 'Sem área'),
        supabase.from('resources').select('id', { count: 'exact', head: true }).is('deleted_at', null),
        supabase.from('projects').select('id', { count: 'exact', head: true }),
        supabase.from('schedule_tasks').select('id', { count: 'exact', head: true }).is('deleted_at', null),
      ]);
      const setup = {
        areas: (areasCount.count || 0) > 0,
        people: (peopleCount.count || 0) > 0,
        me: Boolean(meRes.data?.id),
        project: (projectsCount.count || 0) > 0,
        task: (tasksCount.count || 0) > 0,
      };
      // Tarefas abertas em que eu sou recurso (pelo meu cadastro de pessoa).
      let myTasks = [];
      if (meRes.data?.id) {
        const { data: rows } = await supabase.from('schedule_task_resources')
          .select('hours, schedule_tasks(id, name, start_date, end_date, estimated_hours, completed_at, deleted_at, project_id, projects(name, is_archived))')
          .eq('resource_id', meRes.data.id);
        myTasks = (rows || [])
          .filter(r => r.schedule_tasks && !r.schedule_tasks.deleted_at && !r.schedule_tasks.completed_at && !r.schedule_tasks.projects?.is_archived)
          // Sem horas próprias na tarefa, o recurso recebe as horas estimadas (mesma regra do banco).
          .map(r => ({ ...r.schedule_tasks, my_hours: Number(r.hours ?? r.schedule_tasks.estimated_hours) || 0 }))
          .sort((a, b) => (a.end_date || '').localeCompare(b.end_date || ''));
      }
      if (cancelled) return;
      setData({
        today, monthStart, prevMonthStart, prevSamePeriodEnd, weeksStart,
        entries: entriesRes.data || [],
        summary: (summaryRes.data || []).filter(p => !p.is_archived),
        tasks: (tasksRes.data || []).filter(t => !t.projects?.is_archived),
        meetings: meetingsRes.data || [],
        pendingAdjustments: pendingRes.count || 0,
        myName: meRes.data?.name || null,
        myTasks,
        setup,
      });
    }
    load();
    return () => { cancelled = true; };
  }, [userId, isManager, reloadTick, homeReloadKey]);

  // Outra tela mudou dados (ex.: vínculo em Minha conta): recarrega o painel.
  useEffect(() => {
    const on = () => setReloadTick(t => t + 1);
    window.addEventListener('gp:data-changed', on);
    return () => window.removeEventListener('gp:data-changed', on);
  }, []);

  async function setTaskDone(task, done) {
    setBusyTaskId(task.id);
    const { error } = await supabase.from('schedule_tasks')
      .update({ completed_at: done ? new Date().toISOString() : null }).eq('id', task.id);
    setBusyTaskId(null);
    if (error) { showToast('Não foi possível atualizar a tarefa: ' + error.message, { variant: 'error' }); return; }
    setReloadTick(t => t + 1);
    onTasksChanged?.();
    window.dispatchEvent(new CustomEvent('gp:notifications-refresh'));
    if (done) {
      showToast(
        task.my_hours > 0
          ? `“${task.name}” concluída: ${formatHours(task.my_hours)} lançadas para você em ${task.projects?.name || 'no projeto'}`
          : `“${task.name}” concluída`,
        { actionLabel: 'Desfazer', onAction: () => setTaskDone(task, false) },
      );
    } else {
      showToast(`“${task.name}” reaberta; as horas foram retiradas`);
    }
  }

  const derived = useMemo(() => {
    if (!data) return null;
    const { entries, today, monthStart, prevMonthStart, prevSamePeriodEnd, weeksStart } = data;

    let monthTotal = 0; let prevTotal = 0;
    const areaMap = new Map();
    entries.forEach((e, i) => {
      const h = Number(e.hours);
      if (e.entry_date >= monthStart) {
        monthTotal += h;
        const key = e.area_id || 'sem';
        if (!areaMap.has(key)) areaMap.set(key, { name: e.work_areas?.name || 'Sem área', color: e.work_areas?.color, hours: 0, i });
        areaMap.get(key).hours += h;
      } else if (e.entry_date >= prevMonthStart && e.entry_date <= prevSamePeriodEnd) {
        prevTotal += h;
      }
    });
    const areas = Array.from(areaMap.values()).sort((a, b) => b.hours - a.hours)
      .map((a, idx) => ({ ...a, color: a.color || FALLBACK_AREA_COLORS[idx % FALLBACK_AREA_COLORS.length] }));

    const weeks = [];
    for (let w = weeksStart; w <= today; w = addDays(w, 7)) {
      weeks.push({ key: w, label: formatDate(w).slice(0, 5), tarefa: 0, reuniao: 0, ajuste: 0 });
    }
    const weekIdx = Object.fromEntries(weeks.map((w, i) => [w.key, i]));
    entries.forEach(e => {
      if (e.entry_date < weeksStart) return;
      const i = weekIdx[weekStart(e.entry_date)];
      if (i !== undefined) weeks[i][e.source] += Number(e.hours);
    });

    const overdue = data.tasks.filter(t => t.end_date < today);
    const upcoming = data.tasks.filter(t => t.end_date >= today);
    const atRisk = data.summary.filter(p => p.budget_hours && Number(p.realized_hours) > Number(p.budget_hours) * 0.9);
    const activeProjects = data.summary.length;

    return { monthTotal, prevTotal, areas, weeks, overdue, upcoming, atRisk, activeProjects };
  }, [data]);

  if (!data || !derived) return <HomeSkeleton />;

  const now = new Date();
  const monthName = MONTHS[now.getMonth()];
  const delta = derived.prevTotal > 0 ? Math.round(((derived.monthTotal - derived.prevTotal) / derived.prevTotal) * 100) : null;
  const firstName = data.myName ? data.myName.split(' ')[0] : null;

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <h1 className="home-title">{greeting()}{firstName ? ', ' + firstName : ''}</h1>
          <p className="home-sub">Como a equipe está em {monthName}, e o que pede atenção agora.</p>
        </div>
        <button className="secondary" onClick={() => onStartTour?.()}><CompassIcon width={15} /> Fazer o tour</button>
      </header>

      <FirstSteps
        setup={data.setup}
        isManager={isManager}
        onOpenResources={onOpenResources}
        onNewProject={onNewProject}
        onOpenMyAccount={onOpenMyAccount}
        onStartTour={onStartTour}
      />

      <section className="home-hero" data-tour="home-hero">
        <div className="home-hero-numbers">
          <span className="home-hero-label">Horas da equipe em {monthName}</span>
          <span className="home-hero-value">{formatHours(derived.monthTotal).replace('h', '')}<small>h</small></span>
          <span className="home-hero-delta">
            {delta === null
              ? 'Sem horas no mesmo período do mês passado'
              : `${delta >= 0 ? '+' : ''}${delta}% em relação ao mesmo período de ${MONTHS[(now.getMonth() + 11) % 12]} (${formatHours(derived.prevTotal)})`}
          </span>
        </div>
        <div className="home-hero-strip-wrap">
          <div className="home-hero-strip" role="img" aria-label="Horas do mês por área">
            {derived.areas.length === 0 ? <div className="home-hero-strip-empty">Nenhuma hora lançada neste mês ainda</div> : derived.areas.map(a => (
              <div
                key={a.name}
                className="home-hero-strip-seg"
                style={{ flexGrow: Math.max(a.hours, 0.0001), background: a.color }}
                title={`${a.name}: ${formatHours(a.hours)}`}
              />
            ))}
          </div>
          <ul className="home-hero-legend">
            {derived.areas.map(a => (
              <li key={a.name}><span className="dot" style={{ background: a.color }} />{a.name}<strong>{formatHours(a.hours)}</strong></li>
            ))}
          </ul>
        </div>
        <button className="home-hero-link" onClick={onOpenTeamHours}>Ver horas da equipe <ArrowRightIcon width={14} /></button>
      </section>

      <section className="home-signals" aria-label="Sinais">
        <Signal tone={derived.overdue.length ? 'risk' : 'ok'} icon={<AlertTriangleIcon width={16} />} value={derived.overdue.length} label={derived.overdue.length === 1 ? 'tarefa atrasada' : 'tarefas atrasadas'} />
        <Signal tone="neutral" icon={<CalendarRangeIcon width={16} />} value={derived.upcoming.length} label="entregas nos próximos 14 dias" />
        <Signal tone={derived.atRisk.length ? 'wait' : 'ok'} icon={<ClockIcon width={16} />} value={derived.atRisk.length} label={derived.atRisk.length === 1 ? 'projeto perto do orçamento' : 'projetos perto do orçamento'} />
        <Signal tone={conflictCount ? 'wait' : 'ok'} icon={<GanttIcon width={16} />} value={conflictCount} label={conflictCount === 1 ? 'projeto com conflito de agenda' : 'projetos com conflito de agenda'} />
        {isManager && (
          <Signal tone={data.pendingAdjustments ? 'wait' : 'ok'} icon={<InboxIcon width={16} />} value={data.pendingAdjustments} label={data.pendingAdjustments === 1 ? 'ajuste de horas para aprovar' : 'ajustes de horas para aprovar'} onClick={onOpenTeamHours} />
        )}
      </section>

      {data.myTasks && (
        <section className="home-panel home-mytasks" data-tour="my-tasks">
          <div className="home-panel-head">
            <h2>Minhas tarefas</h2>
            <span className="home-panel-hint">Ao concluir, as suas horas entram no projeto na hora.</span>
          </div>
          {data.myTasks.length === 0 ? (
            <p className="home-empty">Nenhuma tarefa aberta com você como recurso. Quando um gestor colocar você numa tarefa do cronograma, ela aparece aqui.</p>
          ) : (
            <ul className="home-list">
              {data.myTasks.slice(0, 8).map(t => {
                const late = t.end_date && t.end_date < data.today;
                return (
                  <li key={t.id} className="home-mytask">
                    <button className="home-list-row" onClick={() => onOpenProject(t.project_id, 'schedule')} title="Abrir no cronograma do projeto">
                      <span className={'home-date' + (late ? ' late' : '')}>{t.end_date ? formatDate(t.end_date).slice(0, 5) : '—'}</span>
                      <span className="home-list-main">
                        <strong>{t.name}</strong>
                        <small>{t.projects?.name}{t.my_hours ? ' · ' + formatHours(t.my_hours) + ' para você' : ''}</small>
                      </span>
                      {late && <span className="overdue-tag">Atrasada</span>}
                    </button>
                    <button
                      type="button"
                      className="home-done-btn"
                      onClick={() => setTaskDone(t, true)}
                      disabled={busyTaskId === t.id}
                      aria-label={'Concluir ' + t.name}
                    >
                      <CircleCheckIcon width={16} /> <span className="home-done-label">Concluir</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {data.myTasks.length > 8 && <p className="home-foot">E mais {data.myTasks.length - 8} no cronograma dos projetos.</p>}
        </section>
      )}

      <div className="home-grid">
        <section className="home-panel">
          <h2>Ritmo das últimas 10 semanas</h2>
          <div className="home-chart">
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={derived.weeks} margin={{ top: 8, right: 4, left: -18, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: 'var(--text-3)' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: 'var(--text-3)' }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip
                  cursor={{ fill: 'rgba(125,142,160,.12)' }}
                  formatter={(v, name) => [formatHours(v), { tarefa: 'Tarefas', reuniao: 'Reuniões', ajuste: 'Ajustes' }[name]]}
                  labelFormatter={l => 'Semana de ' + l}
                  contentStyle={{ borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontFamily: 'var(--font)', fontSize: 13 }}
                  labelStyle={{ color: 'var(--text)' }}
                />
                <Legend formatter={v => ({ tarefa: 'Tarefas', reuniao: 'Reuniões', ajuste: 'Ajustes' }[v])} iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="tarefa" stackId="h" fill={SOURCE_COLORS.tarefa} radius={[0, 0, 0, 0]} />
                <Bar dataKey="reuniao" stackId="h" fill={SOURCE_COLORS.reuniao} />
                <Bar dataKey="ajuste" stackId="h" fill={SOURCE_COLORS.ajuste} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="home-panel">
          <h2>Projetos: realizado × orçamento</h2>
          <ul className="home-projects">
            {data.summary.map(p => {
              const budget = Number(p.budget_hours) || 0;
              const realized = Number(p.realized_hours) || 0;
              const planned = Number(p.planned_hours) || 0;
              const ref = budget || planned || 1;
              const pct = Math.round((realized / ref) * 100);
              const over = budget && realized > budget;
              return (
                <li key={p.project_id}>
                  <button className="home-project" onClick={() => onOpenProject(p.project_id)}>
                    <span className="home-project-name">{p.project_name}</span>
                    <span className="home-project-bar">
                      <span className="planned" style={{ width: Math.min(100, (planned / ref) * 100) + '%' }} />
                      <span className={'realized' + (over ? ' over' : '')} style={{ width: Math.min(100, (realized / ref) * 100) + '%' }} />
                    </span>
                    <span className={'home-project-pct' + (over ? ' over' : '')}>
                      {formatHours(realized)}{budget ? ` de ${formatHours(budget)}` : ''}
                      <small>{budget ? `${pct}%` : 'sem orçamento'}</small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {isManager && data.summary.length > 0 && (
            <p className="home-foot">Custo realizado: {formatMoney(data.summary.reduce((s, p) => s + Number(p.realized_cost || 0), 0))}</p>
          )}
        </section>

        <section className="home-panel">
          <h2>Atrasadas e próximas entregas</h2>
          {data.tasks.length === 0 ? (
            <p className="home-empty">Nada vencendo nos próximos 14 dias.</p>
          ) : (
            <ul className="home-list">
              {[...derived.overdue, ...derived.upcoming].slice(0, 8).map(t => {
                const late = t.end_date < data.today;
                return (
                  <li key={t.id}>
                    <button className="home-list-row" onClick={() => onOpenProject(t.project_id, 'schedule')}>
                      <span className={'home-date' + (late ? ' late' : '')}>{formatDate(t.end_date).slice(0, 5)}</span>
                      <span className="home-list-main">
                        <strong>{t.name}</strong>
                        <small>{t.projects?.name}</small>
                      </span>
                      {late && <span className="overdue-tag">Atrasada</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="home-panel">
          <h2>Últimas reuniões</h2>
          {data.meetings.length === 0 ? (
            <p className="home-empty">Nenhuma reunião registrada ainda. Registre em Atividades, dentro do projeto — a duração vira horas para quem participou.</p>
          ) : (
            <ul className="home-list">
              {data.meetings.map(m => (
                <li key={m.id}>
                  <button className="home-list-row" onClick={() => onOpenProject(m.project_id, 'activities')}>
                    <span className="home-date"><MeetingIcon width={14} /></span>
                    <span className="home-list-main">
                      <strong>{m.description}</strong>
                      <small>{m.projects?.name} · {formatDate(m.activity_date)}{m.duration_hours ? ' · ' + formatHours(m.duration_hours) : ''}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function Signal({ tone, icon, value, label, onClick }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className={'home-signal tone-' + tone} onClick={onClick}>
      <span className="home-signal-icon">{icon}</span>
      <span className="home-signal-value">{value}</span>
      <span className="home-signal-label">{label}</span>
    </Tag>
  );
}

const FIRST_STEPS_HIDDEN_KEY = 'gp_first_steps_hidden';

// Lista de primeiros passos para quem começa com o sistema vazio. Some sozinha
// quando tudo está feito (ou quando a pessoa fecha).
function FirstSteps({ setup, isManager, onOpenResources, onNewProject, onOpenMyAccount, onStartTour }) {
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(FIRST_STEPS_HIDDEN_KEY) === '1'; } catch { return false; }
  });
  if (!setup || hidden) return null;
  const steps = [
    isManager && { key: 'areas', done: setup.areas, title: 'Cadastre as áreas de atuação', detail: 'Dev, QA, Gestão… com o custo da hora de cada uma.', cta: 'Abrir áreas', run: () => onOpenResources?.('areas') },
    isManager && { key: 'people', done: setup.people, title: 'Cadastre as pessoas da equipe', detail: 'Cada pessoa precisa de uma área. É ela que recebe as horas.', cta: 'Abrir pessoas', run: () => onOpenResources?.('pessoas') },
    { key: 'me', done: setup.me, title: 'Vincule o seu login à sua pessoa', detail: 'Assim as suas tarefas e horas aparecem para você.', cta: 'Minha conta', run: () => onOpenMyAccount?.() },
    isManager && { key: 'project', done: setup.project, title: 'Crie o primeiro projeto', detail: 'Com orçamento de horas e a equipe que vai trabalhar nele.', cta: 'Novo projeto', run: () => onNewProject?.() },
    { key: 'task', done: setup.task, title: 'Monte o cronograma', detail: 'Tarefas com horas e recursos. Concluir lança as horas.', cta: 'Ver como', run: () => onStartTour?.('projeto') },
  ].filter(Boolean);
  const doneCount = steps.filter(s => s.done).length;
  if (doneCount === steps.length) return null;

  function hide() {
    try { localStorage.setItem(FIRST_STEPS_HIDDEN_KEY, '1'); } catch { /* ignora */ }
    setHidden(true);
  }

  return (
    <section className="home-panel first-steps" aria-label="Primeiros passos">
      <div className="home-panel-head">
        <h2>Primeiros passos</h2>
        <span className="home-panel-hint">{doneCount} de {steps.length} feitos</span>
      </div>
      <div className="first-steps-bar" aria-hidden="true"><span style={{ width: (doneCount / steps.length) * 100 + '%' }} /></div>
      <ol className="first-steps-list">
        {steps.map(s => (
          <li key={s.key} className={s.done ? 'done' : ''}>
            <span className="first-steps-check" aria-hidden="true">{s.done ? <CircleCheckIcon width={18} /> : null}</span>
            <span className="first-steps-text">
              <strong>{s.title}</strong>
              <small>{s.done ? 'Feito' : s.detail}</small>
            </span>
            {!s.done && <button type="button" className="secondary small" onClick={s.run}>{s.cta}</button>}
          </li>
        ))}
      </ol>
      <button type="button" className="first-steps-hide" onClick={hide}>Não mostrar mais</button>
    </section>
  );
}

// Esqueleto no formato do painel enquanto os dados chegam.
function HomeSkeleton() {
  return (
    <div className="home" aria-busy="true" aria-label="Carregando o painel">
      <div className="sk sk-title" />
      <div className="sk sk-sub" />
      <div className="sk sk-hero" />
      <div className="home-signals">{[0, 1, 2, 3].map(i => <div key={i} className="sk sk-signal" />)}</div>
      <div className="home-grid"><div className="sk sk-panel" /><div className="sk sk-panel" /></div>
    </div>
  );
}
