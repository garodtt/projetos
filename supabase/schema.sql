-- ============================================================
-- Gestão de Projetos — schema completo
-- Rode este arquivo inteiro em um projeto Supabase NOVO e VAZIO.
-- Não execute isso em um banco que já tenha essas tabelas.
--
-- Login agora é obrigatório (políticas exigem auth.role() =
-- 'authenticated'). Depois de rodar este arquivo, crie pelo menos um
-- usuário em Authentication → Users antes de usar o app — sem isso,
-- ninguém consegue entrar.
-- ============================================================

create extension if not exists "pgcrypto";

-- ------------------------------------------------------------
-- Tipos
-- ------------------------------------------------------------
create type activity_type as enum ('reuniao', 'melhoria', 'correcao');

-- ------------------------------------------------------------
-- Pastas (agrupam projetos na barra lateral)
-- ------------------------------------------------------------
create table public.folders (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------
-- Governança: áreas (BUs) e perfis de usuário
--
-- Fase 2a — só o modelo de dados. Ainda NÃO restringe quem vê o quê
-- (isso é a Fase 2c, feita separada e só depois de todo mundo já ter
-- área/papel configurados corretamente).
-- ------------------------------------------------------------
create table public.areas (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  created_at timestamptz not null default now()
);

insert into public.areas (name) values ('Geral') on conflict (name) do nothing;

-- Espelha auth.users (que o app não pode consultar direto, por segurança
-- do próprio Supabase) numa tabela que o app consegue ler/gerenciar.
create table public.user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'usuario' check (role in ('usuario', 'coordenador', 'admin')),
  disabled_at timestamptz,
  created_at timestamptz not null default now()
);

-- Quais áreas cada usuário pode ver (N:N). Papel de admin, por convenção,
-- ignora essa tabela e vê todas as áreas — ver current_user_role() e a
-- função user_can_access_project(), que só chega na Fase 2c.
create table public.user_areas (
  user_id uuid not null references public.user_profiles(id) on delete cascade,
  area_id uuid not null references public.areas(id) on delete cascade,
  primary key (user_id, area_id)
);

-- Toda vez que uma conta nova é criada (painel do Supabase ou convite),
-- espelha automaticamente pra user_profiles com papel padrão "usuario".
create or replace function public.handle_new_auth_user()
returns trigger as $$
begin
  insert into public.user_profiles (id, email, role)
  values (new.id, new.email, 'usuario')
  on conflict (id) do nothing;
  return new;
end;
$$ language plpgsql security definer;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_auth_user();

-- Helper usado dentro de outras políticas (e futuramente em
-- user_can_access_project, na Fase 2c). É security definer de propósito:
-- lê user_profiles ignorando a RLS dela mesma, pra evitar recursão infinita
-- (uma política em user_profiles que consultasse user_profiles de novo).
create or replace function public.current_user_role()
returns text
language sql
security definer
stable
as $$
  select role from public.user_profiles where id = auth.uid() and disabled_at is null;
$$;

-- Usada nas tabelas que hoje só exigem "estar logado", sem depender de
-- projeto/área — precisam checar isso à parte, já que quem está
-- desativado continua com sessão de autenticação válida no Supabase (só
-- não tem mais acesso a nada dentro do app).
create or replace function public.is_active_user()
returns boolean
language sql
security definer
stable
as $$
  select exists (select 1 from public.user_profiles where id = auth.uid() and disabled_at is null);
$$;

-- ------------------------------------------------------------
-- Projetos
-- ------------------------------------------------------------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  folder_id uuid references public.folders(id) on delete set null,
  name text not null,
  description text,
  objectives text,
  scope text,
  version_major integer not null default 1,
  version_minor integer not null default 0,
  version_patch integer not null default 0,
  version_threshold_grande integer not null default 1,
  version_threshold_media integer not null default 1,
  version_threshold_minima integer not null default 1,
  is_archived boolean not null default false,
  area_id uuid references public.areas(id),
  created_by uuid references public.user_profiles(id) on delete set null,
  updated_by uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index on public.projects(folder_id);
create index on public.projects(area_id);

