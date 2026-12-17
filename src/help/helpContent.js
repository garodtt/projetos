// Conteúdo da central de ajuda (também é a base do manual do usuário).
// Blocos: { p } parágrafo · { steps: [] } passo a passo · { list: [] }
// lista · { note, tone } destaque · { h } subtítulo.
// roles: só aparece pra esses papéis (omitido = todos).

export const HELP_TOPICS = [
  {
    id: 'inicio',
    title: 'Primeiros passos',
    icon: 'compass',
    summary: 'O que é o sistema e por onde começar.',
    body: [
      { p: 'O Gestão de Projetos junta num lugar só o que normalmente fica espalhado: reuniões e pedidos do cliente, o quadro de tarefas, o cronograma (Gantt) e as horas que a equipe dedica a cada projeto.' },
      { p: 'As horas não são digitadas: entram sozinhas quando uma tarefa do cronograma é concluída (cada pessoa alocada recebe as horas da tarefa) e quando uma reunião é registrada (cada participante da empresa recebe a duração).' },
      { h: 'Um bom roteiro para começar' },
      { steps: [
        'Confira se você aparece em Recursos (pessoas) com a sua área. Se não, peça para um gestor cadastrar e vincular ao seu login.',
        'Abra um projeto em "Ver projetos e pastas" ou crie um novo.',
        'Registre a reunião de abertura em Atividades, com a duração e os participantes.',
        'Monte o cronograma: tarefas, datas, horas e quem trabalha em cada uma.',
        'Conforme as tarefas forem concluídas, acompanhe as horas no Início e em Horas da equipe.',
      ] },
      { note: 'O tour guiado mostra tudo isso na tela. Para refazer, use "Ajuda e tour", no rodapé da barra lateral.', tone: 'info' },
    ],
  },
  {
    id: 'painel',
    title: 'Início (painel)',
    icon: 'dashboard',
    summary: 'Horas do mês, sinais de atenção e projetos.',
    body: [
      { p: 'O Início é a tela de abertura. Ele resume a equipe no mês atual e aponta o que precisa de atenção.' },
      { list: [
        'Horas da equipe no mês, com a divisão por área e a comparação com o mês anterior.',
        'Sinais: tarefas atrasadas, entregas dos próximos 14 dias, projetos perto do orçamento (acima de 90%), conflitos de agenda e, para gestores, ajustes de horas esperando aprovação.',
        'Minhas tarefas: as tarefas abertas em que você é recurso, com o prazo e as suas horas. O botão Concluir lança as horas na hora; o aviso que aparece tem Desfazer.',
        'Ritmo das últimas 10 semanas, separando tarefas, reuniões e ajustes.',
        'Cada projeto com o realizado contra o orçamento (a parte clara da barra é o previsto pelas tarefas).',
        'Atrasadas e próximas entregas, e as últimas reuniões — clique para abrir o projeto no lugar certo.',
      ] },
      { h: 'Avisos (o sino)' },
      { p: 'O sino, no topo da barra lateral (ou da tela, no celular), junta o que mudou para você: horas de reunião recebidas, ajustes aprovados ou reprovados e tarefas atrasadas ou vencendo hoje e amanhã. Gestores também veem ajustes para aprovar e o mês anterior ainda aberto. Clique num aviso para ir direto ao lugar; "Marcar como lidos" zera o contador.' },
      { h: 'Primeiros passos' },
      { p: 'Num sistema novo, o Início mostra uma lista do que falta configurar: áreas, pessoas, vínculo do seu login, primeiro projeto e cronograma. Ela some quando tudo está pronto, ou em "Não mostrar mais".' },
    ],
  },
  {
    id: 'projetos',
    title: 'Projetos e pastas',
    icon: 'folder',
    summary: 'Criar, organizar, arquivar e excluir.',
    body: [
      { steps: [
        'Clique em Novo projeto na barra lateral.',
        'Dê um nome, escolha a pasta (opcional) e a área de acesso — ela define quem enxerga o projeto.',
        'Opcional: informe o orçamento de horas, usado no previsto × realizado.',
        'Salve. O projeto já nasce com as colunas Planejado, Em andamento e Concluído no quadro.',
      ] },
      { h: 'Resumo do projeto' },
      { p: 'O botão "Resumo do projeto" mostra descrição, objetivos, escopo, orçamento, previsto × realizado e a equipe do projeto. Também é onde se arquiva ou exclui o projeto.' },
      { list: [
        'Arquivar tira o projeto da lista principal sem apagar nada (fica em "Arquivados").',
        'Excluir apaga o projeto e tudo dentro dele, e pede para digitar o nome como confirmação.',
      ] },
      { h: 'Duplicar (usar como modelo)' },
      { p: 'O botão Duplicar cria um projeto novo a partir do atual. Você escolhe o nome e a data em que o cronograma começa: as tarefas vêm com as mesmas horas, recursos e dependências, com as datas deslocadas, nada concluído e o checklist desmarcado. Gestores podem copiar também a equipe. Reuniões, anexos, histórico e horas lançadas não vêm junto.' },
      { p: 'Dica: mantenha um projeto arquivado como "modelo" de cada tipo de trabalho e duplique quando chegar um cliente novo.' },
      { note: 'Gestores definem a equipe fixa do projeto. Com equipe definida, os seletores de pessoas das tarefas e reuniões daquele projeto mostram só a equipe (com a opção "Ver todos").', tone: 'info', roles: ['admin', 'coordenador'] },
    ],
  },
  {
    id: 'atividades',
    title: 'Atividades e reuniões',
    icon: 'meeting',
    summary: 'Reuniões com duração, melhorias e correções.',
    body: [
      { p: 'A aba Atividades guarda o histórico de conversas e pedidos do projeto.' },
      { h: 'Registrar uma reunião' },
      { steps: [
        'Dentro do projeto, abra Atividades e clique em Nova atividade.',
        'Escolha Reunião.',
        'Em "Participantes da empresa", escolha as pessoas — você já entra automaticamente se o seu login estiver vinculado a um recurso.',
        'Em "Participantes externos", digite o nome de quem é de fora (cliente, fornecedor). Eles não recebem horas.',
        'Informe a data e a duração (obrigatória) e descreva o que foi falado.',
        'Salve: cada participante da empresa recebe a duração como horas no projeto.',
      ] },
      { h: 'Melhorias e correções' },
      { p: 'Pedidos de melhoria ou correção ganham título, complexidade e prioridade, e viram automaticamente um card na coluna "Não atribuídos" do quadro, com os anexos copiados.' },
      { note: 'Exportar agenda (PDF) gera um documento com todas as reuniões do projeto em ordem, com data, duração e participantes.', tone: 'info' },
    ],
  },
  {
    id: 'kanban',
    title: 'Quadro de tarefas (Kanban)',
    icon: 'kanban',
    summary: 'Colunas, cards, checklist e versão.',
    body: [
      { list: [
        'Arraste os cards entre colunas ou para reordenar dentro da coluna.',
        'Clique no nome da coluna para renomear, escolher a cor, marcar como "indicador" (conta na barra lateral) ou como coluna de versão.',
        'Cada card tem título, quem pediu, responsável, prazo, prioridade, complexidade, checklist e anexos.',
        'Quando o checklist chega a 100%, o card vai sozinho para a coluna de versão.',
        'Cards ligados ao cronograma mostram o ícone de Gantt; checklist e descrição ficam sincronizados nos dois lados.',
      ] },
      { h: 'Versionamento' },
      { p: 'Cada card que entra pela primeira vez na coluna de versão conta para a complexidade dele: Grande sobe o 1º número, Média o 2º e Mínima o 3º, conforme os limites configurados em "v1.0.0", ao lado do nome do projeto. A contagem é feita pelo banco, então vale para qualquer forma de o card chegar lá.' },
    ],
  },
  {
    id: 'cronograma',
    title: 'Cronograma (Gantt)',
    icon: 'gantt',
    summary: 'Tarefas, datas, dependências e conclusão.',
    body: [
      { steps: [
        'Clique em Nova tarefa e informe nome, quem pediu, início, duração e as horas da tarefa.',
        'Escolha os recursos (pessoas). Deixe as horas de uma pessoa em branco para ela receber as horas da tarefa, ou preencha outro valor só para ela.',
        'Use a coluna Predecessoras para dizer de quais tarefas esta depende (ex.: "2" ou "2+3" para começar 3 dias depois).',
        'Marque a tarefa como concluída (coluna ✓) quando terminar: as horas são lançadas para cada recurso.',
      ] },
      { h: 'O que o sistema faz sozinho' },
      { list: [
        'Calcula o Término pulando fins de semana e feriados (configuráveis em Calendário). O Término é o último dia trabalhado: 5 dias a partir de uma segunda, com feriado na sexta, terminam na segunda seguinte.',
        'Início em sábado, domingo ou feriado vai para o próximo dia útil.',
        'Uma tarefa só começa no próximo dia útil depois do Término das tarefas de que depende (+ atraso, se houver). Tentou antes? O sistema avisa e coloca na primeira data possível.',
        'Ao mudar início ou duração, reagenda em cascata todas as tarefas que dependem dela — tudo de uma vez.',
        'Bloqueia dependência circular (uma tarefa que, por algum caminho, depende dela mesma).',
        'Se o cronograma tiver tarefas fora dessas regras (dados antigos ou importados), aparece um aviso com o botão Corrigir cronograma, que reencaixa as tarefas abertas. Tarefas concluídas não mudam.',
        'Conclui a tarefa quando o checklist chega a 100%, ou quando o card ligado entra na coluna de versão.',
      ] },
      { note: 'Reabrir uma tarefa retira as horas dela — exceto se o mês do lançamento já estiver fechado.', tone: 'warn' },
    ],
  },
  {
    id: 'horas',
    title: 'Horas da equipe',
    icon: 'clock',
    summary: 'Relatório, previsto × realizado e CSV.',
    body: [
      { p: 'Horas da equipe tem quatro abas:' },
      { list: [
        'Resumo: total do período, horas por área e tabela por pessoa × projeto, área × projeto ou projeto. Filtre por período, projeto, área, pessoa e origem.',
        'Previsto × realizado: para cada projeto, orçamento, previsto (soma das horas das tarefas do cronograma) e realizado (horas lançadas).',
        'Ajustes: pedidos de horas que não vieram de tarefa ou reunião.',
        'Fechamento mensal: congela as horas de um mês.',
      ] },
      { note: 'Gestores também veem o custo: horas × custo/hora da área. Cada lançamento guarda o custo do momento, então mudar o valor depois não altera o histórico.', tone: 'info', roles: ['admin', 'coordenador'] },
      { p: '"Exportar CSV" gera uma planilha que abre direto no Excel.' },
      { h: 'Minhas horas' },
      { p: 'Em Minha conta (seu e-mail, no rodapé da barra lateral) ficam as suas horas no mês e no total, por projeto.' },
      { h: 'Ligar o seu login à sua pessoa' },
      { p: 'Em Minha conta › Você na equipe, escolha quem é você na lista e clique em Vincular. Sem esse vínculo o Início não mostra Minhas tarefas, os avisos não chegam e as suas horas não aparecem. Dá para desvincular ali mesmo.' },
      { h: 'Modo escuro' },
      { p: 'Em Minha conta › Aparência escolha Claro, Escuro ou Automático (segue o modo do aparelho). A escolha acompanha o seu login em qualquer computador. O botão de lua/sol ao lado de Sair, na barra lateral, troca na hora.' },
    ],
  },
  {
    id: 'ajustes',
    title: 'Ajustes de horas',
    icon: 'inbox',
    summary: 'Pedir, aprovar e reprovar.',
    body: [
      { p: 'Use um ajuste quando alguém trabalhou num projeto fora de uma tarefa ou reunião (ex.: suporte de emergência), ou para corrigir um lançamento (horas negativas retiram).' },
      { steps: [
        'Abra Horas da equipe → Ajustes.',
        'Escolha o projeto, a pessoa, as horas, a data e explique o motivo.',
        'Clique em Pedir ajuste. Ele fica pendente.',
      ] },
      { h: 'Aprovação', roles: ['admin', 'coordenador'] },
      { p: 'Na lista de pendentes, clique em Aprovar (as horas entram na hora) ou Reprovar (com um motivo opcional). Só admin e coordenador aprovam, e essa regra também é checada no banco.', roles: ['admin', 'coordenador'] },
    ],
  },
  {
    id: 'fechamento',
    title: 'Fechamento mensal',
    icon: 'lock',
    summary: 'Congelar as horas de um mês.',
    body: [
      { p: 'Depois de faturar ou fechar a folha de um mês, feche-o: os lançamentos daquele mês ficam congelados. Reabrir uma tarefa, editar uma reunião ou reprovar um ajuste não muda mais nada nele.' },
      { list: [
        'Admin ou coordenador fecha o mês em Horas da equipe → Fechamento mensal.',
        'Só admin reabre. Ao reabrir, os lançamentos do mês são recalculados pelo estado atual das tarefas, reuniões e ajustes.',
      ] },
    ],
  },
  {
    id: 'recursos',
    title: 'Pessoas e áreas',
    icon: 'users',
    summary: 'Cadastro da equipe, áreas e custo/hora.',
    body: [
      { p: 'Em Mais opções → Recursos (pessoas) fica o cadastro da equipe. Toda pessoa tem uma área de atuação (Dev, QA, Design...) e pode estar vinculada a um login.' },
      { list: [
        'Clique numa pessoa para ver as horas dela por projeto e as tarefas em aberto (com aviso de datas que se cruzam).',
        'Qualquer pessoa pode usar "Este recurso sou eu" num recurso ainda sem login.',
        'Excluir uma pessoa a tira dos seletores, mas as horas já lançadas continuam no histórico.',
      ] },
      { note: 'Cadastrar e editar pessoas e áreas, e definir o custo/hora de cada área (aba Áreas e custo/hora), é só para admin e coordenador.', tone: 'info' },
      { p: 'As áreas de atuação são diferentes das áreas de acesso da Administração: as de acesso dizem quem enxerga quais projetos; as de atuação dizem em que a pessoa trabalha.' },
    ],
  },
  {
    id: 'permissoes',
    title: 'Papéis e permissões',
    icon: 'lock',
    summary: 'O que usuário, coordenador e admin podem fazer.',
    body: [
      { list: [
        'Usuário: trabalha nos projetos das áreas de acesso atribuídas a ele, pede ajustes de horas e pode se vincular a um recurso.',
        'Coordenador: tudo do usuário, mais cadastrar pessoas e áreas, custo/hora, calendário e feriados, equipe dos projetos, aprovar ajustes, fechar o mês e ver custos.',
        'Admin: tudo do coordenador, em todos os projetos, mais reabrir mês, gerenciar usuários e áreas de acesso e ver o histórico de auditoria.',
      ] },
      { p: 'As regras valem no banco de dados, não só na tela: um usuário comum não consegue aprovar um ajuste nem abrir um anexo de projeto que não enxerga, mesmo tentando por fora do app.' },
      { note: 'Anexos são privados: abrem por um link temporário, só para quem tem acesso ao projeto do arquivo.', tone: 'info' },
    ],
  },
  {
    id: 'calendario',
    title: 'Calendário e feriados',
    icon: 'calendar',
    summary: 'Dias úteis usados pelo cronograma.',
    body: [
      { p: 'No Cronograma, o botão Calendário define quais dias contam como úteis para todos os projetos: sábado e domingo, feriados nacionais automáticos (com Carnaval e Corpus Christi) e feriados próprios da empresa.' },
      { p: 'Essas regras afetam o cálculo do término, o reagendamento em cascata e o aviso ao escolher um início num dia não útil. Só gestores alteram.' },
    ],
  },
  {
    id: 'atalhos',
    title: 'Busca, lixeira e atalhos',
    icon: 'search',
    summary: 'Encontrar, desfazer e trabalhar mais rápido.',
    body: [
      { list: [
        'Ctrl + K (⌘ + K no Mac) abre a busca de qualquer tela; ela procura projetos, atividades, cards, tarefas (inclusive por pessoa alocada) e diagramas. Também fica em Mais opções.',
        'Quase toda exclusão mostra "Desfazer" na hora; depois, o item fica na Lixeira até ser excluído de vez.',
        'Esc fecha janelas; Ctrl + Enter salva em vários formulários (tarefa, card, checklist).',
        'O Cronograma geral (barra lateral) junta as tarefas de todos os projetos; em Ver projetos e pastas, cada pasta tem o seu cronograma.',
        'No Cronograma geral, filtre por projetos ativos, arquivados ou todos; escolha projetos com busca e por pasta (botão "Todos os projetos"); e refine por pessoa, situação da tarefa (abertas, atrasadas, concluídas), período e nome. Os filtros ficam guardados para a próxima visita.',
        'Em "Por projeto", cada projeto vira uma barra só, do início da primeira tarefa ao fim da última, com o percentual concluído: a visão do portfólio inteiro.',
        'No celular, o menu fica no botão ☰ do topo, com a busca e o sino ao lado.',
      ] },
    ],
  },
  {
    id: 'google',
    title: 'Google Drive e Meet',
    icon: 'video',
    summary: 'Pasta do Drive em cada projeto e atas do Meet entrando no Diário.',
    body: [
      { p: 'A integração com o Google Workspace é ligada pelo administrador (passo a passo em docs/google-workspace.md). Enquanto não estiver ligada, a aba Drive e as Atas do Meet mostram "pronta para ligar".' },
      { h: 'Conectar sua conta' },
      { steps: [
        'Abra Minha conta (seu e-mail, no rodapé da barra lateral).',
        'Em Google Workspace, clique em Conectar Google e autorize na janela do Google.',
        'Pronto: o sistema passa a ler (só ler) o Drive e as reuniões do Meet da sua conta. Desconectar fica no mesmo lugar.',
      ] },
      { h: 'Pasta do Drive do projeto' },
      { steps: [
        'No projeto, abra a aba Drive.',
        'Cole o link da pasta (drive.google.com/drive/folders/…) e clique em Ligar pasta.',
        'Todo mundo do projeto passa a ver os arquivos e subpastas, mesmo sem acesso próprio à pasta. Clique num arquivo para abrir no Drive.',
      ] },
      { h: 'Atas do Meet' },
      { p: 'Reuniões do Meet encerradas (5 minutos ou mais) chegam em Atas do Meet, na barra lateral, com duração, participantes reconhecidos e a ata do Gemini (resumo e próximas etapas), se ela foi ligada na reunião.' },
      { steps: [
        'Abra Atas do Meet e confira a reunião.',
        'Escolha o projeto (o sistema sugere quando reconhece o nome do projeto no título ou a equipe).',
        'Ajuste os participantes da empresa (recebem as horas), os externos, a duração e o resumo.',
        'Clique em Lançar no Diário. A reunião entra em Atividades com o link da ata, e as horas entram para cada pessoa da empresa.',
      ] },
      { note: 'Descartou sem querer? Use Desfazer no aviso ou a aba Descartadas › Voltar para revisão.', tone: 'info' },
    ],
  },
  {
    id: 'faq',
    title: 'Perguntas frequentes',
    icon: 'help',
    summary: 'Dúvidas comuns.',
    body: [
      { h: 'Concluí uma tarefa e as horas não apareceram.' },
      { p: 'Confira se a tarefa tem horas (coluna Horas maior que zero) e pelo menos um recurso alocado. Se a data de término real cair num mês fechado, o lançamento não é criado.' },
      { h: 'Fui numa reunião e não recebi as horas.' },
      { p: 'Você precisa estar em "Participantes da empresa" (não em externos), e a reunião precisa ter duração.' },
      { h: 'Não consigo cadastrar uma pessoa ou área.' },
      { p: 'Só admin e coordenador cadastram. Se você já existe como pessoa cadastrada, ligue o seu login em Minha conta › Você na equipe.' },
      { h: 'Não vejo um projeto que existe.' },
      { p: 'Você não tem a área de acesso dele. Um admin atribui em Administração → Usuários.' },
      { h: 'Mudei a área de uma pessoa. As horas antigas mudam?' },
      { p: 'Não. Cada lançamento guarda a área (e o custo/hora) do momento em que foi feito.' },
    ],
  },
];

export function topicsForRole(role) {
  return HELP_TOPICS.map(t => ({
    ...t,
    body: t.body.filter(b => !b.roles || b.roles.includes(role)),
  }));
}

export function topicText(topic) {
  return [topic.title, topic.summary, ...topic.body.map(b => b.p || b.h || b.note || (b.steps || b.list || []).join(' '))].join(' ');
}
