-- Migração 2026-12-17: Google Workspace (conexão Google por usuário, pasta do
-- Drive no projeto, caixa 'Atas para revisar' do Meet). Pode rodar mais de uma vez.

-- ------------------------------------------------------------
-- Google Workspace: conexão Google por usuário, pasta do Drive no
-- projeto e caixa "Atas para revisar" (reuniões do Meet).
--
-- O token do Google (refresh token) fica em google_connections, que NÃO
-- tem política de leitura para o app: só as funções do servidor (Edge
-- Functions, com a service role) leem. O app vê só o status pela função
-- my_google_connection().
-- ------------------------------------------------------------

create table if not exists public.google_connections (
  user_id uuid primary key references public.user_profiles(id) on delete cascade,
  google_email text,
  refresh_token text not null,
  scopes text,
  connected_at timestamptz not null default now(),
  last_sync_at timestamptz,
  last_error text
);
alter table public.google_connections enable row level security;
-- (sem políticas: nenhum acesso pelo app; só a service role)

create or replace function public.my_google_connection()
returns table (google_email text, scopes text, connected_at timestamptz, last_sync_at timestamptz, last_error text)
language sql
stable
security definer
set search_path = public
as $$
  select google_email, scopes, connected_at, last_sync_at, last_error
  from public.google_connections where user_id = auth.uid()
$$;
grant execute on function public.my_google_connection() to authenticated;

create or replace function public.disconnect_google()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.google_connections where user_id = auth.uid()
$$;
grant execute on function public.disconnect_google() to authenticated;

-- Pasta do Drive do projeto (o id da pasta e quem ligou: a listagem usa a
-- conexão Google de quem ligou a pasta).
alter table public.projects add column if not exists drive_folder_id text;
alter table public.projects add column if not exists drive_folder_name text;
alter table public.projects add column if not exists drive_folder_linked_by uuid references public.user_profiles(id) on delete set null;

-- Link da ata/fonte externa de uma atividade (ex.: notas do Gemini).
alter table public.activities add column if not exists source_url text;

