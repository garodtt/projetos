-- Migração 2026-12-08b: dias úteis no banco, Término = último dia trabalhado
-- e dependências respeitadas. Pode rodar mais de uma vez (a conversão dos
-- dados existentes só acontece na primeira).

-- ------------------------------------------------------------
-- Cronograma: dias úteis no banco e Término = último dia trabalhado.
--
-- Regras (as mesmas da tela):
--   * Dia útil: segunda a sexta (sábado/domingo conforme schedule_settings),
--     fora os feriados nacionais (com Carnaval, Sexta-feira Santa e Corpus
--     Christi) e os feriados cadastrados.
--   * Tarefa de N dias começa num dia útil e termina no N-ésimo dia útil
--     (o Término é o último dia trabalhado, inclusivo). Ex.: 5 dias a partir
--     de segunda, com feriado na sexta → termina na segunda seguinte.
--   * Dependência: a tarefa só começa no próximo dia útil depois do Término
--     da predecessora (+ atraso em dias, se houver).
-- ------------------------------------------------------------


-- Gatilho Cronograma -> Kanban na versão que não apaga a descrição do card
-- quando a tarefa não tem descrição (bancos antigos ainda tinham a versão
-- que gravava vazio e quebrava ao atualizar datas).
create or replace function public.sync_schedule_to_kanban()
returns trigger as $$
declare
  v_progress integer;
begin
  if NEW.checklist is distinct from OLD.checklist
     or NEW.description is distinct from OLD.description
     or NEW.priority is distinct from OLD.priority
     or NEW.requester_name is distinct from OLD.requester_name
     or NEW.end_date is distinct from OLD.end_date
  then
    v_progress := public.checklist_progress(NEW.checklist);
    update public.versions
    set checklist = NEW.checklist,
        progress_percent = v_progress,
        description = coalesce(NEW.description, description),
        priority = coalesce(NEW.priority, priority),
        requester_name = coalesce(NEW.requester_name, requester_name),
        due_date = NEW.end_date
    where schedule_task_id = NEW.id
      and (
        checklist is distinct from NEW.checklist
        or progress_percent is distinct from v_progress
        or description is distinct from coalesce(NEW.description, description)
        or priority is distinct from coalesce(NEW.priority, priority)
        or requester_name is distinct from coalesce(NEW.requester_name, requester_name)
        or due_date is distinct from NEW.end_date
      );
  end if;
  return NEW;
end;
$$ language plpgsql security definer;

create or replace function public.easter_sunday(p_year int)
returns date language plpgsql immutable as $$
declare a int; b int; c int; d int; e int; f int; g int; h int; i int; k int; l int; m int; mo int; da int;
begin
  a := p_year % 19; b := p_year / 100; c := p_year % 100; d := b / 4; e := b % 4;
  f := (b + 8) / 25; g := (b - f + 1) / 3; h := (19 * a + b - d - g + 15) % 30;
  i := c / 4; k := c % 4; l := (32 + 2 * e + 2 * i - h - k) % 7;
  m := (a + 11 * h + 22 * l) / 451;
  mo := (h + l - 7 * m + 114) / 31; da := ((h + l - 7 * m + 114) % 31) + 1;
  return make_date(p_year, mo, da);
end $$;

create or replace function public.is_national_holiday(p_date date)
returns boolean language plpgsql immutable as $$
declare y int := extract(year from p_date)::int; e date := public.easter_sunday(extract(year from p_date)::int);
begin
  return p_date in (
    make_date(y, 1, 1), e - 48, e - 47, e - 2, e + 60,
    make_date(y, 4, 21), make_date(y, 5, 1), make_date(y, 9, 7), make_date(y, 10, 12),
    make_date(y, 11, 2), make_date(y, 11, 15), make_date(y, 11, 20), make_date(y, 12, 25)
  );
end $$;

create or replace function public.is_business_day(p_date date)
returns boolean language plpgsql stable as $$
declare s public.schedule_settings%rowtype; dow int := extract(isodow from p_date)::int;
begin
  select * into s from public.schedule_settings where id = 1;
  if dow = 6 and not coalesce(s.saturday_is_business_day, false) then return false; end if;
  if dow = 7 and not coalesce(s.sunday_is_business_day, false) then return false; end if;
  if coalesce(s.use_national_holidays, true) and public.is_national_holiday(p_date) then return false; end if;
  if exists (select 1 from public.holidays h where h.date = p_date) then return false; end if;
  return true;
end $$;

-- O próprio dia, se for útil; senão o próximo dia útil.
create or replace function public.next_business_day(p_date date)
returns date language plpgsql stable as $$
declare d date := p_date; n int := 0;
begin
  while not public.is_business_day(d) and n < 400 loop d := d + 1; n := n + 1; end loop;
  return d;
end $$;

-- Último dia útil ANTES de p_date.
create or replace function public.prev_business_day(p_date date)
returns date language plpgsql stable as $$
declare d date := p_date - 1; n int := 0;
begin
  while not public.is_business_day(d) and n < 400 loop d := d - 1; n := n + 1; end loop;
  return d;
end $$;

-- Anda N dias úteis para frente a partir de p_date.
create or replace function public.add_business_days(p_date date, p_days int)
returns date language plpgsql stable as $$
declare d date := p_date; i int := 0;
begin
  while i < p_days loop
    d := d + 1;
    if public.is_business_day(d) then i := i + 1; end if;
  end loop;
  return d;
end $$;

