-- ============================================================
-- Gestão de Projetos — DADOS DE DEMONSTRAÇÃO
--
-- ATENÇÃO: este script APAGA TODOS OS DADOS do sistema antes de inserir a
-- demonstração — projetos, pastas, atividades, cronogramas, pessoas,
-- áreas de atuação, áreas de acesso, histórico, conclusões e horas. Só
-- ficam: os usuários (logins), o calendário e os feriados.
-- (Arquivos já enviados ao Storage não são apagados por SQL.)
--
-- Como usar (Supabase → SQL Editor):
--   1. O banco já precisa ter o schema.sql (ou a migração) aplicado.
--   2. Crie seu usuário em Authentication → Users e entre no app uma vez.
--   3. Troque o e-mail na linha marcada com  <<< SEU E-MAIL  abaixo
--      (se esquecer, ele usa o primeiro admin do sistema).
--      Esse usuário vira admin, ganha acesso às novas áreas de acesso e
--      fica vinculado à gerente de projetos "Mariana Costa" — assim, as
--      reuniões que você criar já entram com você como participante.
--   4. Rode o arquivo inteiro. Pode rodar de novo quando quiser.
--
-- As datas são relativas ao dia em que o script roda (current_date), então
-- o cronograma sempre aparece "em andamento" na apresentação.
-- ============================================================

-- Sem begin/commit de propósito: o SQL Editor do Supabase pode mandar cada
-- comando por uma conexão diferente, e uma transação aberta numa conexão
-- esconde o que foi criado dos comandos seguintes. Cada comando vale
-- sozinho; se algo falhar no meio, é só rodar o arquivo de novo (ele
-- começa limpando tudo).

-- Este script depende do schema novo. Se a migração ainda não foi rodada,
-- para aqui com uma mensagem clara (nada é apagado).
do $$
declare v_missing text;
begin
  select string_agg(t, ', ') into v_missing
  from unnest(array['work_areas', 'time_entries', 'project_members', 'hour_adjustments', 'hour_closures', 'activity_participants']) t
  where to_regclass('public.' || t) is null;
  if v_missing is not null then
    raise exception 'Rode primeiro o arquivo de migração (faltam as tabelas: %). Nenhum dado foi alterado.', v_missing;
  end if;
  if to_regprocedure('public.reschedule_project(uuid)') is null then
    raise exception 'Rode primeiro o arquivo de migração (falta a parte de dias úteis do cronograma). Nenhum dado foi alterado.';
  end if;
end $$;

-- Seu usuário (troque o e-mail). As ações do script ficam registradas em
-- nome dele, e ele precisa ser admin pra aprovar os ajustes de exemplo.
--
-- Os auxiliares do script ficam num esquema próprio (seed_demo_tmp), que é
-- apagado no final. Não usamos tabela/função temporária porque o SQL
-- Editor do Supabase pode não manter a mesma sessão entre os comandos.
drop schema if exists seed_demo_tmp cascade;
create schema seed_demo_tmp;

-- Quem vira a "Mariana Costa" da demonstração: o e-mail abaixo; se ele não
-- for encontrado (ou ficou o de exemplo), o primeiro admin; se não houver
-- admin, o único/primeiro usuário cadastrado.
create table seed_demo_tmp.seed_user as
select id, email from (
  select id, email, 1 as pri from public.user_profiles where lower(email) = lower('seu-email@empresa.com')   -- <<< SEU E-MAIL
  union all
  select id, email, 2 from public.user_profiles where role = 'admin' and disabled_at is null
  union all
  select id, email, 3 from public.user_profiles where disabled_at is null
) u
order by pri, email
limit 1;

