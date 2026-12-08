import { supabase } from '../lib/supabaseClient';
import { formatDate, todayLocal } from './format';
import { formatHours } from './resources';
import { showAlert } from './dialog';

// Relatório de status do projeto em PDF — pensado pra mandar ao cliente ou
// levar numa reunião: andamento, previsto × realizado, o que está atrasado,
// próximas entregas, horas por área/pessoa e últimas reuniões.
// (Custo só entra se includeCost = true, ou seja, se quem gera é gestor.)

const INK = [29, 43, 58];
const TEXT2 = [77, 93, 110];
const TEXT3 = [125, 142, 160];
const LINE = [226, 230, 235];
const GO = [15, 138, 108];
const RISK = [209, 67, 67];
const PLANNED = [201, 230, 220];

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  const p = x => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function gather(projectId) {
  const [projRes, tasksRes, entriesRes, meetingsRes, summaryRes, cardsRes] = await Promise.all([
    supabase.from('projects').select('*').eq('id', projectId).single(),
    supabase.from('schedule_tasks').select('id, name, start_date, end_date, completed_at, estimated_hours, level, position')
      .eq('project_id', projectId).is('deleted_at', null).order('position', { ascending: true }),
    supabase.from('time_entries').select('hours, hourly_rate, source, resources(name), work_areas(name)').eq('project_id', projectId).limit(10000),
    supabase.from('activities').select('activity_date, description, duration_hours, person_name')
      .eq('project_id', projectId).eq('type', 'reuniao').is('deleted_at', null).order('activity_date', { ascending: false }).limit(5),
    supabase.rpc('project_hours_summary'),
    supabase.from('versions').select('checklist').eq('project_id', projectId).is('deleted_at', null),
  ]);
  if (projRes.error) throw projRes.error;
  return {
    project: projRes.data,
    tasks: tasksRes.data || [],
    entries: entriesRes.data || [],
    meetings: meetingsRes.data || [],
    summary: (summaryRes.data || []).find(r => r.project_id === projectId) || null,
    cards: cardsRes.data || [],
  };
}

