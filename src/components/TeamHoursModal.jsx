import { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import Spinner from './Spinner';
import ProjectHoursBar from './ProjectHoursBar';
import { formatDate, localDateString, todayLocal } from '../utils/format';
import { formatHours, formatMoney, fetchActiveResources } from '../utils/resources';
import { useModalShortcuts } from '../hooks/useModalShortcuts';
import { useCurrentUser } from '../lib/currentUser';
import { showAlert, showConfirm, showPrompt } from '../utils/dialog';
import { useToast } from './Toast';
import { ClockIcon, DownloadIcon, LockIcon } from './icons/Icons';
import EmptyState, { HelpLink } from './EmptyState';

const SOURCE_LABEL = { tarefa: 'Tarefa', reuniao: 'Reunião', ajuste: 'Ajuste' };
const STATUS_LABEL = { pendente: 'Pendente', aprovado: 'Aprovado', reprovado: 'Reprovado' };
const GROUPINGS = [
  { value: 'resource', label: 'Pessoa × Projeto' },
  { value: 'area', label: 'Área × Projeto' },
  { value: 'project', label: 'Projeto' },
];
const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function firstDayOfMonth(offset = 0) {
  const d = new Date();
  return localDateString(new Date(d.getFullYear(), d.getMonth() + offset, 1));
}

function monthLabel(isoMonth) {
  const [y, m] = isoMonth.split('-').map(Number);
  return MONTH_NAMES[m - 1] + '/' + y;
}

function csvCell(value) {
  const s = String(value ?? '');
  return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function downloadCsv(filename, header, rows) {
  const lines = rows.map(r => r.map(csvCell).join(';'));
  const blob = new Blob(['﻿' + [header.join(';'), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const num = v => String(Number(v) || 0).replace('.', ',');

// Horas da equipe: tudo vem de time_entries, gravado por gatilhos —
// tarefas concluídas, reuniões e ajustes aprovados. Ninguém digita hora
// direto; correções passam pela aba Ajustes (com aprovação de gestor).
export default function TeamHoursModal({ onClose, initialProjectId = '' }) {
  const { isManager, isAdmin, userId } = useCurrentUser();
  const showToast = useToast();
  const [tab, setTab] = useState('resumo');

  useModalShortcuts(onClose, null);

  return (
    <div className="overlay">
      <div className="modal wide team-hours-modal">
        <h3><ClockIcon className="modal-title-icon" /> Horas da equipe <HelpLink topic="horas" /></h3>
        <div className="tabs">
          <button className={'tab-btn' + (tab === 'resumo' ? ' active' : '')} onClick={() => setTab('resumo')}>Resumo</button>
          <button className={'tab-btn' + (tab === 'projetos' ? ' active' : '')} onClick={() => setTab('projetos')}>Previsto × realizado</button>
          <button className={'tab-btn' + (tab === 'ajustes' ? ' active' : '')} onClick={() => setTab('ajustes')}>Ajustes</button>
          <button className={'tab-btn' + (tab === 'fechamento' ? ' active' : '')} onClick={() => setTab('fechamento')}>Fechamento mensal</button>
        </div>

        {tab === 'resumo' && <SummaryTab initialProjectId={initialProjectId} showCost={isManager} />}
        {tab === 'projetos' && <ProjectsTab showCost={isManager} />}
        {tab === 'ajustes' && <AdjustmentsTab isManager={isManager} userId={userId} showToast={showToast} initialProjectId={initialProjectId} />}
        {tab === 'fechamento' && <ClosingTab isManager={isManager} isAdmin={isAdmin} showToast={showToast} />}

        <div className="actions">
          <button className="secondary" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Resumo
// ------------------------------------------------------------
function SummaryTab({ initialProjectId, showCost }) {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [projectFilter, setProjectFilter] = useState(initialProjectId);
  const [areaFilter, setAreaFilter] = useState('');
  const [resourceFilter, setResourceFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [grouping, setGrouping] = useState('resource');
  const [showDetails, setShowDetails] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    let query = supabase
      .from('time_entries')
      .select('id, hours, hourly_rate, entry_date, source, description, project_id, resource_id, area_id, projects(name), resources(name), work_areas(name, color)')
      .order('entry_date', { ascending: false })
      .limit(5000);
    if (dateFrom) query = query.gte('entry_date', dateFrom);
    if (dateTo) query = query.lte('entry_date', dateTo);
    const { data, error } = await query;
    if (error) { showAlert('Erro ao carregar horas: ' + error.message); setLoading(false); return; }
    setEntries(data || []);
    setLoading(false);
  }, [dateFrom, dateTo]);

  useEffect(() => { load(); }, [load]);

  const options = useMemo(() => {
    const projects = new Map(); const areas = new Map(); const resources = new Map();
    entries.forEach(e => {
      projects.set(e.project_id, e.projects?.name || '(projeto)');
      if (e.area_id) areas.set(e.area_id, e.work_areas?.name || '(área)');
      resources.set(e.resource_id, e.resources?.name || '(pessoa)');
    });
    const sorted = m => Array.from(m.entries()).sort((a, b) => a[1].localeCompare(b[1]));
    return { projects: sorted(projects), areas: sorted(areas), resources: sorted(resources) };
  }, [entries]);

  const filtered = useMemo(() => entries.filter(e =>
    (!projectFilter || e.project_id === projectFilter)
    && (!areaFilter || e.area_id === areaFilter)
    && (!resourceFilter || e.resource_id === resourceFilter)
    && (!sourceFilter || e.source === sourceFilter)
  ), [entries, projectFilter, areaFilter, resourceFilter, sourceFilter]);

  const totals = useMemo(() => {
    const t = { all: 0, tarefa: 0, reuniao: 0, ajuste: 0, cost: 0, people: new Set(), projects: new Set() };
    filtered.forEach(e => {
      const h = Number(e.hours);
      t.all += h; t[e.source] += h; t.cost += h * (Number(e.hourly_rate) || 0);
      t.people.add(e.resource_id); t.projects.add(e.project_id);
    });
    return t;
  }, [filtered]);

  const byArea = useMemo(() => {
    const map = {};
    filtered.forEach(e => {
      const key = e.work_areas?.name || 'Sem área';
      if (!map[key]) map[key] = { hours: 0, color: e.work_areas?.color || '#7d8ea0' };
      map[key].hours += Number(e.hours);
    });
    return Object.entries(map).map(([k, v]) => [k, v.hours, v.color]).sort((a, b) => b[1] - a[1]);
  }, [filtered]);

  const rows = useMemo(() => {
    const map = new Map();
    filtered.forEach(e => {
      let key; let base;
      if (grouping === 'resource') {
        key = e.resource_id + '|' + e.project_id;
        base = { person: e.resources?.name || '(pessoa)', area: e.work_areas?.name || 'Sem área', project: e.projects?.name || '(projeto)' };
      } else if (grouping === 'area') {
        key = (e.area_id || '-') + '|' + e.project_id;
        base = { area: e.work_areas?.name || 'Sem área', project: e.projects?.name || '(projeto)' };
      } else {
        key = e.project_id;
        base = { project: e.projects?.name || '(projeto)' };
      }
      if (!map.has(key)) map.set(key, { ...base, tarefa: 0, reuniao: 0, ajuste: 0, total: 0, cost: 0 });
      const row = map.get(key);
      const h = Number(e.hours);
      row[e.source] += h;
      row.total += h;
      row.cost += h * (Number(e.hourly_rate) || 0);
    });
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filtered, grouping]);

  const maxArea = byArea.length ? Math.max(...byArea.map(a => Math.abs(a[1]))) : 0;

  function exportCsv() {
    const header = ['Data', 'Pessoa', 'Área', 'Projeto', 'Origem', 'Descrição', 'Horas', ...(showCost ? ['Custo/hora', 'Custo'] : [])];
    downloadCsv('horas-equipe-' + todayLocal() + '.csv', header, filtered.map(e => [
      formatDate(e.entry_date), e.resources?.name, e.work_areas?.name || 'Sem área', e.projects?.name,
      SOURCE_LABEL[e.source], e.description, num(e.hours),
      ...(showCost ? [num(e.hourly_rate), num(Number(e.hours) * (Number(e.hourly_rate) || 0))] : []),
    ]));
  }

  return (
    <>
      <div className="team-hours-filters">
        <div><label>De</label><input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} /></div>
        <div><label>Até</label><input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} /></div>
        <div>
          <label>Projeto</label>
          <select value={projectFilter} onChange={e => setProjectFilter(e.target.value)}>
            <option value="">Todos</option>
            {options.projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
        <div>
          <label>Área</label>
          <select value={areaFilter} onChange={e => setAreaFilter(e.target.value)}>
            <option value="">Todas</option>
            {options.areas.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
        <div>
          <label>Pessoa</label>
          <select value={resourceFilter} onChange={e => setResourceFilter(e.target.value)}>
            <option value="">Todas</option>
            {options.resources.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
        <div>
          <label>Origem</label>
          <select value={sourceFilter} onChange={e => setSourceFilter(e.target.value)}>
            <option value="">Todas</option>
            <option value="tarefa">Só tarefas</option>
            <option value="reuniao">Só reuniões</option>
            <option value="ajuste">Só ajustes</option>
          </select>
        </div>
      </div>
      <div className="team-hours-quick">
        <button type="button" className="secondary small" onClick={() => { setDateFrom(firstDayOfMonth()); setDateTo(''); }}>Este mês</button>
        <button type="button" className="secondary small" onClick={() => { setDateFrom(firstDayOfMonth(-1)); setDateTo(localDateString(new Date(new Date().getFullYear(), new Date().getMonth(), 0))); }}>Mês passado</button>
        <button type="button" className="secondary small" onClick={() => { setDateFrom(''); setDateTo(''); }}>Todo o período</button>
      </div>

      {loading ? <Spinner /> : (
        <>
          <div className="team-hours-stats">
            <div className="team-hours-stat"><span>Total</span><strong>{formatHours(totals.all)}</strong></div>
            <div className="team-hours-stat"><span>Tarefas</span><strong>{formatHours(totals.tarefa)}</strong></div>
            <div className="team-hours-stat"><span>Reuniões</span><strong>{formatHours(totals.reuniao)}</strong></div>
            <div className="team-hours-stat"><span>Ajustes</span><strong>{formatHours(totals.ajuste)}</strong></div>
            {showCost && <div className="team-hours-stat"><span>Custo</span><strong>{formatMoney(totals.cost)}</strong></div>}
            <div className="team-hours-stat"><span>Pessoas</span><strong>{totals.people.size}</strong></div>
            <div className="team-hours-stat"><span>Projetos</span><strong>{totals.projects.size}</strong></div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState icon={<ClockIcon width={22} />} title="Nenhuma hora com esses filtros" helpTopic="horas">
              As horas entram sozinhas quando uma tarefa do cronograma é concluída, quando uma reunião com duração é registrada ou quando um ajuste é aprovado.
            </EmptyState>
          ) : (
            <>
              <h4 className="version-history-title">Por área</h4>
              <div className="team-hours-bars">
                {byArea.map(([area, hours, color]) => (
                  <div key={area} className="team-hours-bar-row">
                    <span className="team-hours-bar-label">{area}</span>
                    <div className="team-hours-bar-track">
                      <div className="team-hours-bar-fill" style={{ width: (maxArea ? (Math.abs(hours) / maxArea) * 100 : 0) + '%', background: color }} />
                    </div>
                    <span className="team-hours-bar-value">{formatHours(hours)}</span>
                  </div>
                ))}
              </div>

              <div className="team-hours-table-header">
                <h4 className="version-history-title">Resumo</h4>
                <div className="view-mode-toggle">
                  {GROUPINGS.map(g => (
                    <button key={g.value} type="button" className={'secondary small' + (grouping === g.value ? ' active-toggle' : '')} onClick={() => setGrouping(g.value)}>
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="hours-table-wrap">
                <table className="hours-table">
                  <thead>
                    <tr>
                      {grouping === 'resource' && <th>Pessoa</th>}
                      {grouping !== 'project' && <th>Área</th>}
                      <th>Projeto</th>
                      <th className="num">Tarefas</th>
                      <th className="num">Reuniões</th>
                      <th className="num">Ajustes</th>
                      <th className="num">Total</th>
                      {showCost && <th className="num">Custo</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, idx) => (
                      <tr key={idx}>
                        {grouping === 'resource' && <td>{r.person}</td>}
                        {grouping !== 'project' && <td><span className="area-tag">{r.area}</span></td>}
                        <td>{r.project}</td>
                        <td className="num">{formatHours(r.tarefa)}</td>
                        <td className="num">{formatHours(r.reuniao)}</td>
                        <td className="num">{formatHours(r.ajuste)}</td>
                        <td className="num"><strong>{formatHours(r.total)}</strong></td>
                        {showCost && <td className="num">{formatMoney(r.cost)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="team-hours-row-actions">
                <button type="button" className="secondary small" onClick={() => setShowDetails(v => !v)}>
                  {showDetails ? '▾' : '▸'} Lançamentos ({filtered.length})
                </button>
                <button type="button" className="secondary small" onClick={exportCsv}><DownloadIcon width={14} /> Exportar CSV</button>
              </div>
              {showDetails && (
                <div className="hours-table-wrap">
                  <table className="hours-table compact">
                    <thead><tr><th>Data</th><th>Pessoa</th><th>Área</th><th>Projeto</th><th>Origem</th><th className="num">Horas</th></tr></thead>
                    <tbody>
                      {filtered.map(e => (
                        <tr key={e.id}>
                          <td>{formatDate(e.entry_date)}</td>
                          <td>{e.resources?.name}</td>
                          <td>{e.work_areas?.name || 'Sem área'}</td>
                          <td>{e.projects?.name}</td>
                          <td>{SOURCE_LABEL[e.source]}{e.description ? ': ' + e.description : ''}</td>
                          <td className="num">{formatHours(e.hours)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------
// Previsto × realizado
// ------------------------------------------------------------
function ProjectsTab({ showCost }) {
  const [rows, setRows] = useState(null);
  const [showArchived, setShowArchived] = useState(false);

  useEffect(() => {
    supabase.rpc('project_hours_summary').then(({ data, error }) => {
      if (error) { showAlert('Erro ao carregar o previsto × realizado: ' + error.message); setRows([]); return; }
      setRows(data || []);
    });
  }, []);

  if (!rows) return <Spinner />;
  const visible = rows.filter(r => showArchived || !r.is_archived);

  function exportCsv() {
    const header = ['Projeto', 'Orçamento (h)', 'Previsto (h)', 'Realizado (h)', '% do orçamento', ...(showCost ? ['Custo previsto', 'Custo realizado'] : [])];
    downloadCsv('previsto-x-realizado-' + todayLocal() + '.csv', header, visible.map(r => [
      r.project_name, r.budget_hours == null ? '' : num(r.budget_hours), num(r.planned_hours), num(r.realized_hours),
      r.budget_hours ? Math.round((Number(r.realized_hours) / Number(r.budget_hours)) * 100) + '%' : '',
      ...(showCost ? [num(Math.round(r.planned_cost)), num(Math.round(r.realized_cost))] : []),
    ]));
  }

  return (
    <>
      <p className="version-column-hint">
        <strong>Previsto</strong> = soma das horas das tarefas do cronograma (abertas e concluídas). <strong>Realizado</strong> = horas já
        lançadas (tarefas concluídas, reuniões e ajustes). O orçamento de cada projeto é definido no Resumo do projeto.
        {showCost && ' Custo = horas × custo/hora da área (o realizado usa o valor do momento de cada lançamento).'}
      </p>
      <div className="team-hours-row-actions">
        <label className="inline-checkbox"><input type="checkbox" checked={showArchived} onChange={e => setShowArchived(e.target.checked)} /> Mostrar arquivados</label>
        <button type="button" className="secondary small" onClick={exportCsv} disabled={!visible.length}><DownloadIcon width={14} /> Exportar CSV</button>
      </div>
      {visible.length === 0 ? <p className="empty-state">Nenhum projeto.</p> : (
        <div className="project-hours-list">
          {visible.map(r => (
            <div key={r.project_id} className="project-hours-item">
              <strong className="project-hours-name">{r.project_name}{r.is_archived ? ' (arquivado)' : ''}</strong>
              <ProjectHoursBar summary={r} showCost={showCost} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------
// Ajustes manuais (com aprovação)
// ------------------------------------------------------------
function AdjustmentsTab({ isManager, userId, showToast, initialProjectId }) {
  const [items, setItems] = useState(null);
  const [projects, setProjects] = useState([]);
  const [resources, setResources] = useState([]);
  const [statusFilter, setStatusFilter] = useState('pendente');
  const [form, setForm] = useState({ project_id: initialProjectId, resource_id: '', hours: '', entry_date: todayLocal(), reason: '' });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('hour_adjustments')
      .select('*, projects(name), resources(name, work_areas(name))')
      .order('created_at', { ascending: false }).limit(500);
    if (error) { showAlert('Erro ao carregar ajustes: ' + error.message); setItems([]); return; }
    setItems(data || []);
  }, []);

  useEffect(() => {
    load();
    supabase.from('projects').select('id, name').eq('is_archived', false).order('name').then(({ data }) => setProjects(data || []));
    fetchActiveResources().then(list => {
      setResources(list);
      // Já sugere o recurso de quem está logado.
      const mine = list.find(r => r.user_id === userId);
      if (mine) setForm(f => ({ ...f, resource_id: f.resource_id || mine.id }));
    });
  }, [load, userId]);

  async function submit() {
    const hours = Number(form.hours);
    if (!form.project_id || !form.resource_id) { showAlert('Escolha o projeto e a pessoa.'); return; }
    if (!form.hours || !Number.isFinite(hours) || hours === 0) { showAlert('Informe as horas (use negativo para retirar horas lançadas a mais).'); return; }
    if (!form.reason.trim()) { showAlert('Explique o motivo do ajuste.'); return; }
    setSaving(true);
    const { error } = await supabase.from('hour_adjustments').insert({
      project_id: form.project_id, resource_id: form.resource_id, hours, entry_date: form.entry_date, reason: form.reason.trim(),
    });
    setSaving(false);
    if (error) { showAlert('Erro ao pedir ajuste: ' + error.message); return; }
    setForm(f => ({ ...f, hours: '', reason: '' }));
    setStatusFilter('pendente');
    showToast('Ajuste enviado para aprovação');
    load();
  }

  async function review(item, status) {
    let note = null;
    if (status === 'reprovado') {
      note = await showPrompt('Motivo da reprovação (opcional):', '', { title: 'Reprovar ajuste', confirmLabel: 'Reprovar' });
      if (note === null) return;
    } else if (!(await showConfirm(`Aprovar ${formatHours(item.hours)} para ${item.resources?.name} em ${item.projects?.name}?`, { confirmLabel: 'Aprovar' }))) {
      return;
    }
    const { error } = await supabase.from('hour_adjustments').update({ status, review_note: note || null }).eq('id', item.id);
    if (error) { showAlert('Erro: ' + error.message); return; }
    showToast(status === 'aprovado' ? 'Ajuste aprovado — horas lançadas' : 'Ajuste reprovado');
    load();
  }

  async function remove(item) {
    if (!(await showConfirm('Excluir este pedido de ajuste?', { danger: true, confirmLabel: 'Excluir' }))) return;
    const { error } = await supabase.from('hour_adjustments').delete().eq('id', item.id);
    if (error) { showAlert('Erro ao excluir: ' + error.message); return; }
    showToast('Pedido excluído');
    load();
  }

  const visible = (items || []).filter(i => !statusFilter || i.status === statusFilter);
  const pendingCount = (items || []).filter(i => i.status === 'pendente').length;

  return (
    <>
      <p className="version-column-hint">
        Para registrar horas que não vieram de uma tarefa ou reunião (ou corrigir um lançamento). Qualquer pessoa pede;
        {' '}<strong>admin ou coordenador aprova</strong>, e só então as horas entram no projeto.
      </p>
      <div className="adjustment-form">
        <div className="row">
          <div>
            <label>Projeto</label>
            <select value={form.project_id} onChange={e => setForm(f => ({ ...f, project_id: e.target.value }))}>
              <option value="">Selecione...</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label>Pessoa</label>
            <select value={form.resource_id} onChange={e => setForm(f => ({ ...f, resource_id: e.target.value }))}>
              <option value="">Selecione...</option>
              {resources.map(r => <option key={r.id} value={r.id}>{r.name}{r.work_areas?.name ? ' (' + r.work_areas.name + ')' : ''}</option>)}
            </select>
          </div>
        </div>
        <div className="row">
          <div>
            <label>Horas (negativo retira)</label>
            <input type="number" step="0.25" value={form.hours} onChange={e => setForm(f => ({ ...f, hours: e.target.value }))} placeholder="Ex: 2 ou -1" />
          </div>
          <div>
            <label>Data</label>
            <input type="date" value={form.entry_date} onChange={e => setForm(f => ({ ...f, entry_date: e.target.value }))} />
          </div>
        </div>
        <label>Motivo</label>
        <input value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))} placeholder="Ex: suporte ao cliente fora do cronograma" />
        <button className="primary small" onClick={submit} disabled={saving}>{saving ? 'Enviando...' : isManager ? 'Registrar ajuste (fica pendente)' : 'Pedir ajuste'}</button>
      </div>

      <div className="resources-list-header">
        <h4 className="version-history-title">Pedidos</h4>
        <div className="view-mode-toggle">
          {[['pendente', `Pendentes (${pendingCount})`], ['aprovado', 'Aprovados'], ['reprovado', 'Reprovados'], ['', 'Todos']].map(([v, l]) => (
            <button key={v} type="button" className={'secondary small' + (statusFilter === v ? ' active-toggle' : '')} onClick={() => setStatusFilter(v)}>{l}</button>
          ))}
        </div>
      </div>
      {items === null ? <Spinner /> : visible.length === 0 ? <p className="empty-state">Nenhum pedido aqui.</p> : (
        <div className="hours-table-wrap">
          <table className="hours-table compact">
            <thead><tr><th>Data</th><th>Pessoa</th><th>Projeto</th><th className="num">Horas</th><th>Motivo</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {visible.map(i => (
                <tr key={i.id}>
                  <td>{formatDate(i.entry_date)}</td>
                  <td>{i.resources?.name}{i.resources?.work_areas?.name ? <small> · {i.resources.work_areas.name}</small> : null}</td>
                  <td>{i.projects?.name}</td>
                  <td className="num">{formatHours(i.hours)}</td>
                  <td>{i.reason}{i.review_note ? <><br /><small>Revisão: {i.review_note}</small></> : null}</td>
                  <td><span className={'status-tag ' + i.status}>{STATUS_LABEL[i.status]}</span></td>
                  <td className="num nowrap">
                    {isManager && i.status === 'pendente' && (
                      <>
                        <button className="secondary small" onClick={() => review(i, 'aprovado')}>Aprovar</button>{' '}
                        <button className="secondary small" onClick={() => review(i, 'reprovado')}>Reprovar</button>{' '}
                      </>
                    )}
                    {((i.status === 'pendente' && i.requested_by === userId) || isManager) && (
                      <button className="icon-btn delete-col" onClick={() => remove(i)} aria-label="Excluir pedido">✕</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------
// Fechamento mensal
// ------------------------------------------------------------
function ClosingTab({ isManager, isAdmin, showToast }) {
  const [closures, setClosures] = useState(null);
  const [monthHours, setMonthHours] = useState({});

  const load = useCallback(async () => {
    const since = firstDayOfMonth(-11);
    const [closRes, entriesRes] = await Promise.all([
      supabase.from('hour_closures').select('*').order('month', { ascending: false }),
      supabase.from('time_entries').select('hours, entry_date').gte('entry_date', since).limit(10000),
    ]);
    if (closRes.error) { showAlert('Erro ao carregar fechamentos: ' + closRes.error.message); setClosures([]); return; }
    setClosures(closRes.data || []);
    const totals = {};
    (entriesRes.data || []).forEach(e => {
      const m = e.entry_date.slice(0, 8) + '01';
      totals[m] = (totals[m] || 0) + Number(e.hours);
    });
    setMonthHours(totals);
  }, []);

  useEffect(() => { load(); }, [load]);

  const closedSet = new Set((closures || []).map(c => c.month));
  const months = Array.from({ length: 12 }, (_, i) => firstDayOfMonth(-i));

  async function close(month) {
    if (!(await showConfirm(`Fechar ${monthLabel(month)}? Os lançamentos desse mês ficam congelados: reabrir tarefas, editar reuniões ou ajustes não muda mais nada nele.`, { confirmLabel: 'Fechar mês' }))) return;
    const { error } = await supabase.rpc('close_hours_month', { p_month: month });
    if (error) { showAlert(error.message); return; }
    showToast(monthLabel(month) + ' fechado');
    load();
  }

  async function reopen(month) {
    if (!(await showConfirm(`Reabrir ${monthLabel(month)}? Os lançamentos do mês são recalculados pelo estado atual das tarefas, reuniões e ajustes.`, { danger: true, confirmLabel: 'Reabrir' }))) return;
    const { error } = await supabase.rpc('reopen_hours_month', { p_month: month });
    if (error) { showAlert(error.message); return; }
    showToast(monthLabel(month) + ' reaberto');
    load();
  }

  if (!closures) return <Spinner />;

  return (
    <>
      <p className="version-column-hint">
        Mês fechado = horas congeladas (bom para faturamento e folha). Admin ou coordenador fecha; só admin reabre.
      </p>
      <table className="hours-table">
        <thead><tr><th>Mês</th><th className="num">Horas lançadas</th><th>Situação</th><th></th></tr></thead>
        <tbody>
          {months.map(m => {
            const closed = closedSet.has(m);
            const info = closures.find(c => c.month === m);
            return (
              <tr key={m}>
                <td>{monthLabel(m)}</td>
                <td className="num">{formatHours(monthHours[m] || 0)}</td>
                <td>{closed ? <span className="status-tag reprovado"><LockIcon width={12} /> Fechado{info?.closed_at ? ' em ' + formatDate(info.closed_at.slice(0, 10)) : ''}</span> : <span className="status-tag aprovado">Aberto</span>}</td>
                <td className="num">
                  {!closed && isManager && <button className="secondary small" onClick={() => close(m)}>Fechar mês</button>}
                  {closed && isAdmin && <button className="secondary small" onClick={() => reopen(m)}>Reabrir</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
