import { useMemo, useRef, useEffect } from 'react';
import {
  addDaysToDate,
  daysBetweenDates,
  getDayOfWeek,
  shortDayLabel,
  shortMonthLabel,
  fullMonthYearLabel,
} from '../../utils/schedule';
import { isBusinessDay, computeNationalHolidays } from '../../utils/businessDays';
import { todayLocal } from '../../utils/format';

const TOP_ROW_HEIGHT = 24;
const BOTTOM_ROW_HEIGHT = 36;
const HEADER_HEIGHT = TOP_ROW_HEIGHT + BOTTOM_ROW_HEIGHT;
const ROW_HEIGHT = 42;
const BAR_HEIGHT = 24;
const DAY_WIDTH = { Dia: 42, Semana: 16, Mês: 6 };
const WEEKDAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function mondayOfWeek(dateStr) {
  const dow = getDayOfWeek(dateStr);
  const diff = dow === 0 ? -6 : 1 - dow;
  return addDaysToDate(dateStr, diff);
}

function groupConsecutive(dayDates, keyFn, labelFn) {
  const groups = [];
  let currentKey = null;
  dayDates.forEach((date, idx) => {
    const key = keyFn(date);
    if (key !== currentKey) {
      groups.push({ startIdx: idx, count: 0, label: labelFn(date) });
      currentKey = key;
    }
    groups[groups.length - 1].count++;
  });
  return groups;
}

function buildTopGroups(dayDates, mode) {
  if (mode === 'Mês') {
    return groupConsecutive(dayDates, d => d.slice(0, 4), d => d.slice(0, 4));
  }
  return groupConsecutive(dayDates, d => d.slice(0, 7), d => fullMonthYearLabel(d));
}

function buildBottomGroups(dayDates, mode, calendar) {
  if (mode === 'Dia') {
    return dayDates.map((d, idx) => ({
      startIdx: idx,
      count: 1,
      isNonBusiness: !isBusinessDay(d, calendar),
      isHoliday: calendar.customHolidays.has(d) || (calendar.settings.use_national_holidays && computeNationalHolidays(Number(d.slice(0, 4))).has(d)),
      render: 'day',
      weekday: WEEKDAY_LABELS[getDayOfWeek(d)],
      dateLabel: shortDayLabel(d),
    }));
  }
  if (mode === 'Semana') {
    const groups = groupConsecutive(dayDates, d => mondayOfWeek(d), () => '');
    return groups.map(g => {
      const startDate = dayDates[g.startIdx];
      const endDate = dayDates[g.startIdx + g.count - 1];
      return { ...g, render: 'label', isNonBusiness: false, isHoliday: false, label: shortDayLabel(startDate) + ' – ' + shortDayLabel(endDate) };
    });
  }
  return groupConsecutive(dayDates, d => d.slice(0, 7), d => shortMonthLabel(d))
    .map(g => ({ ...g, render: 'label', isNonBusiness: false, isHoliday: false }));
}

function buildDaySegments(startDate, endDate, dayWidth, calendar) {
  const days = daysBetweenDates(startDate, endDate);
  const segments = [];
  for (let i = 0; i < days; i++) {
    const d = addDaysToDate(startDate, i);
    segments.push({ left: i * dayWidth, width: dayWidth, isBusiness: isBusinessDay(d, calendar) });
  }
  return segments;
}

function buildArrowPath(x1, y1, x2, y2) {
  const offset = 10;
  if (x2 - x1 >= offset * 2) {
    const midX = x1 + offset;
    return `M ${x1} ${y1} H ${midX} V ${y2} H ${x2}`;
  }
  // Sucessora começa colada (ou antes, com antecedência): desce até o vão
  // entre as linhas, volta para a esquerda e entra pela ponta da barra.
  const midY = (y1 + y2) / 2;
  return `M ${x1} ${y1} H ${x1 + offset} V ${midY} H ${x2 - offset} V ${y2} H ${x2}`;
}

const DEFAULT_CALENDAR = {
  settings: { saturday_is_business_day: false, sunday_is_business_day: false, use_national_holidays: false },
  customHolidays: new Set(),
};