export async function exportProjectReportPdf(projectId, { includeCost = false } = {}) {
  let data;
  try {
    data = await gather(projectId);
  } catch (e) {
    showAlert('Não foi possível montar o relatório: ' + (e.message || e));
    return;
  }
  const { jsPDF } = await import('jspdf');
  const { project, tasks, entries, meetings, summary, cards } = data;
  const today = todayLocal();

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 16;
  const CW = W - M * 2;
  let y = M;

  const setColor = c => doc.setTextColor(c[0], c[1], c[2]);
  const ensure = need => { if (y + need > H - 16) { doc.addPage(); y = M; } };
  const text = (str, x, yy, opts = {}) => doc.text(String(str ?? ''), x, yy, opts);
  const section = title => {
    ensure(14);
    y += 4;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); setColor(INK);
    text(title, M, y);
    y += 2;
    doc.setDrawColor(LINE[0], LINE[1], LINE[2]); doc.setLineWidth(0.3); doc.line(M, y, W - M, y);
    y += 6;
  };

  // ---------- Cabeçalho ----------
  doc.setFillColor(INK[0], INK[1], INK[2]);
  doc.rect(0, 0, W, 34, 'F');
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(169, 182, 195);
  text('Relatório de status do projeto', M, 12);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(19); doc.setTextColor(255, 255, 255);
  text(project.name, M, 22);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(169, 182, 195);
  text(`Versão ${project.version_major}.${project.version_minor}.${project.version_patch}  ·  gerado em ${formatDate(today)}`, M, 29);
  y = 44;

  if (project.description) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); setColor(TEXT2);
    const lines = doc.splitTextToSize(project.description, CW);
    text(lines, M, y); y += lines.length * 4.6 + 2;
  }

  // ---------- Números ----------
  const done = tasks.filter(t => t.completed_at).length;
  const byDate = (a, b) => (a.end_date < b.end_date ? -1 : a.end_date > b.end_date ? 1 : 0);
  const overdue = tasks.filter(t => !t.completed_at && t.end_date < today).sort(byDate);
  const upcoming = tasks.filter(t => !t.completed_at && t.end_date >= today && t.end_date <= addDays(today, 21)).sort(byDate);
  let ckDone = 0; let ckTotal = 0;
  cards.forEach(c => { (c.checklist || []).forEach(i => { ckTotal++; if (i.done) ckDone++; }); });
  const realized = Number(summary?.realized_hours || 0);
  const planned = Number(summary?.planned_hours || 0);
  const budget = summary?.budget_hours != null ? Number(summary.budget_hours) : null;

  const stats = [
    ['Tarefas concluídas', `${done} de ${tasks.length}`],
    ['Checklist', ckTotal ? `${Math.round((ckDone / ckTotal) * 100)}%` : '—'],
    ['Horas realizadas', formatHours(realized)],
    [budget != null ? 'Orçamento' : 'Previsto', formatHours(budget != null ? budget : planned)],
  ];
  if (includeCost) stats.push(['Custo realizado', (Number(summary?.realized_cost || 0)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })]);
  const boxW = (CW - (stats.length - 1) * 4) / stats.length;
  ensure(22);
  stats.forEach(([label, value], i) => {
    const x = M + i * (boxW + 4);
    doc.setDrawColor(LINE[0], LINE[1], LINE[2]); doc.setFillColor(248, 249, 251);
    doc.roundedRect(x, y, boxW, 18, 2, 2, 'FD');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); setColor(TEXT3);
    text(label, x + 4, y + 6);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13); setColor(INK);
    text(value, x + 4, y + 14);
  });
  y += 24;

  // Barra previsto × realizado
  const ref = budget || planned || realized || 1;
  ensure(16);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); setColor(TEXT2);
  const pct = Math.round((realized / ref) * 100);
  text(`Realizado: ${formatHours(realized)} (${pct}% do ${budget ? 'orçamento' : 'previsto'})  ·  Previsto pelas tarefas: ${formatHours(planned)}${budget ? `  ·  Orçamento: ${formatHours(budget)}` : ''}`, M, y);
  y += 3;
  doc.setFillColor(237, 240, 243); doc.roundedRect(M, y, CW, 4, 2, 2, 'F');
  doc.setFillColor(PLANNED[0], PLANNED[1], PLANNED[2]); doc.roundedRect(M, y, Math.max(2, Math.min(1, planned / ref) * CW), 4, 2, 2, 'F');
  const over = budget && realized > budget;
  doc.setFillColor(...(over ? RISK : GO)); doc.roundedRect(M, y, Math.max(2, Math.min(1, realized / ref) * CW), 4, 2, 2, 'F');
  y += 10;

  // ---------- Atrasadas e próximas ----------
  const taskTable = (rows, emptyMsg, late) => {
    if (!rows.length) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); setColor(TEXT3);
      text(emptyMsg, M, y); y += 7; return;
    }
    rows.forEach(t => {
      ensure(7);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); setColor(late ? RISK : INK);
      text(formatDate(t.end_date), M, y);
      doc.setFont('helvetica', 'normal'); setColor(INK);
      text(doc.splitTextToSize(t.name, CW - 60)[0], M + 26, y);
      setColor(TEXT3);
      text(formatHours(t.estimated_hours), W - M, y, { align: 'right' });
      y += 6;
    });
    y += 2;
  };
  section(`Atrasadas (${overdue.length})`);
  taskTable(overdue, 'Nenhuma tarefa atrasada.', true);
  section('Próximas entregas (21 dias)');
  taskTable(upcoming, 'Nenhuma entrega prevista nas próximas três semanas.', false);

  // ---------- Horas por área e por pessoa ----------
  const sumBy = keyFn => {
    const m = {};
    entries.forEach(e => {
      const k = keyFn(e);
      if (!m[k]) m[k] = { hours: 0, cost: 0 };
      m[k].hours += Number(e.hours);
      m[k].cost += Number(e.hours) * (Number(e.hourly_rate) || 0);
    });
    return Object.entries(m).sort((a, b) => b[1].hours - a[1].hours);
  };
  const hoursTable = (rows) => {
    if (!rows.length) { doc.setFont('helvetica', 'normal'); doc.setFontSize(10); setColor(TEXT3); text('Nenhuma hora lançada ainda.', M, y); y += 7; return; }
    const max = rows[0][1].hours || 1;
    rows.forEach(([name, v]) => {
      ensure(7);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10); setColor(INK);
      text(doc.splitTextToSize(name, 56)[0], M, y);
      doc.setFillColor(237, 240, 243); doc.roundedRect(M + 60, y - 3, CW - 100, 3.4, 1.5, 1.5, 'F');
      doc.setFillColor(GO[0], GO[1], GO[2]); doc.roundedRect(M + 60, y - 3, Math.max(1.5, (Math.abs(v.hours) / max) * (CW - 100)), 3.4, 1.5, 1.5, 'F');
      doc.setFont('helvetica', 'bold'); setColor(INK);
      text(formatHours(v.hours), W - M - (includeCost ? 22 : 0), y, { align: 'right' });
      if (includeCost) {
        doc.setFont('helvetica', 'normal'); setColor(TEXT3);
        text(v.cost.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }), W - M, y, { align: 'right' });
      }
      y += 6.5;
    });
    y += 2;
  };
  section('Horas por área');
  hoursTable(sumBy(e => e.work_areas?.name || 'Sem área'));
  section('Horas por pessoa');
  hoursTable(sumBy(e => e.resources?.name || '(pessoa)'));

  // ---------- Reuniões ----------
  section('Últimas reuniões');
  if (!meetings.length) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); setColor(TEXT3); text('Nenhuma reunião registrada.', M, y); y += 7;
  } else {
    meetings.forEach(m => {
      const desc = doc.splitTextToSize(m.description || '', CW - 26);
      ensure(6 + desc.length * 4.6);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); setColor(INK);
      text(formatDate(m.activity_date), M, y);
      doc.setFont('helvetica', 'normal'); setColor(INK);
      text(desc, M + 26, y);
      y += desc.length * 4.6;
      doc.setFontSize(8.5); setColor(TEXT3);
      text(`${m.duration_hours ? formatHours(m.duration_hours) + '  ·  ' : ''}${m.person_name || ''}`.slice(0, 120), M + 26, y);
      y += 6;
    });
  }

  // ---------- Rodapé ----------
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); setColor(TEXT3);
    text(`${project.name}  ·  ${formatDate(today)}`, M, H - 8);
    text(`${i} / ${pages}`, W - M, H - 8, { align: 'right' });
  }

  const safe = project.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  doc.save(`status-${safe || 'projeto'}-${today}.pdf`);
}