-- Fase 2c — usada nas políticas de todas as tabelas que dependem de um
-- projeto (direto ou via 1 salto, ex: schedule_task_resources -> task_id
-- -> schedule_tasks.project_id). Admin sempre passa; usuário comum só
-- passa se a área do projeto estiver entre as áreas atribuídas a ele.
-- Igual a user_can_access_project, mas recebendo a área direto (não o
-- projeto) — necessário pra política de "projects" em si, porque durante
-- um INSERT a linha nova ainda não está visível pra um self-join back na
-- própria tabela (testado: causava erro ao criar projeto).
create or replace function public.user_can_access_area(p_area_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select public.is_active_user() and (
    exists (
      select 1 from public.user_profiles up
      where up.id = auth.uid() and up.role = 'admin'
    )
    or exists (
      select 1 from public.user_areas ua
      where ua.area_id = p_area_id and ua.user_id = auth.uid()
    )
  );
$$;

create or replace function public.user_can_access_project(p_project_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select public.is_active_user() and (
    exists (
      select 1 from public.user_profiles up
      where up.id = auth.uid() and up.role = 'admin'
    )
    or exists (
      select 1 from public.projects p
      join public.user_areas ua on ua.area_id = p.area_id
      where p.id = p_project_id and ua.user_id = auth.uid()
    )
  );
$$;

-- Lista quem pode ser escolhido como "Responsável" num card do Kanban
-- daquele projeto (admin, ou quem tem a área do projeto atribuída).
-- security definer é necessário aqui: a policy normal de user_profiles só
-- deixa cada um ver o próprio perfil, então sem isso um usuário comum
-- veria essa lista vazia (só ele mesmo).
create or replace function public.assignable_users_for_project(p_project_id uuid)
returns table (id uuid, email text)
language sql
security definer
stable
as $$
  select up.id, up.email
  from public.user_profiles up
  where public.user_can_access_project(p_project_id)
    and up.disabled_at is null
    and (
      up.role = 'admin'
      or exists (
        select 1 from public.user_areas ua
        join public.projects p on p.area_id = ua.area_id
        where ua.user_id = up.id and p.id = p_project_id
      )
    )
  order by up.email;
$$;

-- Só quem já pode acessar o projeto (via user_can_access_project) pode
-- chamar essa função — evita que alguém sem relação nenhuma com o
-- projeto use a função pra descobrir e-mails de usuários do sistema.
revoke all on function public.assignable_users_for_project(uuid) from public;
grant execute on function public.assignable_users_for_project(uuid) to authenticated;

-- ------------------------------------------------------------
-- Colunas do quadro Kanban
-- ------------------------------------------------------------
create table public.kanban_columns (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  position int not null default 0,
  is_indicator boolean not null default false,
  is_version_column boolean not null default false,
  color text,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);

create index on public.kanban_columns(project_id);

-- ------------------------------------------------------------
-- Itens do quadro Kanban (tarefas)
-- ------------------------------------------------------------
create table public.versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  column_id uuid references public.kanban_columns(id),
  title text not null,
  requester_name text not null,
  assignee_name text,
  assignee_id uuid references public.user_profiles(id) on delete set null,
  change_date date not null default current_date,
  due_date date,
  description text,
  priority text not null default 'normal' check (priority in ('normal', 'urgente')),
  complexity text not null default 'media' check (complexity in ('minima', 'media', 'grande')),
  position integer not null default 0,
  counted_in_version boolean not null default false,
  checklist jsonb not null default '[]'::jsonb,
  progress_percent integer not null default 0 check (progress_percent between 0 and 100),
  schedule_task_id uuid,
  deleted_at timestamptz,
  created_by uuid references public.user_profiles(id) on delete set null,
  updated_by uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index on public.versions(project_id);
create index on public.versions(column_id);

-- ------------------------------------------------------------
-- Atividades (reuniões, melhorias e correções)
-- ------------------------------------------------------------
create table public.activities (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  type activity_type not null,
  person_name text not null,
  activity_date date not null default current_date,
  description text not null,
  status text check (status is null or status in ('pendente', 'em_andamento', 'concluido')),
  title text,
  complexity text check (complexity is null or complexity in ('minima', 'media', 'grande')),
  priority text check (priority is null or priority in ('normal', 'urgente')),
  -- Duração da reunião em horas — entra nas horas de projeto de cada
  -- participante interno (ver activity_participants / time_entries).
  duration_hours numeric,
  deleted_at timestamptz,
  created_by uuid references public.user_profiles(id) on delete set null,
  updated_by uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint activities_duration_positive check (duration_hours is null or duration_hours > 0),
  constraint activities_meeting_requires_duration check (type <> 'reuniao' or duration_hours is not null)
);

create index on public.activities(project_id);

-- ------------------------------------------------------------
-- Anexos (múltiplos arquivos por atividade ou por item do quadro)
-- ------------------------------------------------------------
create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  activity_id uuid references public.activities(id) on delete cascade,
  version_id uuid references public.versions(id) on delete cascade,
  schedule_task_id uuid,
  file_url text not null,
  file_name text not null,
  created_at timestamptz not null default now(),
  constraint attachments_one_parent check (
    (activity_id is not null and version_id is null and schedule_task_id is null) or
    (activity_id is null and version_id is not null)
  )
);

create index on public.attachments(project_id);
create index on public.attachments(activity_id);
create index on public.attachments(version_id);

-- ------------------------------------------------------------
-- Painel livre (diagramas, notas e arquivos arrastáveis)
-- ------------------------------------------------------------
create table public.panel_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  type text not null default 'diagrama' check (type in ('diagrama', 'nota', 'imagem')),
  title text not null default 'Novo diagrama',
  diagram_xml text,
  diagram_svg text,
  note_text text,
  note_color text default '#fef08a',
  attachment_url text,
  attachment_name text,
  pos_x integer not null default 0,
  pos_y integer not null default 0,
  width integer,
  height integer,
  z_index integer not null default 0,
  deleted_at timestamptz,
  created_by uuid references public.user_profiles(id) on delete set null,
  updated_by uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index on public.panel_items(project_id);

-- ------------------------------------------------------------
-- Cronograma: tarefas
-- ------------------------------------------------------------
create table public.schedule_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  level integer not null default 0,
  position integer not null default 0,
  duration_value numeric not null default 1,
  duration_unit text not null default 'dias' check (duration_unit in ('horas', 'dias', 'semanas')),
  start_date date not null default current_date,
  end_date date not null default current_date,
  actual_start_date date,
  actual_end_date date,
  resource_names text,
  color text,
  progress_percent integer not null default 0 check (progress_percent between 0 and 100),
  daily_hours_override numeric,
  checklist jsonb not null default '[]'::jsonb,
  description text,
  priority text not null default 'normal' check (priority in ('normal', 'urgente')),
  requester_name text,
  assignee_id uuid references public.user_profiles(id) on delete set null,
  -- Horas da tarefa: quanto cada recurso alocado recebe no projeto quando
  -- a tarefa é concluída (cada alocação pode sobrescrever com o próprio
  -- valor em schedule_task_resources.hours).
  estimated_hours numeric not null default 0 check (estimated_hours >= 0),
  completed_at timestamptz,
  deleted_at timestamptz,
  created_by uuid references public.user_profiles(id) on delete set null,
  updated_by uuid references public.user_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index on public.schedule_tasks(project_id);
create index on public.schedule_tasks(assignee_id);

alter table public.versions add constraint versions_schedule_task_id_fkey
  foreign key (schedule_task_id) references public.schedule_tasks(id) on delete set null;
create index on public.versions(schedule_task_id);

alter table public.attachments add constraint attachments_schedule_task_id_fkey
  foreign key (schedule_task_id) references public.schedule_tasks(id) on delete set null;
create index on public.attachments(schedule_task_id);

-- ------------------------------------------------------------
-- Vínculo cronograma <-> Kanban: toda tarefa nova do cronograma ganha um
-- card correspondente em Tarefas, e o checklist/progresso dos dois ficam
-- sincronizados nos dois sentidos.
-- ------------------------------------------------------------

-- Calcula % a partir de um checklist (jsonb), igual à lógica já usada no
-- frontend — centralizado aqui pra usar nos dois gatilhos de sincronia.
create or replace function public.checklist_progress(p_checklist jsonb)
returns integer
language sql
immutable
as $$
  select case
    when p_checklist is null or jsonb_array_length(p_checklist) = 0 then 0
    else round(
      100.0 * (
        select count(*) from jsonb_array_elements(p_checklist) elem
        where (elem->>'done')::boolean
      ) / jsonb_array_length(p_checklist)
    )::integer
  end;
$$;

-- Cronograma -> Kanban. O "is distinct from" na condição do update é o que
-- evita loop infinito com o gatilho de baixo (só propaga se for uma
-- mudança de verdade).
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

create trigger sync_schedule_to_kanban_trigger
after update of checklist, description, priority, requester_name, end_date on public.schedule_tasks
for each row execute function public.sync_schedule_to_kanban();

-- Kanban -> Cronograma (mesma lógica, sentido contrário).
create or replace function public.sync_kanban_to_schedule()
returns trigger as $$
declare
  v_progress integer;
begin
  if NEW.schedule_task_id is not null and (
    NEW.checklist is distinct from OLD.checklist
    or NEW.description is distinct from OLD.description
    or NEW.priority is distinct from OLD.priority
    or NEW.requester_name is distinct from OLD.requester_name
  ) then
    v_progress := public.checklist_progress(NEW.checklist);
    update public.schedule_tasks
    set checklist = NEW.checklist,
        progress_percent = v_progress,
        description = coalesce(NEW.description, description),
        priority = coalesce(NEW.priority, priority),
        requester_name = coalesce(NEW.requester_name, requester_name)
    where id = NEW.schedule_task_id
      and (
        checklist is distinct from NEW.checklist
        or progress_percent is distinct from v_progress
        or description is distinct from coalesce(NEW.description, description)
        or priority is distinct from coalesce(NEW.priority, priority)
        or requester_name is distinct from coalesce(NEW.requester_name, requester_name)
      );
  end if;
  return NEW;
end;
$$ language plpgsql security definer;

create trigger sync_kanban_to_schedule_trigger
after update of checklist, description, priority, requester_name on public.versions
for each row execute function public.sync_kanban_to_schedule();

-- Toda tarefa nova do cronograma ganha um card correspondente em Tarefas —
-- vai pra coluna "Não atribuídos" (is_indicator) se existir, senão pra
-- primeira coluna do quadro. Se o projeto ainda não tiver nenhuma coluna,
-- não cria nada (evita erro; o card fica pra trás até existir uma coluna).
create or replace function public.create_linked_kanban_card()
returns trigger as $$
declare
  v_column_id uuid;
  v_next_position integer;
begin
  select id into v_column_id
  from public.kanban_columns
  where project_id = NEW.project_id and deleted_at is null
  order by is_indicator desc, position asc
  limit 1;

  if v_column_id is null then
    return NEW;
  end if;

  select coalesce(max(position) + 1, 0) into v_next_position
  from public.versions
  where column_id = v_column_id;

  insert into public.versions (
    project_id, column_id, title, requester_name, description, priority, assignee_id,
    checklist, progress_percent, due_date, schedule_task_id, position
  )
  values (
    NEW.project_id, v_column_id, NEW.name, coalesce(nullif(NEW.requester_name, ''), 'Cronograma'), coalesce(NEW.description, ''), NEW.priority, NEW.assignee_id,
    NEW.checklist, NEW.progress_percent, NEW.end_date, NEW.id, v_next_position
  );

  return NEW;
end;
$$ language plpgsql security definer;

create trigger create_linked_kanban_card_trigger
after insert on public.schedule_tasks
for each row execute function public.create_linked_kanban_card();

-- ------------------------------------------------------------
-- Registro de conclusões (item de checklist marcado, ou card inteiro
-- entrando na coluna de versão) — crédito vai pra quem estava logado no
-- momento da ação, não pro Responsável do card. Só gravado pelo gatilho;
-- ninguém escreve direto aqui.
-- ------------------------------------------------------------
create table public.completions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.user_profiles(id) on delete set null,
  user_email text,
  project_id uuid references public.projects(id) on delete cascade,
  version_id uuid references public.versions(id) on delete cascade,
  kind text not null check (kind in ('checklist_item', 'card')),
  item_text text,
  item_id text,
  created_at timestamptz not null default now()
);