-- Duração em dias de trabalho (mesma regra da tela).
create or replace function public.task_duration_days(p_value numeric, p_unit text, p_daily_override numeric)
returns int language plpgsql stable as $$
declare n numeric := coalesce(p_value, 0); daily numeric;
begin
  if p_unit = 'semanas' then return (n * 7)::int; end if;
  if p_unit = 'horas' then
    select coalesce(p_daily_override, daily_working_hours, 8) into daily from public.schedule_settings where id = 1;
    return greatest(1, ceil(n / coalesce(daily, 8)))::int;
  end if;
  return ceil(n)::int;
end $$;

-- Término (último dia trabalhado) de uma tarefa que começa em p_start.
create or replace function public.task_end_date(p_start date, p_value numeric, p_unit text, p_daily_override numeric)
returns date language plpgsql stable as $$
declare days int := public.task_duration_days(p_value, p_unit, p_daily_override);
begin
  if days <= 0 then return p_start; end if;
  return public.add_business_days(p_start, days - 1);
end $$;

-- Arruma o cronograma de um projeto: cada tarefa aberta começa num dia útil,
-- depois do Término de todas as predecessoras (+ atraso), e termina conforme
-- a duração e o calendário. Tarefas concluídas não mudam (são histórico).
-- Só empurra para frente. Devolve quantas tarefas mudaram.
create or replace function public.reschedule_project(p_project uuid)
returns integer language plpgsql as $$
declare
  t record; v_req date; v_start date; v_end date;
  v_changed int; v_total int := 0; v_pass int := 0;
begin
  loop
    v_changed := 0; v_pass := v_pass + 1;
    for t in
      select id, start_date, end_date, duration_value, duration_unit, daily_hours_override
      from public.schedule_tasks
      where project_id = p_project and deleted_at is null and completed_at is null
      order by start_date, position
    loop
      select max(p.end_date + 1 + ceil(d.lag_days)::int) into v_req
      from public.schedule_dependencies d
      join public.schedule_tasks p on p.id = d.predecessor_id and p.deleted_at is null
      where d.task_id = t.id;
      v_start := public.next_business_day(greatest(t.start_date, coalesce(v_req, t.start_date)));
      v_end := public.task_end_date(v_start, t.duration_value, t.duration_unit, t.daily_hours_override);
      if v_start <> t.start_date or v_end <> t.end_date then
        update public.schedule_tasks set start_date = v_start, end_date = v_end, updated_at = now() where id = t.id;
        v_changed := v_changed + 1;
      end if;
    end loop;
    v_total := v_total + v_changed;
    exit when v_changed = 0 or v_pass >= 50;
  end loop;
  return v_total;
end $$;

grant execute on function public.reschedule_project(uuid) to authenticated;
grant execute on function public.is_business_day(date), public.next_business_day(date), public.prev_business_day(date),
  public.add_business_days(date, int), public.task_end_date(date, numeric, text, numeric) to authenticated;

-- Confere se alguma dependência que envolve as tarefas informadas ficou
-- com a sucessora (aberta) começando antes do fim da predecessora.
create or replace function public.assert_dependencies_ok(p_task_ids uuid[])
returns void language plpgsql as $$
declare v record;
begin
  select s.name as succ, p.name as pred, p.end_date + 1 + ceil(d.lag_days)::int as req
  into v
  from public.schedule_dependencies d
  join public.schedule_tasks s on s.id = d.task_id and s.deleted_at is null and s.completed_at is null
  join public.schedule_tasks p on p.id = d.predecessor_id and p.deleted_at is null
  where (d.task_id = any(p_task_ids) or d.predecessor_id = any(p_task_ids))
    and s.start_date < p.end_date + 1 + ceil(d.lag_days)::int
  limit 1;
  if found then
    raise exception '"%" não pode começar antes de % — depende de "%". Use "Corrigir cronograma" na aba Cronograma.',
      v.succ, to_char(public.next_business_day(v.req), 'DD/MM/YYYY'), v.pred;
  end if;
end $$;

create or replace function public.update_task_dates(p_updates jsonb)
returns void
language plpgsql
as $$
declare
  u jsonb;
  v_ids uuid[] := '{}';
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
    v_ids := v_ids || (u->>'id')::uuid;
  end loop;
  perform public.assert_dependencies_ok(v_ids);
end;
$$;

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

  perform public.assert_dependencies_ok(array[p_task_id]);
end;
$$;

-- Conflito de agenda com Término inclusivo: tarefas que dividem pelo menos
-- um dia se cruzam.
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
      and a.start_date <= b.end_date and b.start_date <= a.end_date
  )
$$;

-- Conversão única dos dados existentes: o Término guardado era o dia
-- seguinte ao último dia trabalhado. Passa a ser o último dia trabalhado e,
-- em seguida, arruma as tarefas abertas que desrespeitavam dependências ou
-- o calendário. Roda só uma vez (marcada em app_migrations).
create table if not exists public.app_migrations (key text primary key, applied_at timestamptz not null default now());
alter table public.app_migrations enable row level security;

do $$
declare v_conv int; v_fix int := 0; p record;
begin
  if exists (select 1 from public.app_migrations where key = 'termino_inclusivo') then
    raise notice 'Término inclusivo já aplicado antes — nada a converter.';
    return;
  end if;
  update public.schedule_tasks
  set end_date = greatest(start_date, public.prev_business_day(end_date))
  where end_date > start_date;
  get diagnostics v_conv = row_count;
  for p in select id from public.projects loop
    v_fix := v_fix + public.reschedule_project(p.id);
  end loop;
  insert into public.app_migrations (key) values ('termino_inclusivo');
  raise notice 'Cronograma: % término(s) convertidos para o último dia trabalhado; % tarefa(s) reajustada(s) por dependência/calendário.', v_conv, v_fix;
end $$;
