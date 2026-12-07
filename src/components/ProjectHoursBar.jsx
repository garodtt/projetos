import { formatHours, formatMoney } from '../utils/resources';

// Previsto × realizado de um projeto, em barra. Referência da barra = o
// orçamento (se houver) ou o previsto.
//   summary: linha de project_hours_summary()
export default function ProjectHoursBar({ summary, showCost = false, compact = false }) {
  const budget = summary.budget_hours != null && summary.budget_hours !== '' ? Number(summary.budget_hours) : null;
  const planned = Number(summary.planned_hours) || 0;
  const realized = Number(summary.realized_hours) || 0;
  const reference = budget || planned || realized || 1;
  const realizedPct = Math.min(100, (realized / reference) * 100);
  const plannedPct = Math.min(100, (planned / reference) * 100);
  const overBudget = budget != null && (realized > budget);
  const planOverBudget = budget != null && planned > budget;
  const pctOfReference = reference ? Math.round((realized / reference) * 100) : 0;

  return (
    <div className={'project-hours' + (compact ? ' compact' : '')}>
      <div className="project-hours-numbers">
        <span><small>Realizado</small><strong className={overBudget ? 'over' : ''}>{formatHours(realized)}</strong></span>
        <span><small>Previsto (tarefas)</small><strong className={planOverBudget ? 'warn' : ''}>{formatHours(planned)}</strong></span>
        <span><small>Orçamento</small><strong>{budget != null ? formatHours(budget) : '—'}</strong></span>
        {showCost && <span><small>Custo realizado</small><strong>{formatMoney(summary.realized_cost)}</strong></span>}
        {showCost && <span><small>Custo previsto</small><strong>{formatMoney(summary.planned_cost)}</strong></span>}
      </div>
      <div className="project-hours-track" title={`${pctOfReference}% do ${budget ? 'orçamento' : 'previsto'}`}>
        <div className="project-hours-planned" style={{ width: plannedPct + '%' }} />
        <div className={'project-hours-realized' + (overBudget ? ' over' : '')} style={{ width: realizedPct + '%' }} />
      </div>
      {!compact && (
        <small className="project-hours-caption">
          {pctOfReference}% do {budget ? 'orçamento' : 'previsto'} já realizado
          {planOverBudget && ' · o previsto das tarefas passa do orçamento'}
          {overBudget && ' · realizado acima do orçamento'}
        </small>
      )}
    </div>
  );
}
