-- Migração 2026-12-08: duplicar projeto (usar um projeto como modelo).
-- Pode rodar mais de uma vez. Requer a migração 2026-12-07 já aplicada.

-- ------------------------------------------------------------
-- Duplicar projeto (usar um projeto como modelo): copia dados do projeto,
-- tarefas do cronograma (datas deslocadas para o novo início, nada
-- concluído, checklist desmarcado), dependências, recursos de cada tarefa
-- e — se quem duplica é gestor — a equipe. Horas lançadas, reuniões e
-- anexos não vêm junto. Respeita RLS (security invoker).
-- ------------------------------------------------------------
create or replace function public.duplicate_project(
  p_source uuid,
  p_name text,
  p_start date default null,
  p_copy_team boolean default true
)
returns uuid
language plpgsql
as $$
declare
  v_src public.projects%rowtype;
  v_new_id uuid;
  v_first date;
  v_shift integer := 0;
  v_map jsonb;
begin
  select * into v_src from public.projects where id = p_source;
  if not found then
    raise exception 'Projeto de origem não encontrado (ou sem acesso).';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'Informe o nome do novo projeto.';
  end if;

  select min(start_date) into v_first
  from public.schedule_tasks where project_id = p_source and deleted_at is null;
  if p_start is not null and v_first is not null then
    v_shift := p_start - v_first;
  end if;

  insert into public.projects (
    folder_id, name, description, objectives, scope, area_id, budget_hours,
    version_threshold_grande, version_threshold_media, version_threshold_minima
  ) values (
    v_src.folder_id, trim(p_name), v_src.description, v_src.objectives, v_src.scope, v_src.area_id, v_src.budget_hours,
    v_src.version_threshold_grande, v_src.version_threshold_media, v_src.version_threshold_minima
  ) returning id into v_new_id;

  -- id antigo -> id novo de cada tarefa
  select coalesce(jsonb_object_agg(id::text, gen_random_uuid()), '{}'::jsonb) into v_map
  from public.schedule_tasks where project_id = p_source and deleted_at is null;

  insert into public.schedule_tasks (
    id, project_id, name, level, position, duration_value, duration_unit, start_date, end_date,
    resource_names, color, daily_hours_override, checklist, description, priority, requester_name,
    assignee_id, estimated_hours
  )
  select
    (v_map->>t.id::text)::uuid, v_new_id, t.name, t.level, t.position, t.duration_value, t.duration_unit,
    t.start_date + v_shift, t.end_date + v_shift,
    t.resource_names, t.color, t.daily_hours_override,
    coalesce((select jsonb_agg(case when jsonb_typeof(e) = 'object' then e || '{"done": false}'::jsonb else e end)
              from jsonb_array_elements(t.checklist) e), '[]'::jsonb),
    t.description, t.priority, t.requester_name, t.assignee_id, t.estimated_hours
  from public.schedule_tasks t
  where t.project_id = p_source and t.deleted_at is null
  order by t.position;

  insert into public.schedule_dependencies (task_id, predecessor_id, lag_days)
  select (v_map->>d.task_id::text)::uuid, (v_map->>d.predecessor_id::text)::uuid, d.lag_days
  from public.schedule_dependencies d
  where v_map ? d.task_id::text and v_map ? d.predecessor_id::text;

  insert into public.schedule_task_resources (task_id, resource_id, hours)
  select (v_map->>str.task_id::text)::uuid, str.resource_id, str.hours
  from public.schedule_task_resources str
  join public.resources r on r.id = str.resource_id and r.deleted_at is null
  where v_map ? str.task_id::text;

  if p_copy_team and public.is_manager() then
    insert into public.project_members (project_id, resource_id)
    select v_new_id, pm.resource_id
    from public.project_members pm
    join public.resources r on r.id = pm.resource_id and r.deleted_at is null
    where pm.project_id = p_source
    on conflict do nothing;
  end if;

  -- datas deslocadas podem cair em fim de semana/feriado: arruma pelo calendário
  if to_regprocedure('public.reschedule_project(uuid)') is not null then
    perform public.reschedule_project(v_new_id);
  end if;

  return v_new_id;
end;
$$;

grant execute on function public.duplicate_project(uuid, text, date, boolean) to authenticated;