-- "Age como" o seu usuário dentro do comando atual: carimba criado_por e
-- deixa aprovar os ajustes de exemplo (precisa ser admin).
create function seed_demo_tmp.act_as_user()
returns uuid language plpgsql as $$
declare v_user uuid := (select id from seed_demo_tmp.seed_user);
begin
  if v_user is not null then
    perform set_config('request.jwt.claim.sub', v_user::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
  end if;
  return v_user;
end $$;

do $$
declare v_user uuid := (select id from seed_demo_tmp.seed_user);
begin
  if v_user is null then
    raise notice 'Nenhum usuário em user_profiles — entre no app uma vez e rode de novo. A demonstração será criada sem vínculo com login.';
    return;
  end if;
  raise notice 'Login usado na demonstração (vira admin e a "Mariana Costa"): %', (select email from seed_demo_tmp.seed_user);
  update public.user_profiles set role = 'admin', disabled_at = null where id = v_user;
end $$;

-- ------------------------------------------------------------
-- Funções auxiliares (no esquema seed_demo_tmp — apagado no final)
-- ------------------------------------------------------------

-- Soma N dias úteis (seg–sex), igual ao addBusinessDays do front.
-- Próximo dia útil (calendário do sistema: fins de semana e feriados)
-- a partir de hoje + N dias corridos.
create or replace function seed_demo_tmp.bd(p_offset int)
returns date language sql stable as $$ select public.next_business_day(current_date + p_offset) $$;

create or replace function seed_demo_tmp.res(p_name text)
returns uuid language sql as $$ select id from public.resources where name = p_name and deleted_at is null limit 1 $$;

create or replace function seed_demo_tmp.col(p_project uuid, p_name text)
returns uuid language sql as $$ select id from public.kanban_columns where project_id = p_project and name = p_name limit 1 $$;

-- Checklist a partir de uma lista de textos; os primeiros p_done itens
-- vêm marcados.
create or replace function seed_demo_tmp.checklist(p_items text[], p_done int)
returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', 'demo' || md5(random()::text || i::text),
    'text', p_items[i],
    'done', i <= p_done
  ) order by i), '[]'::jsonb)
  from generate_subscripts(p_items, 1) i
$$;

-- Cria uma tarefa de cronograma já com recursos.
--   p_start_offset: dias a partir de hoje (negativo = passado)
--   p_days:         duração em dias úteis
--   p_hours:        horas da tarefa (cada recurso recebe isso ao concluir)
--   p_resources:    nomes dos recursos
--   p_done:         true = concluída (lança as horas)
create or replace function seed_demo_tmp.task(
  p_project uuid, p_pos int, p_level int, p_name text,
  p_start_offset int, p_days int, p_hours numeric,
  p_resources text[], p_done boolean,
  p_checklist jsonb default '[]'::jsonb,
  p_priority text default 'normal',
  p_requester text default 'Mariana Costa',
  p_description text default null
) returns uuid language plpgsql as $$
declare
  v_id uuid;
  v_start date := seed_demo_tmp.bd(p_start_offset);
  v_end date := public.task_end_date(v_start, p_days, 'dias', null);  -- último dia trabalhado
  r text;
begin
  insert into public.schedule_tasks (
    project_id, name, level, position, duration_value, duration_unit,
    start_date, end_date, estimated_hours, checklist, priority, requester_name, description,
    actual_start_date
  ) values (
    p_project, p_name, p_level, p_pos, p_days, 'dias',
    v_start, v_end, p_hours, p_checklist, p_priority, p_requester, p_description,
    case when v_start <= current_date then v_start end
  ) returning id into v_id;

  foreach r in array p_resources loop
    insert into public.schedule_task_resources (task_id, resource_id) values (v_id, seed_demo_tmp.res(r));
  end loop;

  if p_done then
    update public.schedule_tasks
    set completed_at = (least(v_end, current_date)::timestamp + time '17:30') at time zone 'America/Sao_Paulo',
        actual_end_date = least(v_end, current_date)
    where id = v_id;
  end if;

  return v_id;
end $$;

-- Reunião com participantes internos (recursos) e externos (só nome).
create or replace function seed_demo_tmp.meeting(
  p_project uuid, p_offset int, p_hours numeric, p_internal text[], p_external text[], p_description text
) returns uuid language plpgsql as $$
declare v_id uuid; r text;
begin
  insert into public.activities (project_id, type, person_name, activity_date, description, duration_hours)
  values (
    p_project, 'reuniao',
    array_to_string(p_internal || coalesce(p_external, array[]::text[]), ', '),
    seed_demo_tmp.bd(p_offset), p_description, p_hours
  ) returning id into v_id;

  foreach r in array p_internal loop
    insert into public.activity_participants (activity_id, resource_id) values (v_id, seed_demo_tmp.res(r));
  end loop;
  return v_id;
end $$;

create or replace function seed_demo_tmp.dep(p_task uuid, p_pred uuid, p_lag numeric default 0)
returns void language sql as $$
  insert into public.schedule_dependencies (task_id, predecessor_id, lag_days) values (p_task, p_pred, p_lag)
$$;

-- O projeto já nasce com Planejado / Em andamento / Concluído (gatilho);
-- aqui só entra a coluna "Não atribuídos" na frente. "Concluído" vira
-- coluna de versão só no final (seed_demo_tmp.finish_columns), pra os cards da
-- demonstração não dispararem subidas de versão na criação.
create or replace function seed_demo_tmp.columns(p_project uuid)
returns void language sql as $$
  insert into public.kanban_columns (project_id, name, position, is_indicator)
  values (p_project, 'Não atribuídos', -1, true);
