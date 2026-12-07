-- ============================================================
-- Migração: Horas da equipe + melhorias de estrutura (dez/2026)
--
-- Rode este arquivo UMA VEZ, no SQL Editor do Supabase, em um banco que
-- já tenha o schema anterior aplicado. Em instalação nova, use só o
-- supabase/schema.sql (que já contém tudo isto).
--
-- O que muda:
--   1. work_areas            — áreas de atuação das pessoas (Dev, QA...).
--                              NÃO é a mesma coisa que "areas" (BUs de
--                              acesso): essa continua controlando quem vê
--                              quais projetos.
--   2. resources             — ganha área (obrigatória) e vínculo opcional
--                              com um usuário do sistema.
--   3. schedule_tasks        — ganha horas da tarefa e data de conclusão.
--   4. schedule_task_resources — horas de cada recurso na tarefa
--                              (vazio = usa as horas da tarefa).
--   5. activities            — reuniões ganham duração em horas.
--   6. activity_participants — participantes internos (recursos) da reunião.
--   7. time_entries          — livro de horas da equipe, alimentado só
--                              pelos gatilhos abaixo.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Áreas de atuação
-- ------------------------------------------------------------
create table if not exists public.work_areas (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  color text,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);

insert into public.work_areas (name) values ('Sem área') on conflict (name) do nothing;

-- ------------------------------------------------------------
-- 2. Recursos: área + usuário vinculado
-- ------------------------------------------------------------
alter table public.resources add column if not exists area_id uuid references public.work_areas(id);
alter table public.resources add column if not exists user_id uuid references public.user_profiles(id) on delete set null;

-- Recursos já cadastrados vão pra "Sem área" — ajuste depois na tela de
-- Recursos.
update public.resources
set area_id = (select id from public.work_areas where name = 'Sem área')
where area_id is null;

alter table public.resources alter column area_id set not null;

create unique index if not exists resources_user_id_unique on public.resources(user_id) where user_id is not null and deleted_at is null;
create index if not exists resources_area_id_idx on public.resources(area_id);

-- ------------------------------------------------------------
-- 3. Tarefas do cronograma: horas + conclusão
-- ------------------------------------------------------------
alter table public.schedule_tasks add column if not exists estimated_hours numeric not null default 0;
alter table public.schedule_tasks add column if not exists completed_at timestamptz;

do $$ begin
  alter table public.schedule_tasks add constraint schedule_tasks_estimated_hours_check check (estimated_hours >= 0);
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------
-- 4. Horas por recurso na tarefa
-- ------------------------------------------------------------
alter table public.schedule_task_resources add column if not exists hours numeric;

do $$ begin
  alter table public.schedule_task_resources add constraint schedule_task_resources_hours_check check (hours is null or hours >= 0);
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------
-- 5. Duração das reuniões
-- ------------------------------------------------------------
alter table public.activities add column if not exists duration_hours numeric;

do $$ begin
  alter table public.activities add constraint activities_duration_positive check (duration_hours is null or duration_hours > 0);
exception when duplicate_object then null; end $$;

-- NOT VALID: reuniões antigas (sem duração) continuam aceitas; toda
-- reunião nova ou editada passa a exigir a duração.
do $$ begin
  alter table public.activities add constraint activities_meeting_requires_duration
    check (type <> 'reuniao' or duration_hours is not null) not valid;
exception when duplicate_object then null; end $$;


-- ------------------------------------------------------------
-- Custo por hora de cada área e orçamento de horas do projeto
-- ------------------------------------------------------------
alter table public.work_areas add column if not exists hourly_rate numeric;
do $$ begin
  alter table public.work_areas add constraint work_areas_hourly_rate_check check (hourly_rate is null or hourly_rate >= 0);
exception when duplicate_object then null; end $$;

alter table public.projects add column if not exists budget_hours numeric;
do $$ begin
  alter table public.projects add constraint projects_budget_hours_check check (budget_hours is null or budget_hours >= 0);
exception when duplicate_object then null; end $$;

-- Quem é "gestor" (admin ou coordenador) — pode cadastrar pessoas e áreas,
-- mexer no calendário, aprovar ajustes de horas e fechar o mês.
create or replace function public.is_manager()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.user_profiles
    where id = auth.uid() and disabled_at is null and role in ('admin', 'coordenador')
  );
$$;

-- ------------------------------------------------------------
-- Equipe fixa do projeto: quem aparece primeiro nos seletores de recurso
-- daquele projeto (tarefas e reuniões). Projeto sem equipe = todo mundo.
-- ------------------------------------------------------------
create table if not exists public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  resource_id uuid not null references public.resources(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (project_id, resource_id)
);

create index if not exists project_members_resource_idx on public.project_members(resource_id);

-- ------------------------------------------------------------
-- Participantes internos das reuniões (recursos). Quem é de fora da
-- empresa (cliente, fornecedor) continua só no texto de person_name e
-- não recebe horas.
-- ------------------------------------------------------------
create table if not exists public.activity_participants (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.activities(id) on delete cascade,
  resource_id uuid not null references public.resources(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (activity_id, resource_id)
);

create index if not exists activity_participants_activity_idx on public.activity_participants(activity_id);
create index if not exists activity_participants_resource_idx on public.activity_participants(resource_id);

-- ------------------------------------------------------------
-- Fechamento mensal: mês fechado = lançamentos daquele mês congelados.
-- Reabrir uma tarefa, editar uma reunião ou reprovar um ajuste depois do
-- fechamento não altera nada que já esteja num mês fechado.
-- ------------------------------------------------------------
create table if not exists public.hour_closures (
  month date primary key check (extract(day from month) = 1),
  closed_at timestamptz not null default now(),
  closed_by uuid references public.user_profiles(id) on delete set null
);

create or replace function public.is_month_closed(p_date date)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select p_date is not null and exists (select 1 from public.hour_closures where month = date_trunc('month', p_date)::date);
$$;

-- ------------------------------------------------------------
-- Ajustes manuais de horas (com aprovação). Qualquer pessoa pede; gestor
-- aprova ou reprova. Só ajuste APROVADO vira lançamento. Horas podem ser
-- negativas (correção de um lançamento a maior).
-- ------------------------------------------------------------
create table if not exists public.hour_adjustments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  resource_id uuid not null references public.resources(id) on delete cascade,
  hours numeric not null check (hours <> 0),
  entry_date date not null default current_date,
  reason text not null,
  status text not null default 'pendente' check (status in ('pendente', 'aprovado', 'reprovado')),
  requested_by uuid references public.user_profiles(id) on delete set null default auth.uid(),
  reviewed_by uuid references public.user_profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now()
);

create index if not exists hour_adjustments_project_idx on public.hour_adjustments(project_id);
create index if not exists hour_adjustments_status_idx on public.hour_adjustments(status);