create index on public.completions(user_id);
create index on public.completions(project_id);
create index on public.completions(created_at);

-- Antes de gravar: recalcula progress_percent a partir do checklist (fonte
-- única de verdade, não confia no que o cliente mandou) e, se bater 100%
-- com pelo menos 1 item, move o card pra coluna de versão automaticamente.
create or replace function public.sync_progress_and_auto_complete()
returns trigger as $$
declare
  v_version_col_id uuid;
begin
  NEW.progress_percent := public.checklist_progress(NEW.checklist);

  -- Só auto-move quando o CHECKLIST muda nesta atualização (ou é criação
  -- nova) — senão, mover o card manualmente pra fora da coluna de versão
  -- (um update que não toca no checklist) seria imediatamente desfeito por
  -- aqui, porque o checklist continuaria em 100% de qualquer forma.
  if NEW.progress_percent = 100
     and jsonb_array_length(coalesce(NEW.checklist, '[]'::jsonb)) > 0
     and (TG_OP = 'INSERT' or NEW.checklist is distinct from OLD.checklist)
  then
    select id into v_version_col_id
    from public.kanban_columns
    where project_id = NEW.project_id and is_version_column = true and deleted_at is null
    limit 1;
    if v_version_col_id is not null then
      NEW.column_id := v_version_col_id;
    end if;
  end if;

  return NEW;