$$;

create or replace function seed_demo_tmp.finish_columns()
returns void language sql as $$
  update public.kanban_columns set is_version_column = true
  where name = 'Concluído' and project_id in (select id from public.projects);
$$;

create or replace function seed_demo_tmp.members(p_project uuid, p_names text[])
returns void language sql as $$
  insert into public.project_members (project_id, resource_id)
  select p_project, seed_demo_tmp.res(n) from unnest(p_names) n;
$$;

-- Organiza os cards vinculados ao cronograma: concluídas -> Concluído,
-- iniciadas -> Em andamento, futuras -> Planejado.
create or replace function seed_demo_tmp.arrange_cards(p_project uuid)
returns void language sql as $$
  update public.versions v
  set column_id = case
        when t.completed_at is not null then seed_demo_tmp.col(p_project, 'Concluído')
        when t.start_date <= current_date then seed_demo_tmp.col(p_project, 'Em andamento')
        else seed_demo_tmp.col(p_project, 'Planejado')
      end,
      complexity = case when t.estimated_hours >= 24 then 'grande' when t.estimated_hours >= 8 then 'media' else 'minima' end,
      counted_in_version = t.completed_at is not null,
      change_date = t.start_date
  from public.schedule_tasks t
  where v.schedule_task_id = t.id and t.project_id = p_project;
$$;

-- ------------------------------------------------------------
-- Limpeza TOTAL (ver aviso no topo)
-- ------------------------------------------------------------
-- caixa de atas do Meet (se a integração com o Google já foi instalada);
-- a conexão Google de cada pessoa (google_connections) é mantida.
do $$ begin
  if to_regclass('public.meet_imports') is not null then delete from public.meet_imports; end if;
end $$;
delete from public.projects;            -- cascata: quadro, cards, atividades, cronograma, horas, ajustes...
delete from public.audit_log;
delete from public.completions;
delete from public.folders;
delete from public.hour_closures;
delete from public.resources;
delete from public.work_areas;
delete from public.areas;               -- áreas de ACESSO antigas (cascata: user_areas)

-- Novas áreas de ACESSO, batendo com as pastas da demonstração.
insert into public.areas (name) values ('Clientes'), ('Interno');
insert into public.user_areas (user_id, area_id)
select u.id, a.id from seed_demo_tmp.seed_user u cross join public.areas a;

-- ------------------------------------------------------------
-- Áreas de atuação e pessoas
-- ------------------------------------------------------------
-- hourly_rate = custo/hora da área (R$), usado no custo dos projetos.
insert into public.work_areas (name, color, hourly_rate) values
  ('Gestão de Projetos', '#6366f1', 150),
  ('Dev',                '#10b981', 120),
  ('QA',                 '#f59e0b',  95),
  ('UX/UI Design',       '#ec4899', 110),
  ('Infraestrutura',     '#0ea5e9', 130),
  ('Dados & BI',         '#8b5cf6', 125),
  ('Sem área',           '#9ca3af', null);

insert into public.resources (name, role, area_id)
select v.name, v.role, (select id from public.work_areas where name = v.area)
from (values
  ('Mariana Costa',    'Gerente de Projetos',      'Gestão de Projetos'),
  ('João Silva',       'Desenvolvedor Full Stack', 'Dev'),
  ('Pedro Almeida',    'Desenvolvedor Back-end',   'Dev'),
  ('Larissa Mendes',   'Desenvolvedora Front-end', 'Dev'),
  ('Lucas Oliveira',   'Desenvolvedor Mobile',     'Dev'),
  ('Rafael Souza',     'Analista de Testes',       'QA'),
  ('Fernanda Dias',    'Analista de Testes',       'QA'),
  ('Camila Rocha',     'Designer UX/UI',           'UX/UI Design'),
  ('Bruno Ferreira',   'Engenheiro DevOps',        'Infraestrutura'),
  ('Ana Beatriz Lima', 'Analista de Dados',        'Dados & BI')
) as v(name, role, area);

-- Seu usuário fica vinculado à Mariana (gerente de projetos).
update public.resources set user_id = (select id from seed_demo_tmp.seed_user)
where name = 'Mariana Costa' and exists (select 1 from seed_demo_tmp.seed_user);