-- Pedido nasce sempre pendente e em nome de quem está logado; só gestor
-- muda o status (e fica carimbado como revisor).
create or replace function public.hour_adjustments_guard()
returns trigger as $$
begin
  if TG_OP = 'INSERT' then
    NEW.requested_by := auth.uid();
    if not public.is_manager() then
      NEW.status := 'pendente';
    end if;
    if NEW.status = 'pendente' then
      NEW.reviewed_by := null;
      NEW.reviewed_at := null;
    else
      NEW.reviewed_by := auth.uid();
      NEW.reviewed_at := now();
      if public.is_month_closed(NEW.entry_date) then
        raise exception 'O mês de % está fechado — escolha uma data num mês aberto.', to_char(NEW.entry_date, 'MM/YYYY');
      end if;
    end if;
    return NEW;
  end if;

  -- UPDATE
  NEW.requested_by := OLD.requested_by;
  if public.is_month_closed(OLD.entry_date) and OLD.status = 'aprovado' then
    raise exception 'O mês de % está fechado — esse ajuste não pode mais ser alterado.', to_char(OLD.entry_date, 'MM/YYYY');
  end if;
  if NEW.status is distinct from OLD.status then
    if not public.is_manager() then
      raise exception 'Só admin ou coordenador pode aprovar ou reprovar ajustes de horas.';
    end if;
    NEW.reviewed_by := auth.uid();
    NEW.reviewed_at := now();
    if NEW.status = 'aprovado' and public.is_month_closed(NEW.entry_date) then
      raise exception 'O mês de % está fechado — escolha uma data num mês aberto.', to_char(NEW.entry_date, 'MM/YYYY');
    end if;
  end if;
  return NEW;
end;
$$ language plpgsql security definer set search_path = public;

drop trigger if exists hour_adjustments_guard_trigger on public.hour_adjustments;
create trigger hour_adjustments_guard_trigger
before insert or update on public.hour_adjustments
for each row execute function public.hour_adjustments_guard();

-- ------------------------------------------------------------
-- Livro de horas da equipe. Cada linha = "fulano, da área X, teve N horas
-- no projeto Y" por causa de uma tarefa concluída, de uma reunião ou de
-- um ajuste aprovado. Só os gatilhos escrevem aqui (security definer) —
-- o app só lê. area_id e hourly_rate são uma FOTO do momento do
-- lançamento: se a pessoa mudar de área ou o valor/hora mudar depois, o
-- histórico (e o custo) continua como era.
-- ------------------------------------------------------------
create table if not exists public.time_entries (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  resource_id uuid not null references public.resources(id) on delete cascade,
  area_id uuid references public.work_areas(id) on delete set null,
  source text not null check (source in ('tarefa', 'reuniao', 'ajuste')),
  schedule_task_id uuid references public.schedule_tasks(id) on delete cascade,
  activity_id uuid references public.activities(id) on delete cascade,
  adjustment_id uuid references public.hour_adjustments(id) on delete cascade,
  hours numeric not null check (hours <> 0),
  hourly_rate numeric,
  entry_date date not null,
  description text,
  created_at timestamptz not null default now(),
  constraint time_entries_one_source check (
    (source = 'tarefa' and schedule_task_id is not null and activity_id is null and adjustment_id is null and hours > 0) or
    (source = 'reuniao' and activity_id is not null and schedule_task_id is null and adjustment_id is null and hours > 0) or
    (source = 'ajuste' and adjustment_id is not null and schedule_task_id is null and activity_id is null)
  )
);

create index if not exists time_entries_project_idx on public.time_entries(project_id);
create index if not exists time_entries_resource_idx on public.time_entries(resource_id);
create index if not exists time_entries_area_idx on public.time_entries(area_id);
create index if not exists time_entries_date_idx on public.time_entries(entry_date);
create unique index if not exists time_entries_task_resource_unique on public.time_entries(schedule_task_id, resource_id) where schedule_task_id is not null;
create unique index if not exists time_entries_activity_resource_unique on public.time_entries(activity_id, resource_id) where activity_id is not null;
create unique index if not exists time_entries_adjustment_unique on public.time_entries(adjustment_id) where adjustment_id is not null;