end;
$$ language plpgsql;

create trigger sync_progress_and_auto_complete_trigger
before insert or update on public.versions
for each row execute function public.sync_progress_and_auto_complete();

create or replace function public.log_completions()
returns trigger as $$
declare
  v_user_id uuid;
  v_user_email text;
  v_is_version_col boolean;
  v_was_version_col boolean;
  v_old_checklist jsonb;
  v_old_done_ids text[];
  v_new_done_ids text[];
  elem jsonb;
begin
  v_user_id := auth.uid();
  select email into v_user_email from public.user_profiles where id = v_user_id;

  if TG_OP = 'UPDATE' then
    v_old_checklist := coalesce(OLD.checklist, '[]'::jsonb);
  else
    v_old_checklist := '[]'::jsonb;
  end if;

  -- Itens do checklist: MESMO padrão do card — existe no máximo 1 registro
  -- por item enquanto ele estiver done=true. Desmarcar remove; marcar de
  -- novo recria (nunca acumula pelas idas e vindas). O histórico de edição
  -- em si continua completo no audit_log, isso aqui é só "está marcado
  -- agora ou não".
  if NEW.checklist is distinct from v_old_checklist then
    select coalesce(array_agg(e->>'id'), array[]::text[]) into v_old_done_ids
    from jsonb_array_elements(v_old_checklist) e where (e->>'done')::boolean;

    select coalesce(array_agg(e->>'id'), array[]::text[]) into v_new_done_ids
    from jsonb_array_elements(coalesce(NEW.checklist, '[]'::jsonb)) e where (e->>'done')::boolean;

    for elem in select * from jsonb_array_elements(coalesce(NEW.checklist, '[]'::jsonb))
    loop
      if (elem->>'done')::boolean and not (v_old_done_ids @> array[elem->>'id']) then
        delete from public.completions where version_id = NEW.id and kind = 'checklist_item' and item_id = elem->>'id';
        insert into public.completions (user_id, user_email, project_id, version_id, kind, item_text, item_id)
        values (v_user_id, v_user_email, NEW.project_id, NEW.id, 'checklist_item', elem->>'text', elem->>'id');
      end if;
    end loop;

    for elem in select * from jsonb_array_elements(v_old_checklist)
    loop
      if (elem->>'done')::boolean and not (v_new_done_ids @> array[elem->>'id']) then
        delete from public.completions where version_id = NEW.id and kind = 'checklist_item' and item_id = elem->>'id';
      end if;
    end loop;
  end if;

  -- Card inteiro: diferente do checklist, isso reflete o ESTADO ATUAL, não
  -- um histórico — existe no máximo 1 registro por card, só enquanto ele
  -- estiver de fato na coluna de versão. Sair da coluna remove o registro;
  -- entrar de novo cria um novo (sem acumular um por cada ida e volta).
  if TG_OP = 'INSERT' or NEW.column_id is distinct from OLD.column_id then
    select is_version_column into v_is_version_col from public.kanban_columns where id = NEW.column_id;
    if TG_OP = 'UPDATE' then
      select is_version_column into v_was_version_col from public.kanban_columns where id = OLD.column_id;
    else
      v_was_version_col := false;
    end if;

    if v_is_version_col and not coalesce(v_was_version_col, false) then
      delete from public.completions where version_id = NEW.id and kind = 'card';
      insert into public.completions (user_id, user_email, project_id, version_id, kind, item_text)
      values (v_user_id, v_user_email, NEW.project_id, NEW.id, 'card', NEW.title);
    elsif not v_is_version_col and coalesce(v_was_version_col, false) then
      delete from public.completions where version_id = NEW.id and kind = 'card';
    end if;
  end if;

  return NEW;