-- ------------------------------------------------------------
-- Pastas e projetos (cada pasta tem a sua área de acesso)
-- ------------------------------------------------------------
insert into public.folders (name) values ('Clientes'), ('Interno');

insert into public.projects (name, description, objectives, scope, folder_id, area_id, version_major, version_minor, version_patch, budget_hours)
select v.name, v.description, v.objectives, v.scope,
       (select id from public.folders where name = v.folder and deleted_at is null order by created_at desc limit 1),
       (select id from public.areas where name = coalesce(v.folder, 'Interno')),
       v.vmaj, v.vmin, v.vpat, v.budget
from (values
  ('Portal do Cliente ACME',
   'Portal web de autoatendimento para os clientes da ACME: segunda via, chamados e acompanhamento de pedidos.',
   'Reduzir em 40% as ligações para o SAC até o fim do trimestre.',
   'Login com SSO, área de pedidos, abertura de chamados, painel administrativo.',
   'Clientes', 1, 4, 2, 520),
  ('App Mobile Delivery',
   'Aplicativo Android/iOS para entregadores parceiros, com rota otimizada e comprovante de entrega.',
   'Lançar MVP nas lojas com 200 entregadores piloto.',
   'App do entregador, roteirização, foto/assinatura de entrega, integração com o ERP.',
   'Clientes', 0, 9, 0, 420),
  ('Migração para Nuvem',
   'Migração dos servidores on-premise para AWS, com infraestrutura como código.',
   'Desligar o datacenter próprio sem indisponibilidade para os sistemas críticos.',
   'Inventário, landing zone, migração de bancos, CI/CD, observabilidade.',
   'Interno', 2, 1, 0, 300),
  ('Dashboard BI Comercial',
   'Painéis de vendas e metas para a diretoria comercial.',
   'Dados de vendas atualizados diariamente, sem planilhas manuais.',
   'ETL do ERP, modelo dimensional, 5 painéis, treinamento.',
   'Interno', 1, 0, 3, 110),
  ('TESTE',
   'Projeto de exemplo para demonstrar o lançamento de horas por tarefa e por reunião.',
   'Mostrar como as horas da equipe são computadas automaticamente.',
   'Tarefas de cronograma com recursos de várias áreas e reuniões com duração.',
   null, 1, 0, 0, 40)
) as v(name, description, objectives, scope, folder, vmaj, vmin, vpat, budget);

-- ------------------------------------------------------------
-- Cronogramas, reuniões e solicitações
-- ------------------------------------------------------------
do $$
declare
  p uuid;
  t1 uuid; t2 uuid; t3 uuid; t4 uuid; t5 uuid; t6 uuid; t7 uuid; t8 uuid; t9 uuid;