-- Recalcula os lançamentos de UMA tarefa. Tarefa concluída e não excluída
-- = 1 lançamento por recurso alocado (horas do recurso, ou as horas da
-- tarefa se o recurso não tiver um valor próprio). Qualquer outro estado
-- = nenhum lançamento. Lançamentos que caem num mês fechado nunca são
-- apagados nem recriados. Idempotente.
create or replace function public.sync_task_time_entries(p_task_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb;
begin
  select coalesce(jsonb_object_agg(resource_id::text, jsonb_build_object('area', area_id, 'rate', hourly_rate)), '{}'::jsonb) into v_old
  from public.time_entries where schedule_task_id = p_task_id;

  delete from public.time_entries
  where schedule_task_id = p_task_id and not public.is_month_closed(entry_date);

  insert into public.time_entries (project_id, resource_id, area_id, hourly_rate, source, schedule_task_id, hours, entry_date, description)
  select
    t.project_id,
    str.resource_id,
    coalesce((v_old->str.resource_id::text->>'area')::uuid, r.area_id),
    coalesce((v_old->str.resource_id::text->>'rate')::numeric, wa.hourly_rate),
    'tarefa',
    t.id,
    coalesce(str.hours, t.estimated_hours),
    d.entry_date,
    t.name
  from public.schedule_tasks t
  join public.schedule_task_resources str on str.task_id = t.id
  join public.resources r on r.id = str.resource_id
  left join public.work_areas wa on wa.id = r.area_id
  cross join lateral (select coalesce(t.actual_end_date, (t.completed_at at time zone 'America/Sao_Paulo')::date) as entry_date) d
  where t.id = p_task_id
    and t.deleted_at is null
    and t.completed_at is not null
    and coalesce(str.hours, t.estimated_hours) > 0
    and not public.is_month_closed(d.entry_date)
    and not exists (
      select 1 from public.time_entries te where te.schedule_task_id = t.id and te.resource_id = str.resource_id
    );
end;
$$;

-- Mesma ideia para reuniões: cada participante interno ganha a duração
-- inteira da reunião no projeto dela.
create or replace function public.sync_activity_time_entries(p_activity_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb;
begin
  select coalesce(jsonb_object_agg(resource_id::text, jsonb_build_object('area', area_id, 'rate', hourly_rate)), '{}'::jsonb) into v_old
  from public.time_entries where activity_id = p_activity_id;

  delete from public.time_entries
  where activity_id = p_activity_id and not public.is_month_closed(entry_date);

  insert into public.time_entries (project_id, resource_id, area_id, hourly_rate, source, activity_id, hours, entry_date, description)
  select
    a.project_id,
    ap.resource_id,
    coalesce((v_old->ap.resource_id::text->>'area')::uuid, r.area_id),
    coalesce((v_old->ap.resource_id::text->>'rate')::numeric, wa.hourly_rate),
    'reuniao',
    a.id,
    a.duration_hours,
    a.activity_date,
    coalesce(nullif(a.title, ''), 'Reunião')
  from public.activities a
  join public.activity_participants ap on ap.activity_id = a.id
  join public.resources r on r.id = ap.resource_id
  left join public.work_areas wa on wa.id = r.area_id
  where a.id = p_activity_id
    and a.type = 'reuniao'
    and a.deleted_at is null
    and coalesce(a.duration_hours, 0) > 0
    and not public.is_month_closed(a.activity_date)
    and not exists (
      select 1 from public.time_entries te where te.activity_id = a.id and te.resource_id = ap.resource_id
    );
end;
$$;

create or replace function public.sync_adjustment_time_entry(p_adjustment_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.time_entries
  where adjustment_id = p_adjustment_id and not public.is_month_closed(entry_date);

  insert into public.time_entries (project_id, resource_id, area_id, hourly_rate, source, adjustment_id, hours, entry_date, description)
  select h.project_id, h.resource_id, r.area_id, wa.hourly_rate, 'ajuste', h.id, h.hours, h.entry_date, h.reason
  from public.hour_adjustments h
  join public.resources r on r.id = h.resource_id
  left join public.work_areas wa on wa.id = r.area_id
  where h.id = p_adjustment_id
    and h.status = 'aprovado'
    and not public.is_month_closed(h.entry_date)
    and not exists (select 1 from public.time_entries te where te.adjustment_id = h.id);
end;
$$;

-- Tarefa concluída automaticamente quando o checklist chega em 100%, e
-- reaberta se algum item for desmarcado depois disso. "Concluir" manual
-- (pela tabela do Cronograma) sem checklist completo continua valendo.
create or replace function public.schedule_task_auto_complete()
returns trigger as $$
declare
  v_new_progress integer;
  v_old_progress integer;
begin
  v_new_progress := public.checklist_progress(NEW.checklist);
  NEW.progress_percent := v_new_progress;

  if jsonb_array_length(coalesce(NEW.checklist, '[]'::jsonb)) > 0
     and (TG_OP = 'INSERT' or NEW.checklist is distinct from OLD.checklist)
  then
    if v_new_progress = 100 and NEW.completed_at is null then
      NEW.completed_at := now();
    elsif TG_OP = 'UPDATE' and v_new_progress < 100 then
      v_old_progress := public.checklist_progress(OLD.checklist);
      if v_old_progress = 100 and NEW.completed_at is not distinct from OLD.completed_at then
        NEW.completed_at := null;
      end if;
    end if;
  end if;

  return NEW;
end;
$$ language plpgsql;

drop trigger if exists schedule_task_auto_complete_trigger on public.schedule_tasks;
create trigger schedule_task_auto_complete_trigger
before insert or update on public.schedule_tasks
for each row execute function public.schedule_task_auto_complete();

-- Card vinculado entrou na coluna de versão (Kanban) = tarefa do
-- cronograma concluída; saiu dela = reaberta.
create or replace function public.sync_card_completion_to_schedule()
returns trigger as $$
declare
  v_is_version_col boolean;
  v_was_version_col boolean;
begin
  if NEW.schedule_task_id is null or NEW.column_id is not distinct from OLD.column_id then
    return NEW;
  end if;

  select is_version_column into v_is_version_col from public.kanban_columns where id = NEW.column_id;
  select is_version_column into v_was_version_col from public.kanban_columns where id = OLD.column_id;

  if coalesce(v_is_version_col, false) and not coalesce(v_was_version_col, false) then
    update public.schedule_tasks set completed_at = now()
    where id = NEW.schedule_task_id and completed_at is null;
  elsif not coalesce(v_is_version_col, false) and coalesce(v_was_version_col, false) then
    update public.schedule_tasks set completed_at = null
    where id = NEW.schedule_task_id and completed_at is not null;
  end if;

  return NEW;
end;
$$ language plpgsql security definer set search_path = public;

drop trigger if exists sync_card_completion_to_schedule_trigger on public.versions;
create trigger sync_card_completion_to_schedule_trigger
after update of column_id on public.versions
for each row execute function public.sync_card_completion_to_schedule();

-- Gatilhos que mantêm time_entries sempre em dia.
create or replace function public.trg_schedule_task_time_entries()
returns trigger as $$
begin
  perform public.sync_task_time_entries(NEW.id);
  return null;
end;
$$ language plpgsql security definer set search_path = public;

-- Sem "update of <colunas>" de propósito: quem conclui a tarefa às vezes é
-- o gatilho de checklist (before update), e aí completed_at muda sem
-- estar no SET do update — "update of" não dispararia nesse caso. O WHEN
-- filtra só as mudanças que importam. Não precisa de gatilho no insert:
-- a tarefa nasce sem recursos, e cada recurso inserido já recalcula.
drop trigger if exists schedule_task_time_entries_trigger on public.schedule_tasks;
create trigger schedule_task_time_entries_trigger
after update on public.schedule_tasks
for each row
when (
  OLD.completed_at is distinct from NEW.completed_at
  or OLD.estimated_hours is distinct from NEW.estimated_hours
  or OLD.deleted_at is distinct from NEW.deleted_at
  or OLD.actual_end_date is distinct from NEW.actual_end_date
  or OLD.name is distinct from NEW.name
  or OLD.project_id is distinct from NEW.project_id
)
execute function public.trg_schedule_task_time_entries();

create or replace function public.trg_task_resource_time_entries()
returns trigger as $$
begin
  perform public.sync_task_time_entries(coalesce(NEW.task_id, OLD.task_id));
  return null;
end;
$$ language plpgsql security definer set search_path = public;

drop trigger if exists task_resource_time_entries_trigger on public.schedule_task_resources;
create trigger task_resource_time_entries_trigger
after insert or update or delete on public.schedule_task_resources
for each row execute function public.trg_task_resource_time_entries();

create or replace function public.trg_activity_time_entries()
returns trigger as $$
begin
  perform public.sync_activity_time_entries(NEW.id);
  return null;
end;
$$ language plpgsql security definer set search_path = public;

drop trigger if exists activity_time_entries_trigger on public.activities;
create trigger activity_time_entries_trigger
after update on public.activities
for each row
when (
  OLD.type is distinct from NEW.type
  or OLD.duration_hours is distinct from NEW.duration_hours
  or OLD.deleted_at is distinct from NEW.deleted_at
  or OLD.activity_date is distinct from NEW.activity_date
  or OLD.title is distinct from NEW.title
  or OLD.project_id is distinct from NEW.project_id
)
execute function public.trg_activity_time_entries();

create or replace function public.trg_activity_participant_time_entries()
returns trigger as $$
begin
  perform public.sync_activity_time_entries(coalesce(NEW.activity_id, OLD.activity_id));
  return null;
end;
$$ language plpgsql security definer set search_path = public;

drop trigger if exists activity_participant_time_entries_trigger on public.activity_participants;
create trigger activity_participant_time_entries_trigger
after insert or update or delete on public.activity_participants
for each row execute function public.trg_activity_participant_time_entries();

create or replace function public.trg_adjustment_time_entry()
returns trigger as $$
begin
  perform public.sync_adjustment_time_entry(NEW.id);
  return null;
end;
$$ language plpgsql security definer set search_path = public;

drop trigger if exists adjustment_time_entry_trigger on public.hour_adjustments;
create trigger adjustment_time_entry_trigger
after insert or update on public.hour_adjustments
for each row execute function public.trg_adjustment_time_entry();

-- Fechar/reabrir mês (só gestor). Reabrir um mês recalcula tudo que tem
-- lançamento nele, pra refletir o estado atual das tarefas e reuniões.
create or replace function public.close_hours_month(p_month date)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_manager() then
    raise exception 'Só admin ou coordenador pode fechar o mês.';
  end if;
  insert into public.hour_closures (month, closed_by)
  values (date_trunc('month', p_month)::date, auth.uid())
  on conflict (month) do nothing;
end;
$$;

create or replace function public.reopen_hours_month(p_month date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  r record;
begin
  if not exists (select 1 from public.user_profiles where id = auth.uid() and role = 'admin' and disabled_at is null) then
    raise exception 'Só admin pode reabrir um mês fechado.';
  end if;
  delete from public.hour_closures where month = v_month;

  for r in
    select distinct schedule_task_id, activity_id, adjustment_id from public.time_entries
    where date_trunc('month', entry_date)::date = v_month
  loop
    if r.schedule_task_id is not null then perform public.sync_task_time_entries(r.schedule_task_id); end if;
    if r.activity_id is not null then perform public.sync_activity_time_entries(r.activity_id); end if;
    if r.adjustment_id is not null then perform public.sync_adjustment_time_entry(r.adjustment_id); end if;
  end loop;

  -- tarefas/reuniões/ajustes que deveriam ter lançamento neste mês mas
  -- ficaram de fora enquanto ele estava fechado
  for r in
    select id from public.schedule_tasks
    where completed_at is not null and deleted_at is null
      and date_trunc('month', coalesce(actual_end_date, (completed_at at time zone 'America/Sao_Paulo')::date))::date = v_month
  loop perform public.sync_task_time_entries(r.id); end loop;
  for r in
    select id from public.activities
    where type = 'reuniao' and deleted_at is null and date_trunc('month', activity_date)::date = v_month
  loop perform public.sync_activity_time_entries(r.id); end loop;
  for r in
    select id from public.hour_adjustments where status = 'aprovado' and date_trunc('month', entry_date)::date = v_month
  loop perform public.sync_adjustment_time_entry(r.id); end loop;
end;
$$;

revoke all on function public.close_hours_month(date) from public;
revoke all on function public.reopen_hours_month(date) from public;
grant execute on function public.close_hours_month(date) to authenticated;
grant execute on function public.reopen_hours_month(date) to authenticated;

-- Previsto × realizado por projeto (respeita a RLS de quem chama).
--   planned_hours: soma das alocações das tarefas do cronograma (abertas e concluídas)
--   realized_hours / realized_cost: soma de time_entries
--   planned_cost: alocações × valor/hora ATUAL da área de cada pessoa
create or replace function public.project_hours_summary()
returns table (
  project_id uuid, project_name text, is_archived boolean, budget_hours numeric,
  planned_hours numeric, planned_cost numeric, realized_hours numeric, realized_cost numeric
)
language sql
stable
security invoker
set search_path = public
as $$
  with planned as (
    select t.project_id,
           sum(coalesce(str.hours, t.estimated_hours)) as hours,
           sum(coalesce(str.hours, t.estimated_hours) * coalesce(wa.hourly_rate, 0)) as cost
    from public.schedule_tasks t
    join public.schedule_task_resources str on str.task_id = t.id
    join public.resources r on r.id = str.resource_id
    left join public.work_areas wa on wa.id = r.area_id
    where t.deleted_at is null
    group by t.project_id
  ), realized as (
    select te.project_id, sum(te.hours) as hours, sum(te.hours * coalesce(te.hourly_rate, 0)) as cost
    from public.time_entries te
    group by te.project_id
  )
  select p.id, p.name, p.is_archived, p.budget_hours,
         coalesce(pl.hours, 0), coalesce(pl.cost, 0),
         coalesce(re.hours, 0), coalesce(re.cost, 0)
  from public.projects p
  left join planned pl on pl.project_id = p.id
  left join realized re on re.project_id = p.id
  order by p.name;
$$;

-- ------------------------------------------------------------
-- RLS das tabelas novas
-- ------------------------------------------------------------
alter table public.work_areas enable row level security;
alter table public.activity_participants enable row level security;
alter table public.time_entries enable row level security;
alter table public.project_members enable row level security;
alter table public.hour_closures enable row level security;
alter table public.hour_adjustments enable row level security;

-- Áreas de atuação: todo mundo logado vê; só gestor cadastra/edita.
drop policy if exists "logado - work_areas" on public.work_areas;
drop policy if exists "ver work_areas" on public.work_areas;
drop policy if exists "gestor - work_areas" on public.work_areas;
create policy "ver work_areas" on public.work_areas for select
  using (auth.role() = 'authenticated' and public.is_active_user());
create policy "gestor - work_areas" on public.work_areas for all
  using (public.is_manager()) with check (public.is_manager());

drop policy if exists "area - activity_participants" on public.activity_participants;
create policy "area - activity_participants" on public.activity_participants for all
  using (auth.role() = 'authenticated' and public.user_can_access_project((select project_id from public.activities where id = activity_id)))
  with check (auth.role() = 'authenticated' and public.user_can_access_project((select project_id from public.activities where id = activity_id)));

-- Só leitura: ninguém grava em time_entries pelo app.
drop policy if exists "area - time_entries" on public.time_entries;
create policy "area - time_entries" on public.time_entries for select
  using (auth.role() = 'authenticated' and public.user_can_access_project(project_id));

drop policy if exists "ver project_members" on public.project_members;
drop policy if exists "gestor - project_members" on public.project_members;
create policy "ver project_members" on public.project_members for select
  using (auth.role() = 'authenticated' and public.user_can_access_project(project_id));
create policy "gestor - project_members" on public.project_members for all
  using (public.is_manager() and public.user_can_access_project(project_id))
  with check (public.is_manager() and public.user_can_access_project(project_id));

-- Fechamentos: todos veem; gravação só pelas funções close/reopen.
drop policy if exists "ver hour_closures" on public.hour_closures;
create policy "ver hour_closures" on public.hour_closures for select
  using (auth.role() = 'authenticated' and public.is_active_user());

-- Ajustes: quem acessa o projeto vê e pede; o gatilho garante que só
-- gestor aprova. Pedido pendente pode ser apagado por quem pediu.
drop policy if exists "ver hour_adjustments" on public.hour_adjustments;
drop policy if exists "pedir hour_adjustments" on public.hour_adjustments;
drop policy if exists "revisar hour_adjustments" on public.hour_adjustments;
drop policy if exists "apagar hour_adjustments" on public.hour_adjustments;
create policy "ver hour_adjustments" on public.hour_adjustments for select
  using (auth.role() = 'authenticated' and public.user_can_access_project(project_id));
create policy "pedir hour_adjustments" on public.hour_adjustments for insert
  with check (auth.role() = 'authenticated' and public.user_can_access_project(project_id));
create policy "revisar hour_adjustments" on public.hour_adjustments for update
  using (public.is_manager() and public.user_can_access_project(project_id))
  with check (public.is_manager() and public.user_can_access_project(project_id));
create policy "apagar hour_adjustments" on public.hour_adjustments for delete
  using (
    public.user_can_access_project(project_id)
    and not public.is_month_closed(entry_date)
    and ((status = 'pendente' and requested_by = auth.uid()) or public.is_manager())
  );

-- ============================================================
-- Melhorias de estrutura (dez/2026)
--   1. Operações em várias etapas viraram funções (RPC) atômicas: ou
--      grava tudo, ou não grava nada.
--   2. Contagem de versão do projeto feita no banco (gatilho), valendo
--      pra qualquer forma de o card chegar na coluna de versão.
--   3. Permissões: pessoas, áreas, calendário e feriados só gestor
--      (admin/coordenador) altera; anexos num bucket PRIVADO, liberado só
--      pra quem tem acesso ao projeto do arquivo.
--   4. Consultas agregadas no banco (pendências/progresso por projeto e
--      conflitos de recurso), em vez de baixar tudo pro navegador.
-- Todas as RPCs são SECURITY INVOKER (padrão): rodam com a RLS de quem
-- chama, então não abrem acesso nenhum que a pessoa já não tivesse.
-- ============================================================

-- ------------------------------------------------------------
-- 3. Permissões
-- ------------------------------------------------------------
drop policy if exists "logado - resources" on public.resources;
drop policy if exists "ver resources" on public.resources;
drop policy if exists "gestor - resources" on public.resources;
create policy "ver resources" on public.resources for select
  using (auth.role() = 'authenticated' and public.is_active_user());
create policy "gestor - resources" on public.resources for all
  using (public.is_manager()) with check (public.is_manager());

drop policy if exists "logado - schedule_settings" on public.schedule_settings;
drop policy if exists "ver schedule_settings" on public.schedule_settings;
drop policy if exists "gestor - schedule_settings" on public.schedule_settings;
create policy "ver schedule_settings" on public.schedule_settings for select
  using (auth.role() = 'authenticated' and public.is_active_user());
create policy "gestor - schedule_settings" on public.schedule_settings for all
  using (public.is_manager()) with check (public.is_manager());

drop policy if exists "logado - holidays" on public.holidays;
drop policy if exists "ver holidays" on public.holidays;
drop policy if exists "gestor - holidays" on public.holidays;
create policy "ver holidays" on public.holidays for select
  using (auth.role() = 'authenticated' and public.is_active_user());
create policy "gestor - holidays" on public.holidays for all
  using (public.is_manager()) with check (public.is_manager());

-- Quem não é gestor ainda pode dizer "este recurso sou eu" (ou desfazer),
-- e nada além disso.
create or replace function public.link_my_resource(p_resource_id uuid, p_link boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_active_user() then
    raise exception 'Usuário sem acesso.';
  end if;
  if p_link then
    if exists (select 1 from public.resources where user_id = auth.uid() and id <> p_resource_id and deleted_at is null) then
      raise exception 'Você já está vinculado a outro recurso.';
    end if;
    update public.resources set user_id = auth.uid()
    where id = p_resource_id and deleted_at is null and (user_id is null or user_id = auth.uid());
    if not found then
      raise exception 'Esse recurso já está vinculado a outro usuário.';
    end if;
  else
    update public.resources set user_id = null where id = p_resource_id and user_id = auth.uid();
  end if;
end;
$$;

revoke all on function public.link_my_resource(uuid, boolean) from public;
grant execute on function public.link_my_resource(uuid, boolean) to authenticated;

-- Equipe do projeto (substitui a lista inteira de uma vez).
create or replace function public.set_project_members(p_project_id uuid, p_resource_ids uuid[])
returns void
language plpgsql
as $$
begin
  delete from public.project_members where project_id = p_project_id;
  insert into public.project_members (project_id, resource_id)
  select p_project_id, rid from unnest(coalesce(p_resource_ids, array[]::uuid[])) as rid
  on conflict do nothing;
end;
$$;

-- Anexos: bucket privado; o 2º pedaço do caminho é sempre o id do
-- projeto (activities/<projeto>/..., tasks/<projeto>/..., panel/<projeto>/...).
create or replace function public.storage_object_project(p_name text)
returns uuid
language sql
immutable
as $$
  select case
    when split_part(p_name, '/', 2) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then split_part(p_name, '/', 2)::uuid
  end;
$$;

insert into storage.buckets (id, name, public)
values ('attachments', 'attachments', false)
on conflict (id) do update set public = false;

drop policy if exists "leitura - attachments" on storage.objects;
drop policy if exists "upload - attachments" on storage.objects;
drop policy if exists "update - attachments" on storage.objects;
drop policy if exists "delete - attachments" on storage.objects;
create policy "leitura - attachments" on storage.objects for select
  using (bucket_id = 'attachments' and auth.role() = 'authenticated' and public.user_can_access_project(public.storage_object_project(name)));
create policy "upload - attachments" on storage.objects for insert
  with check (bucket_id = 'attachments' and auth.role() = 'authenticated' and public.user_can_access_project(public.storage_object_project(name)));
create policy "update - attachments" on storage.objects for update
  using (bucket_id = 'attachments' and auth.role() = 'authenticated' and public.user_can_access_project(public.storage_object_project(name)));
create policy "delete - attachments" on storage.objects for delete
  using (bucket_id = 'attachments' and auth.role() = 'authenticated' and public.user_can_access_project(public.storage_object_project(name)));

-- ------------------------------------------------------------
-- 2. Versionamento no banco
-- ------------------------------------------------------------
create or replace function public.count_version_arrival()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_version_col boolean;
  v_project public.projects%rowtype;
  v_threshold integer;
  v_count integer;
  v_label text;
  v_bump_id uuid;
begin
  if NEW.deleted_at is not null or NEW.counted_in_version or NEW.complexity is null then
    return null;
  end if;
  if TG_OP = 'UPDATE' and NEW.column_id is not distinct from OLD.column_id then
    return null;
  end if;

  select is_version_column into v_is_version_col from public.kanban_columns where id = NEW.column_id and deleted_at is null;
  if not coalesce(v_is_version_col, false) then
    return null;
  end if;

  -- O selo counted_in_version garante que o mesmo card nunca conta 2x,
  -- mesmo que saia da coluna e volte.
  update public.versions set counted_in_version = true where id = NEW.id;
  insert into public.version_pending_items (project_id, level, version_id, item_title)
  values (NEW.project_id, NEW.complexity, NEW.id, coalesce(nullif(NEW.title, ''), '(sem título)'));

  select * into v_project from public.projects where id = NEW.project_id for update;
  v_threshold := greatest(1, case NEW.complexity
    when 'grande' then v_project.version_threshold_grande
    when 'media' then v_project.version_threshold_media
    else v_project.version_threshold_minima end);

  select count(*) into v_count from public.version_pending_items where project_id = NEW.project_id and level = NEW.complexity;
  if v_count < v_threshold then
    return null;
  end if;

  update public.projects set
    version_major = version_major + (case when NEW.complexity = 'grande' then 1 else 0 end),
    version_minor = version_minor + (case when NEW.complexity = 'media' then 1 else 0 end),
    version_patch = version_patch + (case when NEW.complexity = 'minima' then 1 else 0 end)
  where id = NEW.project_id
  returning * into v_project;

  v_label := v_project.version_major || '.' || v_project.version_minor || '.' || v_project.version_patch;
  insert into public.version_bumps (project_id, level, version_label)
  values (NEW.project_id, NEW.complexity, v_label)
  returning id into v_bump_id;

  insert into public.version_bump_items (version_bump_id, version_id, item_title)
  select v_bump_id, version_id, item_title from public.version_pending_items
  where project_id = NEW.project_id and level = NEW.complexity;

  delete from public.version_pending_items where project_id = NEW.project_id and level = NEW.complexity;
  return null;
end;
$$;

drop trigger if exists count_version_arrival_trigger on public.versions;
create trigger count_version_arrival_trigger
after insert or update on public.versions
for each row execute function public.count_version_arrival();

-- Projeto novo já nasce com as colunas padrão do quadro (antes eram
-- criadas pelo navegador numa segunda chamada, que podia falhar).
create or replace function public.create_default_kanban_columns()
returns trigger
language plpgsql
as $$
begin
  insert into public.kanban_columns (project_id, name, position) values
    (NEW.id, 'Planejado', 0),
    (NEW.id, 'Em andamento', 1),
    (NEW.id, 'Concluído', 2);
  return null;
end;
$$;

drop trigger if exists create_default_kanban_columns_trigger on public.projects;
create trigger create_default_kanban_columns_trigger
after insert on public.projects
for each row execute function public.create_default_kanban_columns();

-- ------------------------------------------------------------
-- 1. Operações atômicas
-- ------------------------------------------------------------

-- Tarefa nova do cronograma + recursos + anexos (no card vinculado, que
-- o gatilho create_linked_kanban_card cria na mesma transação).
--   p_task:        { project_id, name, level, position, duration_value, duration_unit,
--                    start_date, end_date, assignee_id, daily_hours_override,
--                    requester_name, description, priority, checklist, estimated_hours }
--   p_resources:   [{ resource_id, hours }]
--   p_attachments: [{ file_url, file_name }]
create or replace function public.create_schedule_task(p_task jsonb, p_resources jsonb, p_attachments jsonb default '[]'::jsonb)
returns uuid
language plpgsql
as $$
declare
  v_task_id uuid;
  v_card_id uuid;
  v_project_id uuid := (p_task->>'project_id')::uuid;
begin
  if jsonb_array_length(coalesce(p_resources, '[]'::jsonb)) = 0 then
    raise exception 'Selecione ao menos um recurso.';
  end if;
  if coalesce((p_task->>'estimated_hours')::numeric, 0) <= 0 then
    raise exception 'Informe as horas da tarefa.';
  end if;

  insert into public.schedule_tasks (
    project_id, name, level, position, duration_value, duration_unit, start_date, end_date,
    assignee_id, daily_hours_override, requester_name, description, priority, checklist, estimated_hours
  ) values (
    v_project_id,
    coalesce(nullif(p_task->>'name', ''), 'Nova tarefa'),
    coalesce((p_task->>'level')::int, 0),
    coalesce((p_task->>'position')::int, 0),
    coalesce((p_task->>'duration_value')::numeric, 1),
    coalesce(p_task->>'duration_unit', 'dias'),
    (p_task->>'start_date')::date,
    (p_task->>'end_date')::date,
    nullif(p_task->>'assignee_id', '')::uuid,
    nullif(p_task->>'daily_hours_override', '')::numeric,
    p_task->>'requester_name',
    coalesce(p_task->>'description', ''),
    coalesce(p_task->>'priority', 'normal'),
    coalesce(p_task->'checklist', '[]'::jsonb),
    (p_task->>'estimated_hours')::numeric
  ) returning id into v_task_id;

  insert into public.schedule_task_resources (task_id, resource_id, hours)
  select v_task_id, (r->>'resource_id')::uuid, nullif(r->>'hours', '')::numeric
  from jsonb_array_elements(p_resources) r;

  if jsonb_array_length(coalesce(p_attachments, '[]'::jsonb)) > 0 then
    select id into v_card_id from public.versions where schedule_task_id = v_task_id limit 1;
    if v_card_id is not null then
      insert into public.attachments (project_id, version_id, file_url, file_name)
      select v_project_id, v_card_id, a->>'file_url', a->>'file_name'
      from jsonb_array_elements(p_attachments) a;
    end if;
  end if;

  return v_task_id;
end;
$$;

-- Troca os recursos de uma tarefa de uma vez só (antes: apagava tudo e
-- depois inseria — se o insert falhasse, a tarefa ficava sem ninguém).
create or replace function public.set_task_resources(p_task_id uuid, p_resources jsonb)
returns void
language plpgsql
as $$
begin
  if jsonb_array_length(coalesce(p_resources, '[]'::jsonb)) = 0 then
    raise exception 'Mantenha ao menos um recurso.';
  end if;
  delete from public.schedule_task_resources where task_id = p_task_id;
  insert into public.schedule_task_resources (task_id, resource_id, hours)
  select p_task_id, (r->>'resource_id')::uuid, nullif(r->>'hours', '')::numeric
  from jsonb_array_elements(p_resources) r;
end;
$$;

-- Troca as predecessoras de uma tarefa, recusando dependência circular
-- também no banco (não só na tela).
--   p_deps: [{ predecessor_id, lag_days }]
create or replace function public.set_task_dependencies(p_task_id uuid, p_deps jsonb)
returns void
language plpgsql
as $$
begin
  if exists (
    with recursive chain(id) as (
      select (d->>'predecessor_id')::uuid from jsonb_array_elements(coalesce(p_deps, '[]'::jsonb)) d
      union
      select sd.predecessor_id from public.schedule_dependencies sd
      join chain c on sd.task_id = c.id
      where sd.task_id <> p_task_id
    )
    select 1 from chain where id = p_task_id
  ) then
    raise exception 'Essa combinação criaria uma dependência circular.';
  end if;

  delete from public.schedule_dependencies where task_id = p_task_id;
  insert into public.schedule_dependencies (task_id, predecessor_id, lag_days)
  select p_task_id, (d->>'predecessor_id')::uuid, coalesce((d->>'lag_days')::numeric, 0)
  from jsonb_array_elements(coalesce(p_deps, '[]'::jsonb)) d;
end;
$$;

-- Reagendamento em cascata: todas as datas mudam juntas ou nenhuma muda.
--   p_updates: [{ id, start_date?, end_date?, duration_value?, duration_unit?, daily_hours_override? }]
create or replace function public.update_task_dates(p_updates jsonb)
returns void
language plpgsql
as $$
declare
  u jsonb;
begin
  for u in select * from jsonb_array_elements(coalesce(p_updates, '[]'::jsonb)) loop
    update public.schedule_tasks set
      start_date = coalesce((u->>'start_date')::date, start_date),
      end_date = coalesce((u->>'end_date')::date, end_date),
      duration_value = coalesce((u->>'duration_value')::numeric, duration_value),
      duration_unit = coalesce(u->>'duration_unit', duration_unit),
      daily_hours_override = case when u ? 'daily_hours_override' then nullif(u->>'daily_hours_override', '')::numeric else daily_hours_override end,
      updated_at = now()
    where id = (u->>'id')::uuid;
    if not found then
      raise exception 'Tarefa % não encontrada (ou sem permissão).', u->>'id';
    end if;
  end loop;
end;
$$;

-- Atividade (reunião/melhoria/correção) + participantes + anexos + card
-- no Kanban (melhoria/correção nova), tudo numa transação.
--   p_activity_id: null = nova
--   p_data: { type, person_name, activity_date, description, status, title,
--             complexity, priority, duration_hours }
--   p_participants: ids dos recursos (só reunião)
--   p_attachments:  [{ file_url, file_name }] (só atividade nova — na edição
--                   os anexos já são gravados um a um, na hora do upload)
create or replace function public.save_activity(
  p_activity_id uuid, p_project_id uuid, p_data jsonb,
  p_participants uuid[] default array[]::uuid[], p_attachments jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
as $$
declare
  v_id uuid := p_activity_id;
  v_type activity_type := (p_data->>'type')::activity_type;
  v_old_type activity_type;
  v_column_id uuid;
  v_position integer;
  v_card_id uuid;
begin
  if v_id is null then
    insert into public.activities (
      project_id, type, person_name, activity_date, description, status, title, complexity, priority, duration_hours
    ) values (
      p_project_id, v_type, p_data->>'person_name',
      coalesce((p_data->>'activity_date')::date, current_date),
      p_data->>'description', p_data->>'status', p_data->>'title',
      p_data->>'complexity', p_data->>'priority', nullif(p_data->>'duration_hours', '')::numeric
    ) returning id into v_id;
  else
    select type into v_old_type from public.activities where id = v_id;
    update public.activities set
      type = v_type,
      person_name = p_data->>'person_name',
      activity_date = coalesce((p_data->>'activity_date')::date, activity_date),
      description = p_data->>'description',
      status = p_data->>'status',
      title = p_data->>'title',
      complexity = p_data->>'complexity',
      priority = p_data->>'priority',
      duration_hours = nullif(p_data->>'duration_hours', '')::numeric
    where id = v_id;
    if not found then
      raise exception 'Atividade não encontrada (ou sem permissão).';
    end if;
  end if;

  if v_type = 'reuniao' or v_old_type = 'reuniao' then
    delete from public.activity_participants where activity_id = v_id;
    if v_type = 'reuniao' then
      insert into public.activity_participants (activity_id, resource_id)
      select v_id, rid from unnest(coalesce(p_participants, array[]::uuid[])) as rid
      on conflict do nothing;
    end if;
  end if;

  if p_activity_id is null and jsonb_array_length(coalesce(p_attachments, '[]'::jsonb)) > 0 then
    insert into public.attachments (project_id, activity_id, file_url, file_name)
    select p_project_id, v_id, a->>'file_url', a->>'file_name' from jsonb_array_elements(p_attachments) a;
  end if;

  if p_activity_id is null and v_type in ('melhoria', 'correcao') then
    select id into v_column_id from public.kanban_columns
    where project_id = p_project_id and deleted_at is null and lower(trim(name)) = 'não atribuídos'
    limit 1;
    if v_column_id is null then
      insert into public.kanban_columns (project_id, name, position, is_indicator)
      values (
        p_project_id, 'Não atribuídos',
        coalesce((select min(position) from public.kanban_columns where project_id = p_project_id and deleted_at is null), 0) - 1,
        true
      ) returning id into v_column_id;
    end if;

    select coalesce(max(position) + 1, 0) into v_position
    from public.versions where column_id = v_column_id and deleted_at is null;

    insert into public.versions (
      project_id, column_id, title, requester_name, change_date, description, position, priority, complexity
    ) values (
      p_project_id, v_column_id,
      coalesce(nullif(p_data->>'title', ''), case v_type when 'melhoria' then 'Melhoria' else 'Implementação' end),
      p_data->>'person_name',
      coalesce((p_data->>'activity_date')::date, current_date),
      p_data->>'description',
      v_position,
      coalesce(p_data->>'priority', case when v_type = 'correcao' then 'urgente' else 'normal' end),
      coalesce(p_data->>'complexity', 'media')
    ) returning id into v_card_id;

    insert into public.attachments (project_id, version_id, file_url, file_name)
    select p_project_id, v_card_id, a->>'file_url', a->>'file_name' from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) a;
  end if;

  return jsonb_build_object('id', v_id, 'card_id', v_card_id);
end;
$$;

-- Card novo do Kanban + anexos.
create or replace function public.create_kanban_card(p_data jsonb, p_attachments jsonb default '[]'::jsonb)
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  insert into public.versions (
    project_id, column_id, title, requester_name, assignee_id, assignee_name, change_date, due_date,
    description, priority, complexity, checklist, position
  ) values (
    (p_data->>'project_id')::uuid,
    (p_data->>'column_id')::uuid,
    p_data->>'title',
    p_data->>'requester_name',
    nullif(p_data->>'assignee_id', '')::uuid,
    p_data->>'assignee_name',
    coalesce((p_data->>'change_date')::date, current_date),
    nullif(p_data->>'due_date', '')::date,
    p_data->>'description',
    coalesce(p_data->>'priority', 'normal'),
    coalesce(p_data->>'complexity', 'media'),
    coalesce(p_data->'checklist', '[]'::jsonb),
    coalesce((p_data->>'position')::int, 0)
  ) returning id into v_id;

  insert into public.attachments (project_id, version_id, file_url, file_name)
  select (p_data->>'project_id')::uuid, v_id, a->>'file_url', a->>'file_name'
  from jsonb_array_elements(coalesce(p_attachments, '[]'::jsonb)) a;

  return v_id;
end;
$$;

-- Arrastar card no Kanban: muda a coluna do card e reordena a coluna de
-- destino numa transação só (antes eram N updates em paralelo).
create or replace function public.move_kanban_card(p_card_id uuid, p_column_id uuid, p_ordered_ids uuid[])
returns void
language plpgsql
as $$
begin
  update public.versions set column_id = p_column_id where id = p_card_id;
  if not found then
    raise exception 'Card não encontrado (ou sem permissão).';
  end if;
  update public.versions v set position = o.ord - 1
  from unnest(p_ordered_ids) with ordinality as o(id, ord)
  where v.id = o.id and v.column_id = p_column_id;
end;
$$;

-- ------------------------------------------------------------
-- 4. Consultas agregadas
-- ------------------------------------------------------------

-- Pendências (cards em coluna "indicador") e progresso de checklist por projeto.
create or replace function public.project_card_stats()
returns table (project_id uuid, pending_count bigint, checklist_done bigint, checklist_total bigint)
language sql
stable
as $$
  select v.project_id,
         count(*) filter (where kc.is_indicator),
         coalesce(sum((select count(*) from jsonb_array_elements(v.checklist) e where (e->>'done')::boolean)), 0)::bigint,
         coalesce(sum(jsonb_array_length(coalesce(v.checklist, '[]'::jsonb))), 0)::bigint
  from public.versions v
  left join public.kanban_columns kc on kc.id = v.column_id and kc.deleted_at is null
  where v.deleted_at is null
  group by v.project_id;
$$;

-- Alocações de tarefas ABERTAS que se cruzam com outra alocação aberta do
-- mesmo recurso (o agrupamento em "conflitos" continua na tela).
create or replace function public.resource_conflicts()
returns table (
  allocation_id uuid, resource_id uuid, resource_name text, area_name text,
  task_id uuid, task_name text, project_id uuid, project_name text, start_date date, end_date date
)
language sql
stable
as $$
  with alloc as (
    select str.id, str.resource_id, t.id as task_id, t.name, t.project_id, t.start_date, t.end_date
    from public.schedule_task_resources str
    join public.schedule_tasks t on t.id = str.task_id
    where t.deleted_at is null and t.completed_at is null
  )
  select a.id, a.resource_id, r.name, wa.name, a.task_id, a.name, a.project_id, p.name, a.start_date, a.end_date
  from alloc a
  join public.resources r on r.id = a.resource_id
  left join public.work_areas wa on wa.id = r.area_id
  join public.projects p on p.id = a.project_id
  where exists (
    select 1 from alloc b
    where b.resource_id = a.resource_id and b.id <> a.id
      and a.start_date < b.end_date and b.start_date < a.end_date
  );
$$;

grant execute on function
  public.create_schedule_task(jsonb, jsonb, jsonb),
  public.set_task_resources(uuid, jsonb),
  public.set_task_dependencies(uuid, jsonb),
  public.update_task_dates(jsonb),
  public.save_activity(uuid, uuid, jsonb, uuid[], jsonb),
  public.create_kanban_card(jsonb, jsonb),
  public.move_kanban_card(uuid, uuid, uuid[]),
  public.set_project_members(uuid, uuid[]),
  public.project_card_stats(),
  public.resource_conflicts(),
  public.project_hours_summary()
to authenticated;

-- ------------------------------------------------------------
-- Correção: "Excluir projeto" falhava sempre — o gatilho de auditoria
-- gravava audit_log apontando para o projeto recém-apagado e quebrava a
-- FK audit_log_project_id_fkey.
-- ------------------------------------------------------------
create or replace function public.log_audit_change()
returns trigger as $$
declare
  v_user_id uuid;
  v_user_email text;
  v_record_id uuid;
  v_changed jsonb;
  v_row jsonb;
  v_project_id uuid;
begin
  v_user_id := auth.uid();
  select email into v_user_email from public.user_profiles where id = v_user_id;

  if TG_OP = 'DELETE' then
    v_record_id := old.id;
    v_changed := to_jsonb(old);
    v_row := to_jsonb(old);
  elsif TG_OP = 'UPDATE' then
    v_record_id := new.id;
    v_changed := jsonb_build_object('before', to_jsonb(old), 'after', to_jsonb(new));
    v_row := to_jsonb(new);
  else
    v_record_id := new.id;
    v_changed := to_jsonb(new);
    v_row := to_jsonb(new);
  end if;

  -- projects é o próprio projeto (project_id = id dele); as outras 4
  -- tabelas rastreadas já têm project_id como coluna direta.
  if TG_TABLE_NAME = 'projects' then
    v_project_id := v_record_id;
  else
    v_project_id := (v_row->>'project_id')::uuid;
  end if;

  -- Exclusão de projeto: o projeto já não existe quando este gatilho roda
  -- (é "after delete"), então gravar project_id apontando pra ele quebra a
  -- FK e impede a exclusão. O registro da exclusão do próprio projeto fica
  -- sem project_id; as exclusões em cascata dos filhos não são registradas
  -- (o histórico do projeto todo some junto com ele, por cascade).
  if TG_OP = 'DELETE' and not exists (select 1 from public.projects where id = v_project_id) then
    if TG_TABLE_NAME <> 'projects' then
      return old;
    end if;
    v_project_id := null;
  end if;

  insert into public.audit_log (table_name, record_id, project_id, action, user_id, user_email, changed_fields)
  values (TG_TABLE_NAME, v_record_id, v_project_id, lower(TG_OP), v_user_id, v_user_email, v_changed);

  if TG_OP = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$ language plpgsql security definer;