end;
$$ language plpgsql security definer;

create trigger log_completions_trigger
after insert or update on public.versions
for each row execute function public.log_completions();

alter table public.completions enable row level security;
-- Todo mundo vê as próprias conclusões; admin e coordenador também veem
-- as de outras pessoas, mas só dentro dos projetos que já teriam acesso
-- de qualquer forma (user_can_access_project já trata admin à parte).
create policy "ver conclusoes" on public.completions for select using (
  user_id = auth.uid()
  or (public.current_user_role() in ('admin', 'coordenador') and public.user_can_access_project(project_id))
);

-- ------------------------------------------------------------
-- Cronograma: dependências entre tarefas (predecessoras)
-- ------------------------------------------------------------
create table public.schedule_dependencies (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.schedule_tasks(id) on delete cascade,
  predecessor_id uuid not null references public.schedule_tasks(id) on delete cascade,
  lag_days numeric not null default 0,
  created_at timestamptz not null default now(),
  unique (task_id, predecessor_id)
);

create index on public.schedule_dependencies(task_id);
create index on public.schedule_dependencies(predecessor_id);

-- ------------------------------------------------------------
-- Cronograma: recursos (pessoas/equipes alocáveis nas tarefas)
-- ------------------------------------------------------------
-- Áreas de atuação das pessoas (Dev, QA, Design, Gestão...). NÃO confundir
-- com "areas" lá em cima, que são as BUs de controle de acesso.
create table public.work_areas (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  color text,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);

