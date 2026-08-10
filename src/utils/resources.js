import { supabase } from '../lib/supabaseClient';

export async function fetchActiveResources() {
  const { data, error } = await supabase.from('resources').select('*').is('deleted_at', null).order('name', { ascending: true });
  if (error) { console.error(error); return []; }
  return data;
}

export async function createResource(name, role) {
  const { data, error } = await supabase.from('resources').insert({
    name: name.trim(),
    role: role?.trim() || null,
  }).select().single();
  if (error) { alert('Erro ao criar recurso: ' + error.message); return null; }
  return data;
}

// Duas tarefas [startA, endA) e [startB, endB) só se sobrepõem se cada uma
// começar ANTES do término da outra — término é o dia seguinte ao último
// dia ocupado, não um dia que a tarefa realmente usa.
export function rangesOverlap(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}

// Não bloqueia nada — só serve pra EXIBIR (tela de Recursos, tela de
// Conflitos). Conflito hoje é só "mesmo recurso, datas que se cruzam",
// sem nenhuma conta de hora.
export async function computeAllConflicts() {
  const { data, error } = await supabase
    .from('schedule_task_resources')
    .select('id, resource_id, resources(name), schedule_tasks!inner(id, name, project_id, start_date, end_date, deleted_at, projects(name))');
  if (error) { console.error(error); return []; }

  const rows = (data || []).filter(r => r.schedule_tasks && !r.schedule_tasks.deleted_at);
  const byResource = {};
  rows.forEach(r => {
    if (!byResource[r.resource_id]) byResource[r.resource_id] = [];
    byResource[r.resource_id].push(r);
  });

  const conflicts = [];
  Object.values(byResource).forEach(resourceRows => {
    const resourceName = resourceRows[0].resources?.name || '(recurso)';
    const seenClusters = new Set();

    resourceRows.forEach(r => {
      const ta = r.schedule_tasks;
      const overlapping = resourceRows.filter(other => {
        const tb = other.schedule_tasks;
        return rangesOverlap(ta.start_date, ta.end_date, tb.start_date, tb.end_date);
      });
      if (overlapping.length <= 1) return;

      const clusterKey = overlapping.map(o => o.id).sort().join(',');
      if (seenClusters.has(clusterKey)) return;
      seenClusters.add(clusterKey);

      conflicts.push({
        resourceName,
        tasks: overlapping.map(o => ({
          name: o.schedule_tasks.name,
          projectId: o.schedule_tasks.project_id,
          projectName: o.schedule_tasks.projects?.name,
          startDate: o.schedule_tasks.start_date,
          endDate: o.schedule_tasks.end_date,
        })),
      });
    });
  });
  return conflicts;
}