begin
  perform seed_demo_tmp.act_as_user();
  -- ========== Portal do Cliente ACME ==========
  select id into p from public.projects where name = 'Portal do Cliente ACME';
  perform seed_demo_tmp.columns(p);
  perform seed_demo_tmp.members(p, array['Mariana Costa','João Silva','Pedro Almeida','Larissa Mendes','Rafael Souza','Fernanda Dias','Camila Rocha','Bruno Ferreira']);

  t1 := seed_demo_tmp.task(p, 0, 0, 'Levantamento de requisitos', -42, 5, 24, array['Mariana Costa'], true,
          seed_demo_tmp.checklist(array['Entrevistas com SAC', 'Mapear jornadas', 'Validar escopo com a ACME'], 3));
  t2 := seed_demo_tmp.task(p, 1, 0, 'Protótipo navegável', -35, 6, 32, array['Camila Rocha'], true,
          seed_demo_tmp.checklist(array['Wireframes', 'Protótipo de alta', 'Teste com 5 usuários'], 3));
  t3 := seed_demo_tmp.task(p, 2, 0, 'Desenvolvimento', -27, 25, 0, array['João Silva'], false, '[]', 'normal', 'Mariana Costa',
          'Tarefa-resumo das entregas de desenvolvimento.');
  t4 := seed_demo_tmp.task(p, 3, 1, 'API de pedidos e chamados', -27, 10, 60, array['Pedro Almeida'], true,
          seed_demo_tmp.checklist(array['Endpoints de pedidos', 'Endpoints de chamados', 'Documentação OpenAPI'], 3));
  t5 := seed_demo_tmp.task(p, 4, 1, 'Login com SSO', -24, 5, 24, array['João Silva', 'Bruno Ferreira'], true);
  update public.schedule_task_resources set hours = 6
    where task_id = t5 and resource_id = seed_demo_tmp.res('Bruno Ferreira');  -- Bruno só configurou o IdP
  t6 := seed_demo_tmp.task(p, 5, 1, 'Telas da área do cliente', -13, 12, 72, array['Larissa Mendes', 'João Silva'], false,
          seed_demo_tmp.checklist(array['Home', 'Meus pedidos', 'Abrir chamado', 'Perfil', 'Responsividade'], 3));
  t7 := seed_demo_tmp.task(p, 6, 0, 'Testes integrados', 0, 6, 40, array['Rafael Souza', 'Fernanda Dias'], false,
          seed_demo_tmp.checklist(array['Plano de testes', 'Execução', 'Reteste dos bugs'], 0), 'normal');
  t8 := seed_demo_tmp.task(p, 7, 0, 'Homologação com a ACME', 9, 4, 12, array['Mariana Costa', 'Rafael Souza'], false);
  t9 := seed_demo_tmp.task(p, 8, 0, 'Go-live', 15, 1, 6, array['Bruno Ferreira', 'Mariana Costa'], false, '[]', 'urgente');
  perform seed_demo_tmp.dep(t2, t1); perform seed_demo_tmp.dep(t4, t2); perform seed_demo_tmp.dep(t6, t2);
  perform seed_demo_tmp.dep(t7, t6); perform seed_demo_tmp.dep(t8, t7); perform seed_demo_tmp.dep(t9, t8, 1);
  perform seed_demo_tmp.arrange_cards(p);

  perform seed_demo_tmp.meeting(p, -45, 2,   array['Mariana Costa', 'João Silva'], array['Roberto (ACME)', 'Cláudia (ACME)'],
          'Kick-off do projeto: apresentação da equipe, objetivos e cronograma macro.');
  perform seed_demo_tmp.meeting(p, -30, 1.5, array['Mariana Costa', 'Camila Rocha', 'Larissa Mendes'], array['Cláudia (ACME)'],
          'Validação do protótipo navegável. Cliente pediu destaque maior para o status do pedido.');
  perform seed_demo_tmp.meeting(p, -14, 1,   array['Mariana Costa', 'João Silva', 'Pedro Almeida', 'Larissa Mendes'], null,
          'Status semanal: API concluída, SSO em produção de homologação, front iniciando.');
  perform seed_demo_tmp.meeting(p, -7, 1,    array['Mariana Costa', 'João Silva', 'Larissa Mendes', 'Rafael Souza'], null,
          'Status semanal: alinhamento do plano de testes integrados.');
  perform seed_demo_tmp.meeting(p, -2, 0.5,  array['Mariana Costa', 'Rafael Souza', 'Fernanda Dias'], null,
          'Preparação da janela de testes e massa de dados.');

  insert into public.activities (project_id, type, person_name, activity_date, description, status, title, complexity, priority) values
    (p, 'melhoria', 'Cláudia (ACME)', seed_demo_tmp.bd(-6), 'Permitir exportar a lista de pedidos em PDF.', 'pendente', 'Exportar pedidos em PDF', 'media', 'normal'),
    (p, 'correcao', 'Roberto (ACME)', seed_demo_tmp.bd(-3), 'Data do pedido aparece em formato americano no protótipo.', 'em_andamento', 'Formato de data nos pedidos', 'minima', 'urgente');
  insert into public.versions (project_id, column_id, title, requester_name, description, priority, complexity, position, change_date) values
    (p, seed_demo_tmp.col(p, 'Não atribuídos'), 'Exportar pedidos em PDF', 'Cláudia (ACME)', 'Permitir exportar a lista de pedidos em PDF.', 'normal', 'media', 100, seed_demo_tmp.bd(-6)),
    (p, seed_demo_tmp.col(p, 'Não atribuídos'), 'Formato de data nos pedidos', 'Roberto (ACME)', 'Data do pedido aparece em formato americano.', 'urgente', 'minima', 101, seed_demo_tmp.bd(-3));

  -- ========== App Mobile Delivery ==========
  select id into p from public.projects where name = 'App Mobile Delivery';
  perform seed_demo_tmp.columns(p);
  perform seed_demo_tmp.members(p, array['Mariana Costa','Lucas Oliveira','Pedro Almeida','João Silva','Camila Rocha','Fernanda Dias']);

  t1 := seed_demo_tmp.task(p, 0, 0, 'Discovery com entregadores', -30, 4, 20, array['Mariana Costa', 'Camila Rocha'], true);
  t2 := seed_demo_tmp.task(p, 1, 0, 'UX do app do entregador', -24, 8, 40, array['Camila Rocha'], true,
          seed_demo_tmp.checklist(array['Fluxo de coleta', 'Fluxo de entrega', 'Comprovante'], 3));
  t3 := seed_demo_tmp.task(p, 2, 0, 'App: login, rotas e mapa', -14, 15, 90, array['Lucas Oliveira'], false,
          seed_demo_tmp.checklist(array['Login', 'Lista de entregas', 'Mapa com rota', 'Modo offline'], 2));
  t4 := seed_demo_tmp.task(p, 3, 0, 'Serviço de roteirização', -14, 10, 56, array['Pedro Almeida'], false,
          seed_demo_tmp.checklist(array['Algoritmo de rota', 'Integração com mapas', 'Cache'], 2));
  t5 := seed_demo_tmp.task(p, 4, 0, 'Comprovante com foto e assinatura', 3, 6, 32, array['Lucas Oliveira', 'João Silva'], false);
  t6 := seed_demo_tmp.task(p, 5, 0, 'Integração com o ERP', 3, 8, 40, array['Pedro Almeida'], false);
  t7 := seed_demo_tmp.task(p, 6, 0, 'Testes em campo (piloto)', 20, 8, 48, array['Fernanda Dias', 'Lucas Oliveira'], false);
  t8 := seed_demo_tmp.task(p, 7, 0, 'Publicação nas lojas', 32, 3, 8, array['Lucas Oliveira', 'Mariana Costa'], false);
  perform seed_demo_tmp.dep(t2, t1); perform seed_demo_tmp.dep(t3, t2); perform seed_demo_tmp.dep(t5, t3);
  perform seed_demo_tmp.dep(t6, t4); perform seed_demo_tmp.dep(t7, t5); perform seed_demo_tmp.dep(t7, t6); perform seed_demo_tmp.dep(t8, t7);
  perform seed_demo_tmp.arrange_cards(p);

  perform seed_demo_tmp.meeting(p, -31, 1.5, array['Mariana Costa', 'Camila Rocha'], array['Sérgio (Operações)'],
          'Kick-off com a operação logística.');
  perform seed_demo_tmp.meeting(p, -20, 2,   array['Camila Rocha', 'Lucas Oliveira', 'Mariana Costa'], array['3 entregadores convidados'],
          'Teste de usabilidade do protótipo com entregadores.');
  perform seed_demo_tmp.meeting(p, -5, 1,    array['Mariana Costa', 'Lucas Oliveira', 'Pedro Almeida'], null,
          'Revisão técnica da roteirização e do modo offline.');

  -- ========== Migração para Nuvem ==========
  select id into p from public.projects where name = 'Migração para Nuvem';
  perform seed_demo_tmp.columns(p);
  perform seed_demo_tmp.members(p, array['Mariana Costa','Bruno Ferreira','Pedro Almeida','Ana Beatriz Lima']);

  t1 := seed_demo_tmp.task(p, 0, 0, 'Inventário de servidores e sistemas', -50, 6, 30, array['Bruno Ferreira'], true);
  t2 := seed_demo_tmp.task(p, 1, 0, 'Landing zone AWS (Terraform)', -42, 10, 64, array['Bruno Ferreira'], true,
          seed_demo_tmp.checklist(array['Contas e organizações', 'Rede e VPN', 'IAM', 'Guardrails'], 4));
  t3 := seed_demo_tmp.task(p, 2, 0, 'Pipeline CI/CD', -28, 6, 36, array['Bruno Ferreira', 'Pedro Almeida'], true);
  t4 := seed_demo_tmp.task(p, 3, 0, 'Migração dos bancos de dados', -18, 12, 70, array['Bruno Ferreira', 'Ana Beatriz Lima'], false,
          seed_demo_tmp.checklist(array['Banco ERP', 'Banco CRM', 'Banco BI', 'Testes de failover'], 2), 'urgente');
  t5 := seed_demo_tmp.task(p, 4, 0, 'Observabilidade e alertas', 2, 6, 30, array['Bruno Ferreira'], false);
  t6 := seed_demo_tmp.task(p, 5, 0, 'Desligamento do datacenter', 25, 3, 16, array['Bruno Ferreira', 'Mariana Costa'], false);
  perform seed_demo_tmp.dep(t2, t1); perform seed_demo_tmp.dep(t3, t2); perform seed_demo_tmp.dep(t4, t2);
  perform seed_demo_tmp.dep(t5, t4); perform seed_demo_tmp.dep(t6, t5, 5);
  perform seed_demo_tmp.arrange_cards(p);

  perform seed_demo_tmp.meeting(p, -52, 1,   array['Mariana Costa', 'Bruno Ferreira'], array['Diretoria de TI'],
          'Aprovação do plano de migração e orçamento.');
  perform seed_demo_tmp.meeting(p, -10, 1.5, array['Bruno Ferreira', 'Ana Beatriz Lima', 'Pedro Almeida', 'Mariana Costa'], null,
          'Plano de corte dos bancos de dados e janela de manutenção.');

  -- ========== Dashboard BI Comercial ==========
  select id into p from public.projects where name = 'Dashboard BI Comercial';
  perform seed_demo_tmp.columns(p);
  perform seed_demo_tmp.members(p, array['Mariana Costa','Ana Beatriz Lima','Camila Rocha']);

  t1 := seed_demo_tmp.task(p, 0, 0, 'Mapeamento dos indicadores', -20, 3, 12, array['Ana Beatriz Lima', 'Mariana Costa'], true);
  t2 := seed_demo_tmp.task(p, 1, 0, 'ETL das vendas do ERP', -15, 8, 48, array['Ana Beatriz Lima'], true,
          seed_demo_tmp.checklist(array['Extração', 'Limpeza', 'Carga incremental'], 3));
  t3 := seed_demo_tmp.task(p, 2, 0, 'Painéis de vendas e metas', -4, 8, 40, array['Ana Beatriz Lima', 'Camila Rocha'], false,
          seed_demo_tmp.checklist(array['Vendas por região', 'Metas x realizado', 'Ranking de vendedores', 'Funil', 'Carteira'], 1));
  update public.schedule_task_resources set hours = 8
    where task_id = t3 and resource_id = seed_demo_tmp.res('Camila Rocha');   -- Camila só no layout
  t4 := seed_demo_tmp.task(p, 3, 0, 'Treinamento da diretoria', 12, 1, 4, array['Ana Beatriz Lima', 'Mariana Costa'], false);
  perform seed_demo_tmp.dep(t2, t1); perform seed_demo_tmp.dep(t3, t2); perform seed_demo_tmp.dep(t4, t3);
  perform seed_demo_tmp.arrange_cards(p);

  perform seed_demo_tmp.meeting(p, -21, 1, array['Mariana Costa', 'Ana Beatriz Lima'], array['Diretor Comercial'],
          'Definição dos indicadores prioritários.');

  -- ========== TESTE (o exemplo do pedido) ==========
  -- João (Dev) conclui uma tarefa de 8h -> João recebe 8h no TESTE.
  -- Reunião de 2h com a gerente e mais duas pessoas -> cada uma recebe 2h.
  select id into p from public.projects where name = 'TESTE';
  perform seed_demo_tmp.columns(p);
  perform seed_demo_tmp.members(p, array['Mariana Costa','João Silva','Larissa Mendes','Rafael Souza','Camila Rocha']);

  t1 := seed_demo_tmp.task(p, 0, 0, 'Implementar cadastro de clientes', -6, 2, 8, array['João Silva'], true,
          seed_demo_tmp.checklist(array['Tela de cadastro', 'Validações', 'Testes unitários'], 3));
  t2 := seed_demo_tmp.task(p, 1, 0, 'Testar cadastro de clientes', -3, 1, 4, array['Rafael Souza'], true);
  t3 := seed_demo_tmp.task(p, 2, 0, 'Layout da listagem de clientes', 1, 2, 6, array['Camila Rocha'], false);
  t4 := seed_demo_tmp.task(p, 3, 0, 'Listagem com filtros', 3, 3, 12, array['João Silva', 'Larissa Mendes'], false,
          seed_demo_tmp.checklist(array['Filtro por nome', 'Filtro por cidade', 'Paginação'], 0));
  perform seed_demo_tmp.dep(t2, t1); perform seed_demo_tmp.dep(t4, t3);
  perform seed_demo_tmp.arrange_cards(p);

  perform seed_demo_tmp.meeting(p, -1, 2, array['Mariana Costa', 'João Silva', 'Rafael Souza'], array['Cliente TESTE'],
          'Reunião sobre o projeto TESTE: demonstração do cadastro e próximos passos.');

  perform seed_demo_tmp.finish_columns();