insert into public.work_areas (name) values ('Sem área') on conflict (name) do nothing;

create table public.resources (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text,
  area_id uuid not null references public.work_areas(id),
  -- Vínculo opcional com o login: quem tem recurso vinculado já entra
  -- automaticamente como participante das reuniões que cria.
  user_id uuid references public.user_profiles(id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index resources_user_id_unique on public.resources(user_id) where user_id is not null and deleted_at is null;
create index resources_area_id_idx on public.resources(area_id);

-- ------------------------------------------------------------
-- Cronograma: alocação de recursos por tarefa (N:N). As horas aqui NÃO
-- são capacidade/dia — são as horas que o recurso recebe no projeto
-- quando a tarefa for concluída. Conflito (mesmo recurso, datas que se
-- cruzam) é calculado, não impede a alocação.
-- ------------------------------------------------------------
create table public.schedule_task_resources (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.schedule_tasks(id) on delete cascade,
  resource_id uuid not null references public.resources(id) on delete cascade,
  -- Horas deste recurso na tarefa; vazio = usa schedule_tasks.estimated_hours.
  hours numeric check (hours is null or hours >= 0),
  created_at timestamptz not null default now(),
  unique (task_id, resource_id)
);

create index on public.schedule_task_resources(task_id);
create index on public.schedule_task_resources(resource_id);

-- Mantém schedule_tasks.resource_names (usado pela Busca Global e pelo
-- Cronograma Geral/por pasta) em sincronia automática com as alocações
-- reais em schedule_task_resources, pra não depender de cada tela que
-- mexe em alocação lembrar de atualizar esse campo também.
create or replace function public.sync_schedule_task_resource_names()
returns trigger as $$
begin
  update public.schedule_tasks
  set resource_names = (
    select nullif(string_agg(r.name, ', ' order by r.name), '')
    from public.schedule_task_resources str
    join public.resources r on r.id = str.resource_id
    where str.task_id = coalesce(new.task_id, old.task_id)
  )
  where id = coalesce(new.task_id, old.task_id);
  return null;
end;
$$ language plpgsql;

create trigger schedule_task_resources_sync_names
after insert or update or delete on public.schedule_task_resources
for each row execute function public.sync_schedule_task_resource_names();

-- ------------------------------------------------------------
-- Cronograma: configuração de dias úteis (linha única, id = 1)
-- ------------------------------------------------------------
create table public.schedule_settings (
  id integer primary key default 1 check (id = 1),
  daily_working_hours numeric not null default 8,
  saturday_is_business_day boolean not null default false,
  sunday_is_business_day boolean not null default false,
  use_national_holidays boolean not null default true,
  updated_at timestamptz not null default now()
);

insert into public.schedule_settings (id) values (1) on conflict (id) do nothing;

-- ------------------------------------------------------------
-- Cronograma: feriados personalizados (além dos feriados nacionais
-- calculados automaticamente no código quando use_national_holidays = true)
-- ------------------------------------------------------------
create table public.holidays (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  label text not null,
  created_at timestamptz not null default now(),
  unique (date)
);

-- ------------------------------------------------------------
-- Versionamento: itens acumulados aguardando atingir o limite
-- ------------------------------------------------------------
create table public.version_pending_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  level text not null check (level in ('grande', 'media', 'minima')),
  version_id uuid references public.versions(id) on delete set null,
  item_title text not null,
  created_at timestamptz not null default now()
);

create index on public.version_pending_items(project_id, level);

-- ------------------------------------------------------------
-- Versionamento: histórico de subidas de versão
-- ------------------------------------------------------------
create table public.version_bumps (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  level text not null check (level in ('grande', 'media', 'minima')),
  version_label text not null,
  created_at timestamptz not null default now()
);

create index on public.version_bumps(project_id);

-- ------------------------------------------------------------
-- Versionamento: itens que compuseram cada subida de versão
-- ------------------------------------------------------------
create table public.version_bump_items (
  id uuid primary key default gen_random_uuid(),
  version_bump_id uuid not null references public.version_bumps(id) on delete cascade,
  version_id uuid references public.versions(id) on delete set null,
  item_title text not null,
  created_at timestamptz not null default now()
);

create index on public.version_bump_items(version_bump_id);

-- ------------------------------------------------------------
-- Horas da equipe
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

-- ------------------------------------------------------------
-- Fase 2d — Carimbo de quem criou/alterou cada registro
--
-- Roda como gatilho (não depende do app lembrar de enviar isso, e não dá
-- pra falsificar — auth.uid() vem do token, não de nada que o cliente
-- envie). created_by nunca muda depois de criado, mesmo que o update
-- tente sobrescrever.
-- ------------------------------------------------------------
create or replace function public.set_user_stamps()
returns trigger as $$
begin
  if TG_OP = 'INSERT' then
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
  elsif TG_OP = 'UPDATE' then
    new.created_by := old.created_by;
    new.updated_by := auth.uid();
  end if;
  return new;
end;
$$ language plpgsql;

create trigger stamp_projects before insert or update on public.projects for each row execute function public.set_user_stamps();
create trigger stamp_activities before insert or update on public.activities for each row execute function public.set_user_stamps();
create trigger stamp_versions before insert or update on public.versions for each row execute function public.set_user_stamps();
create trigger stamp_panel_items before insert or update on public.panel_items for each row execute function public.set_user_stamps();
create trigger stamp_schedule_tasks before insert or update on public.schedule_tasks for each row execute function public.set_user_stamps();

-- ------------------------------------------------------------
-- Fase 2e — Histórico completo de alterações
--
-- Diferente do carimbo (que só guarda o ÚLTIMO responsável), isso guarda
-- CADA criação/alteração/exclusão ao longo do tempo, com o "antes e
-- depois" de cada update. Só é gravado pelo gatilho (security definer) —
-- ninguém escreve direto nessa tabela pelo app.
-- ------------------------------------------------------------
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  table_name text not null,
  record_id uuid,
  project_id uuid references public.projects(id) on delete cascade,
  action text not null check (action in ('insert', 'update', 'delete')),
  user_id uuid references public.user_profiles(id) on delete set null,
  user_email text,
  changed_fields jsonb,
  created_at timestamptz not null default now()
);

