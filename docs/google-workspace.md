# Integração com Google Workspace (Drive e Meet)

Este guia liga o sistema ao Google. Depois de ligado:

- **Cada projeto pode ter uma pasta do Drive.** A aba **Drive** do projeto lista os arquivos dela (com subpastas), e qualquer pessoa do projeto vê, mesmo sem acesso próprio à pasta.
- **As reuniões do Google Meet chegam sozinhas em "Atas do Meet"** (barra lateral), com duração, participantes e a ata do Gemini (resumo e próximas etapas). Quem revisa escolhe o projeto e clica em **Lançar no Diário**: a reunião entra em Atividades e cada pessoa da empresa recebe as horas, como numa reunião registrada à mão.

Enquanto nada disto estiver configurado, o sistema funciona normalmente e mostra "Integração pronta para ligar" nesses lugares.

O guia tem duas partes: **A — testar com uma conta pessoal** (Gmail) e **B — ligar na conta da empresa** (Google Workspace). O código é o mesmo; muda só onde o app é registrado no Google.

---

## O que é preciso

| Onde | O quê |
| --- | --- |
| Google Cloud | Um projeto com as APIs do Drive, do Meet e do People, e um "Client ID" OAuth |
| Supabase | Rodar o SQL de migração, guardar 4 segredos e publicar 3 funções |
| Netlify | Uma variável de ambiente (`VITE_GOOGLE_CLIENT_ID`) |

Tempo estimado: 30 a 40 minutos na primeira vez.

---

## A. Teste com a sua conta pessoal

### A1. Google Cloud

1. Entre em <https://console.cloud.google.com> com a conta que vai testar e crie um projeto (ex.: **Gestão de Projetos**).
2. Em **APIs e serviços › Biblioteca**, ative:
   - **Google Drive API**
   - **Google Meet REST API**
   - **People API**
3. Em **Google Auth Platform › Branding** (ou "Tela de consentimento OAuth"), preencha nome do app e e-mail de suporte.
4. Em **Audience** (público), escolha **External** e, em **Test users**, adicione o seu Gmail.
   > Em modo de teste, o Google faz a autorização expirar a cada **7 dias**: aparece um aviso em Minha conta e é só clicar em **Conectar de novo**. Na conta da empresa (parte B) isso não acontece.
5. Em **Data access** (acesso a dados), adicione os escopos:
   - `openid`, `email`
   - `https://www.googleapis.com/auth/drive.readonly`
   - `https://www.googleapis.com/auth/meetings.space.readonly`
   - `https://www.googleapis.com/auth/directory.readonly`
6. Em **Clients › Create client › Web application**:
   - **Authorized JavaScript origins**: `https://organizadorprojetos.netlify.app` e, para testar no computador, `http://localhost:5173`.
   - Não precisa de "Redirect URI" (o login é por janela/popup).
7. Copie o **Client ID** e o **Client secret**.

### A2. Supabase — banco

Rode no **SQL Editor** o arquivo de migração (`1 - migracao.sql`, ou só `supabase/migrations/2026-12-17_google_workspace.sql` se as anteriores já rodaram). Pode rodar mais de uma vez.

### A3. Supabase — segredos

Em **Edge Functions › Secrets** (ou pela linha de comando), crie:

| Nome | Valor |
| --- | --- |
| `GOOGLE_CLIENT_ID` | o Client ID do passo A1 |
| `GOOGLE_CLIENT_SECRET` | o Client secret do passo A1 |
| `CRON_SECRET` | uma senha longa qualquer, inventada (usada só pelo agendamento) |
| `APP_ORIGIN` | `https://organizadorprojetos.netlify.app` |

`SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` já existem nas funções do Supabase; não precisa criar.

### A4. Supabase — publicar as funções

As funções ficam em `supabase/functions/`. Com o Node instalado, na pasta do projeto:

```bash
npx supabase login
npx supabase link --project-ref SEU_PROJECT_REF   # o "ref" está na URL do painel do Supabase
npx supabase functions deploy google-connect
npx supabase functions deploy google-drive
npx supabase functions deploy google-sync --no-verify-jwt
```

`google-sync` vai com `--no-verify-jwt` porque também é chamada pelo agendamento; ela mesma confere o login de quem chama ou o `CRON_SECRET`.

### A5. Agendamento (busca automática das reuniões)

