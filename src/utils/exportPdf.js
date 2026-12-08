// jsPDF é pesado (~350 KB): só é baixado quando alguém exporta um PDF.
async function loadJsPDF() {
  const mod = await import('jspdf');
  return mod.jsPDF;
}
import { formatDate, todayLocal } from './format';
import { daysBetweenDates, addDaysToDate, getDayOfWeek, shortDayLabel, fullMonthYearLabel } from './schedule';
import { showAlert } from './dialog';

export async function exportMeetingsPdf(projectName, activities) {
  const meetings = (activities || []).filter(a => a.type === 'reuniao');
  if (!meetings.length) {
    showAlert('Nenhuma reunião registrada ainda.');
    return;
  }

  const sorted = [...meetings].sort((a, b) => new Date(a.activity_date) - new Date(b.activity_date));

  const jsPDF = await loadJsPDF();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const marginLeft = 15;
  const marginRight = 15;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const usableWidth = pageWidth - marginLeft - marginRight;
  let y = 20;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(projectName || 'Projeto', marginLeft, y);
  y += 8;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.text('Agenda de Reuniões', marginLeft, y);
  y += 4;
  doc.setDrawColor(180);
  doc.line(marginLeft, y, pageWidth - marginRight, y);
  y += 10;

  sorted.forEach(m => {
    const duration = m.duration_hours ? `  (${String(Number(m.duration_hours)).replace('.', ',')}h)` : '';
    const header = `${formatDate(m.activity_date)}${duration}  —  ${m.person_name}`;
    const descLines = doc.splitTextToSize(m.description || '(sem descrição)', usableWidth);
    const blockHeight = 7 + descLines.length * 5 + 8;

    if (y + blockHeight > pageHeight - 15) {
      doc.addPage();
      y = 20;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(header, marginLeft, y);
    y += 6;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(descLines, marginLeft, y);
    y += descLines.length * 5;

    y += 3;
    doc.setDrawColor(225);
    doc.line(marginLeft, y, pageWidth - marginRight, y);
    y += 7;
  });

  const fileSafeName = (projectName || 'projeto').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  doc.save(`agenda-reunioes-${fileSafeName || 'projeto'}.pdf`);
}

// Exporta o cronograma como Gantt de verdade — barras posicionadas na
// linha do tempo, desenhadas com os comandos de desenho do jsPDF (não uma
// captura de tela), pra ficar nítido em qualquer zoom/impressão. A
// matemática de posição é a mesma já usada no gráfico em tela
// (GanttChart.jsx) — dia de início/término vira posição X.
export async function exportSchedulePdf(projectName, tasks, displayNumberByTaskId) {
  const visible = (tasks || []).filter(t => !t.deleted_at);
  if (!visible.length) {
    showAlert('Não há tarefas no cronograma para exportar.');
    return;
  }

  const rangeStart = visible.reduce((min, t) => (t.start_date < min ? t.start_date : min), visible[0].start_date);
  const rangeEndRaw = visible.reduce((max, t) => (t.end_date > max ? t.end_date : max), visible[0].end_date);
  const totalDays = Math.max(daysBetweenDates(rangeStart, rangeEndRaw) + 1, 1);

  const jsPDF = await loadJsPDF();
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const marginLeft = 10;
  const marginRight = 10;
  const marginTop = 10;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  const labelColWidth = 62;
  const dayWidth = 5;
  const rowHeight = 7;
  const headerHeight = 14;
  const titleBlockHeight = 14;

  const timelineWidth = pageWidth - marginLeft - marginRight - labelColWidth;
  const daysPerPage = Math.max(Math.floor(timelineWidth / dayWidth), 5);
  const rowsPerPage = Math.max(Math.floor((pageHeight - marginTop - titleBlockHeight - headerHeight - 8) / rowHeight), 3);

  const todayStr = todayLocal();

  function isWeekendDay(dateStr) {
    const dow = getDayOfWeek(dateStr);
    return dow === 0 || dow === 6;
  }

  // Uma "janela" é um trecho da linha do tempo que cabe na largura da
  // página. Projeto mais longo que isso continua em páginas seguintes,
  // repetindo a lista de tarefas com a barra recortada pra cada trecho.
  const windows = [];
  for (let start = 0; start < totalDays; start += daysPerPage) {
    windows.push({ startIdx: start, count: Math.min(daysPerPage, totalDays - start) });
  }

  function drawTitleBlock(windowLabel) {
    let y = marginTop;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(projectName || 'Projeto', marginLeft, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text('Cronograma' + (windowLabel ? ' — ' + windowLabel : ''), marginLeft, y);
    return marginTop + titleBlockHeight;
  }

  function drawTimelineHeader(top, windowDays) {
    const timelineX = marginLeft + labelColWidth;

    // Faixa de fundo cinza nos fins de semana, e a linha divisória de mês.
    windowDays.forEach((d, i) => {
      const x = timelineX + i * dayWidth;
      if (isWeekendDay(d)) {
        doc.setFillColor(229, 231, 235);
        doc.rect(x, top, dayWidth, headerHeight, 'F');
      }
      if (d.slice(8, 10) === '01') {
        doc.setDrawColor(156, 163, 175);
        doc.setLineWidth(0.3);
        doc.line(x, top, x, top + headerHeight);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(75, 85, 99);
        doc.text(fullMonthYearLabel(d), x + 1, top + 4);
      }
    });

    // Dia do mês, um número por coluna.
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(55, 65, 81);
    windowDays.forEach((d, i) => {
      const x = timelineX + i * dayWidth;
      doc.text(d.slice(8, 10), x + dayWidth / 2, top + 11, { align: 'center' });
    });

    doc.setDrawColor(180);
    doc.setLineWidth(0.2);
    doc.line(marginLeft, top + headerHeight, pageWidth - marginRight, top + headerHeight);
    doc.line(timelineX, top, timelineX, top + headerHeight);

    return top + headerHeight;
  }

  function drawRow(task, top, windowStartIdx, windowCount) {
    const timelineX = marginLeft + labelColWidth;

    doc.setFont('helvetica', task.level ? 'normal' : 'bold');
    doc.setFontSize(8);
    doc.setTextColor(31, 41, 55);
    const label = '  '.repeat(task.level || 0) + `${displayNumberByTaskId?.[task.id] ?? ''} ${task.name || ''}`;
    const truncated = doc.splitTextToSize(label, labelColWidth - 3)[0] || '';
    doc.text(truncated, marginLeft, top + rowHeight / 2 + 1.2);

    const taskStartIdx = daysBetweenDates(rangeStart, task.start_date);
    const taskEndIdx = daysBetweenDates(rangeStart, task.end_date) + (Number(task.duration_value) === 0 ? 0 : 1); // Término inclusivo
    const clippedStart = Math.max(taskStartIdx, windowStartIdx);
    const clippedEnd = Math.min(taskEndIdx, windowStartIdx + windowCount);

    if (clippedEnd > clippedStart) {
      const barX = timelineX + (clippedStart - windowStartIdx) * dayWidth;
      const barWidth = Math.max((clippedEnd - clippedStart) * dayWidth, 1);
      const barY = top + 1.2;
      const barHeight = rowHeight - 2.4;

      doc.setFillColor(147, 197, 253);
      doc.rect(barX, barY, barWidth, barHeight, 'F');

      const progress = Math.min(Math.max(task.progress_percent ?? 0, 0), 100);
      if (progress > 0) {
        const fullWidthDays = taskEndIdx - taskStartIdx;
        const progressWidthTotal = (fullWidthDays * dayWidth) * (progress / 100);
        const progressStartAbs = timelineX + (taskStartIdx - windowStartIdx) * dayWidth;
        const progressEndAbs = progressStartAbs + progressWidthTotal;
        const overlayStart = Math.max(progressStartAbs, barX);
        const overlayEnd = Math.min(progressEndAbs, barX + barWidth);
        if (overlayEnd > overlayStart) {
          doc.setFillColor(59, 130, 246);
          doc.rect(overlayStart, barY, overlayEnd - overlayStart, barHeight, 'F');
        }
      }
      doc.setDrawColor(96, 165, 250);
      doc.setLineWidth(0.15);
      doc.rect(barX, barY, barWidth, barHeight, 'S');
    }
  }

  windows.forEach((win, winIdx) => {
    const windowDays = Array.from({ length: win.count }, (_, i) => addDaysToDate(rangeStart, win.startIdx + i));
    const windowLabel = win.count > 1
      ? `${shortDayLabel(windowDays[0])} a ${shortDayLabel(windowDays[windowDays.length - 1])}`
      : shortDayLabel(windowDays[0]);

    let rowStart = 0;
    while (rowStart < visible.length) {
      if (winIdx > 0 || rowStart > 0) doc.addPage();

      let y = drawTitleBlock(windows.length > 1 ? windowLabel : null);
      y = drawTimelineHeader(y, windowDays, win.startIdx);

      const timelineX = marginLeft + labelColWidth;
      const rowsThisPage = Math.min(rowsPerPage, visible.length - rowStart);

      for (let i = 0; i < rowsThisPage; i++) {
        const task = visible[rowStart + i];
        const rowTop = y + i * rowHeight;
        if (i % 2 === 1) {
          doc.setFillColor(249, 250, 251);
          doc.rect(marginLeft, rowTop, pageWidth - marginLeft - marginRight, rowHeight, 'F');
        }
        drawRow(task, rowTop, win.startIdx, win.count);
      }

      const bodyBottom = y + rowsThisPage * rowHeight;
      doc.setDrawColor(210);
      doc.setLineWidth(0.15);
      doc.line(timelineX, y, timelineX, bodyBottom);

      const todayIdx = daysBetweenDates(rangeStart, todayStr);
      if (todayIdx >= win.startIdx && todayIdx < win.startIdx + win.count) {
        doc.setDrawColor(220, 38, 38);
        doc.setLineWidth(0.3);
        const todayX = timelineX + (todayIdx - win.startIdx) * dayWidth;
        doc.line(todayX, y, todayX, bodyBottom);
      }

      rowStart += rowsThisPage;
    }
  });

  const fileSafeName2 = (projectName || 'projeto').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  doc.save(`cronograma-${fileSafeName2 || 'projeto'}.pdf`);
}