-- Reuniões do Meet encontradas pela sincronização, esperando revisão.
create table if not exists public.meet_imports (
  id uuid primary key default gen_random_uuid(),
  conference_record text not null unique,          -- conferenceRecords/{id} do Meet
  found_by uuid references public.user_profiles(id) on delete set null,
  meeting_code text,
  title text,
  started_at timestamptz,
  ended_at timestamptz,
  duration_minutes integer,
  -- [{name, email, user_id, resource_id, kind: 'interno'|'externo'|'anonimo'}]
  participants jsonb not null default '[]'::jsonb,
  notes_doc_url text,
  transcript_doc_url text,
  recording_url text,
  summary text,
  next_steps text,
  notes_text text,
  suggested_project_id uuid references public.projects(id) on delete set null,
  status text not null default 'pendente' check (status in ('pendente', 'importada', 'descartada')),
  project_id uuid references public.projects(id) on delete set null,
  activity_id uuid references public.activities(id) on delete set null,
  reviewed_by uuid references public.user_profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists meet_imports_status_idx on public.meet_imports (status, started_at desc);
alter table public.meet_imports enable row level security;

-- Quem vê/revisa uma ata: quem a encontrou (dono da conexão), qualquer
-- participante da empresa reconhecido nela, e gestores.
create or replace function public.can_review_meet_import(p_import public.meet_imports)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_manager()
      or p_import.found_by = auth.uid()
      or exists (
        select 1 from jsonb_array_elements(p_import.participants) p
        where (p->>'user_id')::uuid = auth.uid()
           or (p->>'resource_id')::uuid in (select r.id from public.resources r where r.user_id = auth.uid())
      )
$$;

drop policy if exists meet_imports_select on public.meet_imports;
create policy meet_imports_select on public.meet_imports for select to authenticated
  using (public.can_review_meet_import(meet_imports));
-- inserção só pelo servidor (service role); mudanças de status só pelas RPCs abaixo.

-- Marca a ata como importada (o app não tem permissão de alterar
-- meet_imports diretamente; só por aqui, e só se a ata ainda estiver pendente).
create or replace function public._mark_meet_import_done(p_import_id uuid, p_project_id uuid, p_activity_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_imp public.meet_imports%rowtype;
begin
  select * into v_imp from public.meet_imports where id = p_import_id for update;
  if not found or not public.can_review_meet_import(v_imp) then
    raise exception 'Ata não encontrada (ou sem acesso).';
  end if;
  if v_imp.status <> 'pendente' then
    raise exception 'Esta ata já foi %.', v_imp.status;
  end if;
  if not exists (select 1 from public.activities a where a.id = p_activity_id and a.project_id = p_project_id) then
    raise exception 'Reunião criada não encontrada.';
  end if;
  update public.meet_imports set
    status = 'importada', project_id = p_project_id, activity_id = p_activity_id,
    reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_import_id;
end;
$$;
revoke execute on function public._mark_meet_import_done(uuid, uuid, uuid) from public;
grant execute on function public._mark_meet_import_done(uuid, uuid, uuid) to authenticated;

-- Confirma a ata: cria a reunião no Diário do projeto (save_activity, com as
-- regras de sempre: horas para cada participante da empresa) e marca a ata
-- como importada. Tudo numa transação.
create or replace function public.confirm_meet_import(
  p_import_id uuid,
  p_project_id uuid,
  p_resource_ids uuid[],
  p_external_names text[] default array[]::text[],
  p_duration_hours numeric default null,
  p_activity_date date default null,
  p_description text default null
)
returns uuid
language plpgsql
as $$
declare
  v_imp public.meet_imports%rowtype;
  v_names text;
  v_result jsonb;
  v_activity uuid;
begin
  select * into v_imp from public.meet_imports where id = p_import_id;
  if not found then
    raise exception 'Ata não encontrada (ou sem acesso).';
  end if;
  if v_imp.status <> 'pendente' then
    raise exception 'Esta ata já foi %.', v_imp.status;
  end if;
  if p_project_id is null then
    raise exception 'Escolha o projeto da reunião.';
  end if;
  if not public.user_can_access_project(p_project_id) then
    raise exception 'Você não tem acesso a esse projeto.';
  end if;
  if coalesce(p_duration_hours, 0) <= 0 then
    raise exception 'Informe a duração da reunião.';
  end if;

  select string_agg(n, ', ') into v_names from (
    select r.name as n from public.resources r where r.id = any(coalesce(p_resource_ids, array[]::uuid[]))
    union all
    select trim(x) from unnest(coalesce(p_external_names, array[]::text[])) x where trim(x) <> ''
  ) t;
  if coalesce(v_names, '') = '' then
    raise exception 'Adicione ao menos um participante.';
  end if;

  v_result := public.save_activity(
    null, p_project_id,
    jsonb_build_object(
      'type', 'reuniao',
      'person_name', v_names,
      'activity_date', coalesce(p_activity_date, (v_imp.started_at at time zone 'America/Sao_Paulo')::date, current_date),
      'description', coalesce(nullif(trim(p_description), ''), v_imp.summary, coalesce(v_imp.title, 'Reunião do Meet')),
      'duration_hours', round(p_duration_hours, 2)
    ),
    coalesce(p_resource_ids, array[]::uuid[])
  );
  v_activity := (v_result->>'id')::uuid;

  update public.activities set source_url = coalesce(v_imp.notes_doc_url, v_imp.transcript_doc_url, v_imp.recording_url)
  where id = v_activity;

  perform public._mark_meet_import_done(p_import_id, p_project_id, v_activity);
  return v_activity;
end;
$$;
grant execute on function public.confirm_meet_import(uuid, uuid, uuid[], text[], numeric, date, text) to authenticated;

create or replace function public.discard_meet_import(p_import_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_imp public.meet_imports%rowtype;
begin
  select * into v_imp from public.meet_imports where id = p_import_id;
  if not found or not public.can_review_meet_import(v_imp) then
    raise exception 'Ata não encontrada (ou sem acesso).';
  end if;
  update public.meet_imports set status = 'descartada', reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_import_id and status = 'pendente';
end;
$$;
grant execute on function public.discard_meet_import(uuid) to authenticated;

-- Devolve uma ata descartada para a caixa (desfazer).
create or replace function public.restore_meet_import(p_import_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_imp public.meet_imports%rowtype;
begin
  select * into v_imp from public.meet_imports where id = p_import_id;
  if not found or not public.can_review_meet_import(v_imp) then
    raise exception 'Ata não encontrada (ou sem acesso).';
  end if;
  update public.meet_imports set status = 'pendente', reviewed_by = null, reviewed_at = null
  where id = p_import_id and status = 'descartada';
end;
$$;
grant execute on function public.restore_meet_import(uuid) to authenticated;