end $$;

-- ------------------------------------------------------------
-- Ajustes manuais de horas (aprovado / pendente / reprovado)
-- ------------------------------------------------------------
-- Pedidos pendentes (qualquer pessoa pode pedir)
insert into public.hour_adjustments (project_id, resource_id, hours, entry_date, reason)
select (select id from public.projects where name = 'Portal do Cliente ACME'), seed_demo_tmp.res('Larissa Mendes'), 3, seed_demo_tmp.bd(-4),
       'Ajuste de layout pedido pelo cliente fora de uma tarefa do cronograma.'
union all
select (select id from public.projects where name = 'App Mobile Delivery'), seed_demo_tmp.res('Lucas Oliveira'), 4, seed_demo_tmp.bd(-2),
       'Suporte ao piloto no sábado (deploy emergencial).';

-- Aprovado e reprovado (precisa de um admin: só entra com o seu e-mail configurado)
do $$
begin
  if seed_demo_tmp.act_as_user() is null then return; end if;

  insert into public.hour_adjustments (project_id, resource_id, hours, entry_date, reason, status, review_note)
  values
    ((select id from public.projects where name = 'Migração para Nuvem'), seed_demo_tmp.res('Bruno Ferreira'), 6, seed_demo_tmp.bd(-8),
     'Plantão na janela de migração do banco CRM (madrugada).', 'aprovado', 'Plantão combinado com a diretoria.'),
    ((select id from public.projects where name = 'Portal do Cliente ACME'), seed_demo_tmp.res('Pedro Almeida'), -2, seed_demo_tmp.bd(-5),
     'Correção: 2h da API de pedidos foram usadas na Migração para Nuvem.', 'aprovado', null),
    ((select id from public.projects where name = 'Dashboard BI Comercial'), seed_demo_tmp.res('Ana Beatriz Lima'), 10, seed_demo_tmp.bd(-9),
     'Horas extras de modelagem.', 'reprovado', 'Já estão contadas na tarefa de ETL.');