export default function GanttChart({ tasks, dependencies, viewMode, rangeStart, totalDays, calendar, showActual }) {
  // Blindagem: se calendar não vier (ex: uma tela nova esquecer de buscá-lo),
  // cai num padrão seguro em vez de derrubar a tela inteira — já aconteceu
  // com o Cronograma Geral e por pasta antes desse ajuste.
  const safeCalendar = calendar && calendar.settings ? calendar : DEFAULT_CALENDAR;
  const dayWidth = DAY_WIDTH[viewMode] || DAY_WIDTH.Dia;

  const dayDates = useMemo(
    () => Array.from({ length: totalDays }, (_, i) => addDaysToDate(rangeStart, i)),
    [rangeStart, totalDays]
  );

  const topGroups = useMemo(() => buildTopGroups(dayDates, viewMode), [dayDates, viewMode]);
  const bottomGroups = useMemo(() => buildBottomGroups(dayDates, viewMode, safeCalendar), [dayDates, viewMode, safeCalendar]);

  const totalWidth = totalDays * dayWidth;
  const bodyHeight = Math.max(tasks.length * ROW_HEIGHT, ROW_HEIGHT);

  const todayStr = todayLocal();
  const todayIdx = daysBetweenDates(rangeStart, todayStr);

  // Abre já mostrando a semana de hoje (com uns dias antes pra contexto),
  // em vez do começo do projeto. A aba pode montar escondida (largura 0),
  // então espera o painel ganhar largura de verdade; refaz ao trocar o zoom.
  const paneRef = useRef(null);
  const scrolledKeyRef = useRef(null);
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane || todayIdx < 0 || todayIdx > totalDays) return undefined;
    const key = viewMode + '|' + rangeStart + '|' + totalDays;
    function tryScroll() {
      if (scrolledKeyRef.current === key || pane.clientWidth === 0) return;
      pane.scrollLeft = Math.max(0, todayIdx * dayWidth - pane.clientWidth * 0.25);
      scrolledKeyRef.current = key;
    }
    tryScroll();
    const ro = new ResizeObserver(tryScroll);
    ro.observe(pane);
    return () => ro.disconnect();
  }, [viewMode, rangeStart, totalDays, dayWidth, todayIdx]);

  const barsByTaskId = useMemo(() => {
    const map = {};
    tasks.forEach((t, idx) => {
      const left = daysBetweenDates(rangeStart, t.start_date) * dayWidth;
      // Término = último dia trabalhado: a barra cobre até o fim desse dia.
      // Duração 0 = marco (losango).
      const isMilestoneTask = Number(t.duration_value) === 0;
      const widthDays = isMilestoneTask ? 0 : Math.max(daysBetweenDates(t.start_date, t.end_date) + 1, 1);
      const width = widthDays * dayWidth;
      const rowTop = idx * ROW_HEIGHT;
      map[t.id] = {
        left,
        width,
        rowTop,
        top: rowTop + (ROW_HEIGHT - BAR_HEIGHT) / 2,
        centerY: rowTop + ROW_HEIGHT / 2,
      };
    });
    return map;
  }, [tasks, rangeStart, dayWidth]);

  return (
    <div className="gantt-chart-pane" ref={paneRef}>
      <div className="gantt-chart-inner" style={{ width: totalWidth }}>
        <div className="gantt-chart-header" style={{ width: totalWidth, height: HEADER_HEIGHT }}>
          <div className="gantt-header-row" style={{ top: 0, height: TOP_ROW_HEIGHT }}>
            {topGroups.map((g, i) => (
              <div
                key={i}
                className="gantt-header-cell gantt-header-cell-top"
                style={{ left: g.startIdx * dayWidth, width: g.count * dayWidth }}
              >
                {g.label}
              </div>
            ))}
          </div>
          <div className="gantt-header-row" style={{ top: TOP_ROW_HEIGHT, height: BOTTOM_ROW_HEIGHT }}>
            {bottomGroups.map((g, i) => (
              <div
                key={i}
                className={'gantt-header-cell' + (g.isNonBusiness ? ' is-weekend' : '')}
                title={g.isHoliday ? 'Feriado' : undefined}
                style={{ left: g.startIdx * dayWidth, width: g.count * dayWidth }}
              >
                {g.render === 'day' ? (
                  <div className="gantt-header-day">
                    <span className="gantt-header-weekday">{g.weekday}{g.isHoliday ? ' 🎌' : ''}</span>
                    <span className="gantt-header-date">{g.dateLabel}</span>
                  </div>
                ) : (
                  g.label
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="gantt-chart-body" style={{ width: totalWidth, height: bodyHeight }}>
          {dayDates.map((d, i) => {
            if (isBusinessDay(d, safeCalendar)) return null;
            return (
              <div
                key={'nonbiz-' + i}
                className="gantt-weekend-band"
                style={{ left: i * dayWidth, width: dayWidth, height: bodyHeight }}
              />
            );
          })}

          {bottomGroups.slice(1).map((g, i) => (
            <div
              key={'gridline-' + i}
              className="gantt-day-gridline"
              style={{ left: g.startIdx * dayWidth, height: bodyHeight }}
            />
          ))}

          {todayIdx >= 0 && todayIdx < totalDays && (
            <div className="gantt-today-line" style={{ left: todayIdx * dayWidth, height: bodyHeight }} />
          )}

          {tasks.map(t => {
            const bar = barsByTaskId[t.id];
            const isMilestone = bar.width <= 4;
            const colorStyle = t.color ? { background: t.color } : undefined;
            const hasActual = showActual && t.actual_start_date && t.actual_end_date;
            const plannedTop = hasActual ? bar.rowTop + 4 : bar.top;
            const plannedHeight = hasActual ? 14 : BAR_HEIGHT;
            const plannedSegments = isMilestone ? [] : buildDaySegments(t.start_date, addDaysToDate(t.end_date, 1), dayWidth, safeCalendar);

            let actualBarPos = null;
            let actualSegments = [];
            if (hasActual) {
              const aLeft = daysBetweenDates(rangeStart, t.actual_start_date) * dayWidth;
              const aWidthDays = Math.max(daysBetweenDates(t.actual_start_date, t.actual_end_date) + 1, 1);
              actualBarPos = { left: aLeft, width: aWidthDays * dayWidth, top: bar.rowTop + 4 + 14 + 2, height: 10 };
              actualSegments = buildDaySegments(t.actual_start_date, addDaysToDate(t.actual_end_date, 1), dayWidth, safeCalendar);
            }

            return (
              <div key={t.id}>
                {isMilestone ? (
                  <div className="gantt-milestone" style={{ left: bar.left, top: bar.centerY, ...colorStyle }} />
                ) : (
                  <div className="gantt-bar-track" style={{ left: bar.left, width: bar.width, top: plannedTop, height: plannedHeight }}>
                    {plannedSegments.map((seg, i) => (
                      <div
                        key={i}
                        className={'gantt-bar-segment' + (!seg.isBusiness ? ' is-nonbusiness' : '')}
                        style={{ left: seg.left, width: seg.width, ...colorStyle }}
                      />
                    ))}
                    {t.progress_percent > 0 && (
                      <div
                        title={t.progress_percent + '% concluído'}
                        style={{
                          position: 'absolute',
                          left: 0,
                          top: 0,
                          bottom: 0,
                          width: Math.min(100, t.progress_percent) + '%',
                          background: 'rgba(0,0,0,0.3)',
                          pointerEvents: 'none',
                        }}
                      />
                    )}
                  </div>
                )}
                {actualBarPos && (
                  <div className="gantt-bar-actual-track" style={actualBarPos} title="Datas reais">
                    {actualSegments.map((seg, i) => (
                      <div
                        key={i}
                        className={'gantt-bar-actual-segment' + (!seg.isBusiness ? ' is-nonbusiness' : '')}
                        style={{ left: seg.left, width: seg.width }}
                      />
                    ))}
                  </div>
                )}
                <div className="gantt-bar-label" style={{ left: bar.left + Math.max(bar.width, 10) + 6, top: plannedTop }}>
                  {t.name}
                </div>
              </div>
            );
          })}

          <svg className="gantt-arrows" width={totalWidth} height={bodyHeight}>
            {dependencies.map(dep => {
              const predBar = barsByTaskId[dep.predecessor_id];
              const succBar = barsByTaskId[dep.task_id];
              if (!predBar || !succBar) return null;
              const x1 = predBar.left + predBar.width;
              const y1 = predBar.centerY;
              const x2 = succBar.left;
              const y2 = succBar.centerY;
              return (
                <g key={dep.id}>
                  <path d={buildArrowPath(x1, y1, x2, y2)} className="gantt-arrow-path" />
                  <polygon points={`${x2 - 6},${y2 - 4} ${x2},${y2} ${x2 - 6},${y2 + 4}`} className="gantt-arrow-head" />
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
}