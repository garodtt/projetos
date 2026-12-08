import { supabase } from '../lib/supabaseClient';
import { showAlert } from './dialog';

// Recurso = pessoa da empresa. Sempre vem com a área de atuação junto
// (work_areas), porque é o que interessa no cronograma e nas horas.
const RESOURCE_SELECT = '*, work_areas(id, name, color)';

export async function fetchActiveResources() {
  const { data, error } = await supabase.from('resources').select(RESOURCE_SELECT).is('deleted_at', null).order('name', { ascending: true });
  if (error) { console.error(error); return []; }
  return data;
}

export async function createResource({ name, role, areaId, userId = null }) {
  if (!name?.trim()) { showAlert('Informe o nome.'); return null; }
  if (!areaId) { showAlert('Selecione a área da pessoa.'); return null; }
  const { data, error } = await supabase.from('resources').insert({
    name: name.trim(),
    role: role?.trim() || null,
    area_id: areaId,
    user_id: userId || null,
  }).select(RESOURCE_SELECT).single();
  if (error) {
    const msg = error.message.includes('resources_user_id_unique')
      ? 'Esse usuário já está vinculado a outro recurso.'
      : error.message;
    showAlert('Erro ao criar recurso: ' + msg);
    return null;
  }
  return data;
}

export async function fetchWorkAreas() {
  const { data, error } = await supabase.from('work_areas').select('*').is('deleted_at', null).order('name', { ascending: true });
  if (error) { console.error(error); return []; }
  return data;
}

export async function createWorkArea(name) {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  const { data, error } = await supabase.from('work_areas').insert({ name: trimmed }).select().single();
  if (error) {
    showAlert('Erro ao criar área: ' + (error.code === '23505' ? 'já existe uma área com esse nome.' : error.message));
    return null;
  }
  return data;
}

// "João (Dev)" — formato usado em chips, tabelas e relatórios.
export function resourceLabel(resource) {
  if (!resource) return '(recurso)';
  const area = resource.work_areas?.name;
  return area ? `${resource.name} (${area})` : resource.name;
}

// Horas com no máximo 2 casas e vírgula: 1,5h · 2h · 0,25h
export function formatHours(value) {
  const n = Number(value) || 0;
  return n.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + 'h';
}

export function formatMoney(value) {
  return (Number(value) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
}

// Duas tarefas [startA, endA) e [startB, endB) só se sobrepõem se cada uma
// começar ANTES do término da outra — término é o dia seguinte ao último
// dia ocupado, não um dia que a tarefa realmente usa.
// Término inclusivo: dividir um dia já é conflito.
export function rangesOverlap(startA, endA, startB, endB) {
  return startA <= endB && startB <= endA;
}

// Não bloqueia nada — só serve pra EXIBIR (tela de Recursos, tela de
// Conflitos). Conflito = mesmo recurso em tarefas ABERTAS com datas que se
// cruzam. O banco devolve só as alocações que se cruzam (RPC
// resource_conflicts); aqui elas são agrupadas por recurso.
export async function computeAllConflicts() {
  const { data, error } = await supabase.rpc('resource_conflicts');
  if (error) { console.error(error); return []; }

  const byResource = {};
  (data || []).forEach(r => {
    if (!byResource[r.resource_id]) byResource[r.resource_id] = [];
    byResource[r.resource_id].push(r);
  });

  const conflicts = [];
  Object.values(byResource).forEach(rows => {
    const resourceName = rows[0].area_name ? `${rows[0].resource_name} (${rows[0].area_name})` : rows[0].resource_name;
    const seenClusters = new Set();
    rows.forEach(a => {
      const overlapping = rows.filter(b => rangesOverlap(a.start_date, a.end_date, b.start_date, b.end_date));
      if (overlapping.length <= 1) return;
      const clusterKey = overlapping.map(o => o.allocation_id).sort().join(',');
      if (seenClusters.has(clusterKey)) return;
      seenClusters.add(clusterKey);
      conflicts.push({
        resourceName,
        tasks: overlapping.map(o => ({
          name: o.task_name,
          projectId: o.project_id,
          projectName: o.project_name,
          startDate: o.start_date,
          endDate: o.end_date,
        })),
      });
    });
  });
  return conflicts;
}