end $$;

-- ------------------------------------------------------------
-- Cronograma dentro das regras (antes do fechamento do mês, que congela
-- os lançamentos):
--   1. tarefas concluídas que dependem de outra começam no dia útil
--      seguinte ao Término dela (a conclusão e as horas acompanham);
--   2. tarefas abertas: public.reschedule_project.
-- ------------------------------------------------------------
do $$
declare r record; n int; v_end date; pass int := 0;
begin
  loop
    n := 0; pass := pass + 1;
    for r in
      select s.id, s.duration_value, s.duration_unit, s.daily_hours_override,
             public.next_business_day(max(p.end_date + 1 + ceil(d.lag_days)::int)) as req
      from public.schedule_dependencies d
      join public.schedule_tasks s on s.id = d.task_id and s.completed_at is not null
      join public.schedule_tasks p on p.id = d.predecessor_id
      group by s.id, s.duration_value, s.duration_unit, s.daily_hours_override, s.start_date
      having s.start_date < max(p.end_date + 1 + ceil(d.lag_days)::int)
    loop
      v_end := public.task_end_date(r.req, r.duration_value, r.duration_unit, r.daily_hours_override);
      update public.schedule_tasks
      set start_date = r.req, end_date = v_end, actual_start_date = r.req,
          actual_end_date = least(v_end, current_date),
          completed_at = (least(v_end, current_date)::timestamp + time '17:30') at time zone 'America/Sao_Paulo'
      where id = r.id;
      n := n + 1;
    end loop;
    exit when n = 0 or pass >= 20;
  end loop;
end $$;

select public.reschedule_project(id) from public.projects;
update public.schedule_tasks
set actual_start_date = case when start_date <= current_date then start_date end
where completed_at is null and deleted_at is null;

-- ------------------------------------------------------------
-- Fechamento mensal: o mês retrasado fica fechado (lançamentos congelados)
-- ------------------------------------------------------------
insert into public.hour_closures (month, closed_by)
select (date_trunc('month', current_date) - interval '2 months')::date, (select id from seed_demo_tmp.seed_user);

drop schema seed_demo_tmp cascade;


-- ------------------------------------------------------------
-- Conferência rápida: horas por pessoa, área e projeto
-- ------------------------------------------------------------
select r.name as pessoa, wa.name as area, p.name as projeto,
       sum(te.hours) filter (where te.source = 'tarefa')  as horas_tarefas,
       sum(te.hours) filter (where te.source = 'reuniao') as horas_reunioes,
       sum(te.hours) as total
from public.time_entries te
join public.resources r on r.id = te.resource_id
join public.projects p on p.id = te.project_id
left join public.work_areas wa on wa.id = te.area_id
group by r.name, wa.name, p.name
order by p.name, total desc;