Sem isto, as reuniões só chegam quando alguém clica em **Buscar reuniões agora** (Minha conta ou Atas do Meet). Para buscar sozinho a cada 15 minutos, rode no SQL Editor, trocando os dois valores marcados:

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'google-sync-meet',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://SEU_PROJECT_REF.supabase.co/functions/v1/google-sync',   -- <<< troque
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cron-secret', 'O_MESMO_CRON_SECRET'),  -- <<< troque
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
```

Para parar: `select cron.unschedule('google-sync-meet');`

### A6. Netlify

Em **Site configuration › Environment variables**, adicione `VITE_GOOGLE_CLIENT_ID` com o Client ID e faça um novo deploy (**Deploys › Trigger deploy**). É essa variável que acende os botões do Google no sistema.

### A7. Usar

1. **Minha conta › Google Workspace › Conectar Google** e autorize na janela do Google.
2. Num projeto, aba **Drive**: cole o link de uma pasta (`https://drive.google.com/drive/folders/...`) e clique em **Ligar pasta**.
3. Faça uma reunião no Meet (de pelo menos 5 minutos). Para ter ata, ligue **Tomar notas com o Gemini** ("Take notes for me") durante a reunião.
4. Em **Atas do Meet**, clique em **Buscar reuniões agora** (ou espere o agendamento). Escolha o projeto, confira participantes e duração e clique em **Lançar no Diário**.

---

## B. Conta da empresa (Google Workspace)

Repita a parte A com estas diferenças:

1. Crie o projeto no **Google Cloud da organização** da empresa (quem cria precisa de permissão de criar projetos na organização).
2. Em **Audience**, escolha **Internal**. Assim só contas da empresa entram, a autorização não expira a cada 7 dias e o Google não exige a auditoria de app público para os escopos do Drive.
3. No **Admin Console** do Workspace, o administrador pode precisar marcar o app como confiável: **Segurança › Acesso e controle de dados › Controles de API › Gerenciar acesso de apps de terceiros**, procurar pelo Client ID e marcar **Confiável**.
4. Troque `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` no Supabase e `VITE_GOOGLE_CLIENT_ID` no Netlify pelos da empresa, e faça o deploy.
5. Cada pessoa clica em **Desconectar** e **Conectar Google** de novo em Minha conta, agora com a conta da empresa.

Em conta da empresa, o sistema também descobre o **e-mail** de cada participante do Meet (pelo diretório do Workspace) e reconhece as pessoas pelo login vinculado. Em conta pessoal, o reconhecimento é pelo nome.

---

## Como funciona (para a TI)

- **Tokens.** O navegador só abre a janela do Google e repassa um código de uso único para a função `google-connect`, que troca pelo token e guarda em `google_connections`. Essa tabela não tem permissão de leitura para o app: só as funções do servidor (com a chave de serviço) leem. **Desconectar** revoga o acesso no Google e apaga o registro.
- **Escopos.** Somente leitura: Drive (`drive.readonly`), Meet (`meetings.space.readonly`) e diretório (`directory.readonly`, só para achar e-mails de participantes). O sistema nunca altera, move ou apaga nada no Google.
- **Pasta do projeto.** É lida com a conta de quem ligou a pasta; a função confere que a pessoa tem acesso ao projeto e que a subpasta pedida fica dentro da pasta do projeto.
- **Reuniões.** A função `google-sync` usa a API do Meet: lista as reuniões encerradas da conta conectada, os participantes, a ata do Gemini (exportada como texto), a transcrição e a gravação. Reuniões com menos de 5 minutos são ignoradas; se a ata do Gemini ainda estiver sendo gerada, espera até 3 horas. Cada reunião entra uma vez só (mesmo que vários participantes estejam conectados).
- **Quem vê cada ata.** Quem a encontrou, as pessoas da empresa reconhecidas nela e os gestores.
- **Horas.** Só entram quando alguém clica em **Lançar no Diário** (função `confirm_meet_import`, que usa a mesma `save_activity` das reuniões registradas à mão).

## Limites conhecidos

- O Google guarda as atas, transcrições e gravações **no Drive de quem organizou a reunião** (pasta "Google Meet"), não na pasta do projeto. O sistema não move arquivos; para tê-los também na aba Drive do projeto, crie um atalho ou mova a pasta da reunião para a pasta do projeto.
- A ata do Gemini depende de um plano do Google com o Gemini no Meet. Sem ata, a reunião chega com duração e participantes, e o resumo é escrito na revisão.
- Os trechos de transcrição pela API do Meet somem 30 dias depois da reunião (o documento de transcrição no Drive continua). Por isso a busca olha os últimos 14 dias na primeira vez e, depois, desde a última busca.
- Participantes anônimos ou por telefone entram como externos (sem horas).

## Problemas comuns

| Sintoma | O que fazer |
| --- | --- |
| "Integração pronta para ligar" mesmo depois de configurar | Falta `VITE_GOOGLE_CLIENT_ID` no Netlify ou o deploy não foi refeito |
| Janela do Google diz "origin_mismatch" | Adicione o endereço do site em **Authorized JavaScript origins** |
| "As funções do Google ainda não foram publicadas" | Rode o passo A4 |
| "Integração Google não configurada no servidor (falta …)" | Crie o segredo indicado (passo A3) e publique a função de novo |
| "A conexão com o Google expirou" | Minha conta › Conectar de novo (em modo de teste, a cada 7 dias) |
| "O Google não enviou a autorização permanente" | Remova o app em <https://myaccount.google.com/permissions> e conecte de novo |
| Reunião não aparece | Precisa ter terminado e durado 5 minutos ou mais; a conta conectada precisa ter organizado ou participado |