create index on public.audit_log(table_name);
create index on public.audit_log(record_id);
create index on public.audit_log(project_id);
create index on public.audit_log(created_at);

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

create trigger audit_projects after insert or update or delete on public.projects for each row execute function public.log_audit_change();
create trigger audit_activities after insert or update or delete on public.activities for each row execute function public.log_audit_change();
create trigger audit_versions after insert or update or delete on public.versions for each row execute function public.log_audit_change();
create trigger audit_panel_items after insert or update or delete on public.panel_items for each row execute function public.log_audit_change();
create trigger audit_schedule_tasks after insert or update or delete on public.schedule_tasks for each row execute function public.log_audit_change();

-- ------------------------------------------------------------
-- Row Level Security
-- ------------------------------------------------------------
alter table public.folders enable row level security;
alter table public.projects enable row level security;
alter table public.kanban_columns enable row level security;
alter table public.versions enable row level security;
alter table public.activities enable row level security;
alter table public.attachments enable row level security;
alter table public.panel_items enable row level security;
alter table public.schedule_tasks enable row level security;
alter table public.schedule_dependencies enable row level security;
alter table public.resources enable row level security;
alter table public.schedule_task_resources enable row level security;
alter table public.schedule_settings enable row level security;
alter table public.holidays enable row level security;
alter table public.version_pending_items enable row level security;
alter table public.version_bumps enable row level security;
alter table public.version_bump_items enable row level security;
alter table public.areas enable row level security;
alter table public.user_profiles enable row level security;
alter table public.user_areas enable row level security;
alter table public.audit_log enable row level security;

create policy "logado - folders" on public.folders for all using (auth.role() = 'authenticated' and public.is_active_user()) with check (auth.role() = 'authenticated' and public.is_active_user());

create policy "area - projects" on public.projects for all
  using (auth.role() = 'authenticated' and public.user_can_access_area(area_id))
  with check (auth.role() = 'authenticated' and public.user_can_access_area(area_id));

create policy "area - kanban_columns" on public.kanban_columns for all
  using (auth.role() = 'authenticated' and public.user_can_access_project(project_id))
  with check (auth.role() = 'authenticated' and public.user_can_access_project(project_id));

create policy "area - versions" on public.versions for all
  using (auth.role() = 'authenticated' and public.user_can_access_project(project_id))
  with check (auth.role() = 'authenticated' and public.user_can_access_project(project_id));

create policy "area - activities" on public.activities for all
  using (auth.role() = 'authenticated' and public.user_can_access_project(project_id))
  with check (auth.role() = 'authenticated' and public.user_can_access_project(project_id));

create policy "area - attachments" on public.attachments for all
  using (auth.role() = 'authenticated' and public.user_can_access_project(project_id))
  with check (auth.role() = 'authenticated' and public.user_can_access_project(project_id));

create policy "area - panel_items" on public.panel_items for all
  using (auth.role() = 'authenticated' and public.user_can_access_project(project_id))
  with check (auth.role() = 'authenticated' and public.user_can_access_project(project_id));

create policy "area - schedule_tasks" on public.schedule_tasks for all
  using (auth.role() = 'authenticated' and public.user_can_access_project(project_id))
  with check (auth.role() = 'authenticated' and public.user_can_access_project(project_id));

create policy "area - schedule_dependencies" on public.schedule_dependencies for all
  using (auth.role() = 'authenticated' and public.user_can_access_project((select project_id from public.schedule_tasks where id = task_id)))
  with check (auth.role() = 'authenticated' and public.user_can_access_project((select project_id from public.schedule_tasks where id = task_id)));


create policy "area - schedule_task_resources" on public.schedule_task_resources for all
  using (auth.role() = 'authenticated' and public.user_can_access_project((select project_id from public.schedule_tasks where id = task_id)))
  with check (auth.role() = 'authenticated' and public.user_can_access_project((select project_id from public.schedule_tasks where id = task_id)));


create policy "area - version_pending_items" on public.version_pending_items for all
  using (auth.role() = 'authenticated' and public.user_can_access_project(project_id))
  with check (auth.role() = 'authenticated' and public.user_can_access_project(project_id));

create policy "area - version_bumps" on public.version_bumps for all
  using (auth.role() = 'authenticated' and public.user_can_access_project(project_id))
  with check (auth.role() = 'authenticated' and public.user_can_access_project(project_id));

create policy "area - version_bump_items" on public.version_bump_items for all
  using (auth.role() = 'authenticated' and public.user_can_access_project((select project_id from public.version_bumps where id = version_bump_id)))
  with check (auth.role() = 'authenticated' and public.user_can_access_project((select project_id from public.version_bumps where id = version_bump_id)));

-- areas: todo logado pode ver (precisa pra dropdown/exibição); só admin
-- cria/edita/apaga.
create policy "ver areas" on public.areas for select using (auth.role() = 'authenticated' and public.is_active_user());
create policy "admin gerencia areas" on public.areas for all
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- user_profiles: cada um vê o próprio perfil (pra saber o próprio papel);
-- só admin gerencia (inclusive não dá pra alguém promover a si mesmo —
-- só a policy de admin permite update, e ela exige já SER admin).
create policy "ver o próprio perfil" on public.user_profiles for select using (id = auth.uid());
create policy "admin gerencia perfis" on public.user_profiles for all
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- user_areas: cada um vê suas próprias áreas; só admin atribui/remove.
create policy "ver minhas areas" on public.user_areas for select using (user_id = auth.uid());
create policy "admin gerencia user_areas" on public.user_areas for all
  using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

-- audit_log: só admin lê; ninguém insere/atualiza/apaga direto pelo
-- app — só o gatilho grava, via security definer.
create policy "admin ve o historico" on public.audit_log for select using (public.current_user_role() = 'admin');

-- ------------------------------------------------------------
-- Storage (bucket privado de anexos), permissões de gestor, RPCs
-- atômicas, versionamento no banco e consultas agregadas: ver o bloco
-- "Melhorias de estrutura" logo abaixo.
-- ------------------------------------------------------------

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
