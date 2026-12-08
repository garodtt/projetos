import { driver } from 'driver.js';
import 'driver.js/dist/driver.css';

// Tour guiado (driver.js). Os elementos são achados pelo atributo
// data-tour="..." — passos cujo elemento não existe na tela são pulados.
//   startGuidedTour('geral',  { isManager })  -> painel + barra lateral
//   startGuidedTour('projeto', { isManager }) -> abas do projeto, quadro, cronograma
// Um passo pode ter `before`: função chamada antes de ir pra ele (ex.: clicar
// numa aba), pra o elemento já estar visível quando o balão aparecer.

export const TOUR_DONE_KEY = 'gp_tour_done_v1';

const click = selector => () => document.querySelector(selector)?.click();

function geral({ isManager }) {
  return [
    {
      popover: {
        title: 'Bem-vindo ao Gestão de Projetos',
        description: 'Em um minuto você vê onde fica cada coisa. Use as setas do teclado ou os botões para avançar — dá pra sair a qualquer momento com Esc.',
      },
    },
    {
      element: '[data-tour="home-hero"]',
      popover: {
        title: 'As horas da equipe, num relance',
        description: 'Total de horas do mês e como elas se dividem entre as áreas (Dev, QA, Design...). Ninguém digita hora: elas entram sozinhas quando uma tarefa do cronograma é concluída ou quando uma reunião é registrada.',
      },
    },
    {
      element: '.home-signals',
      popover: {
        title: 'O que pede atenção',
        description: 'Tarefas atrasadas, entregas das próximas duas semanas, projetos perto de estourar o orçamento e conflitos de agenda.' + (isManager ? ' Como gestor, você também vê os ajustes de horas esperando aprovação.' : ''),
      },
    },
    {
      element: '[data-tour="my-tasks"]',
      popover: {
        title: 'Minhas tarefas',
        description: 'As tarefas abertas em que você é recurso, com o prazo e quantas horas são suas. Clicou em Concluir, as horas entram no projeto na hora — e dá pra desfazer pelo aviso.',
      },
    },
    {
      element: '.notif-btn',
      popover: {
        title: 'Avisos',
        description: 'O sino mostra horas de reunião que você recebeu, ajustes aprovados ou reprovados e tarefas vencendo' + (isManager ? ', além de ajustes para aprovar e mês por fechar.' : '.') + ' Clique num aviso para ir direto ao lugar.',
      },
    },
    {
      element: '[data-tour="new-project"]',
      popover: { title: 'Criar um projeto', description: 'Nome, pasta, área de acesso (quem enxerga) e, se quiser, um orçamento de horas para acompanhar o previsto × realizado.' },
    },
    {
      element: '[data-tour="open-projects"]',
      popover: { title: 'Seus projetos', description: 'Todos os projetos, organizados em pastas. Cada projeto abre numa aba — dá pra deixar vários abertos e alternar entre eles.' },
    },
    {
      element: '[data-tour="global-schedule"]',
      popover: { title: 'Cronograma geral', description: 'As tarefas de todos os projetos numa linha do tempo só, com uma cor por projeto. Bom pra ver a carga da equipe no mês.' },
    },
    {
      element: '[data-tour="team-hours"]',
      popover: {
        title: 'Horas da equipe',
        description: 'O relatório completo: horas por pessoa, área e projeto, previsto × realizado, pedidos de ajuste' + (isManager ? ', aprovação e fechamento do mês.' : '.') + ' Tudo exporta para CSV (Excel).',
      },
    },
    {
      element: '[data-tour="more-options"]',
      before: () => { const el = document.querySelector('[data-tour="more-options"]'); if (el && el.getAttribute('aria-expanded') !== 'true') el.click(); },
      popover: { title: 'Mais opções', description: 'Busca, lixeira, pessoas e áreas (Recursos), conflitos de agenda' + (isManager ? ', conclusões por pessoa' : '') + ' e, para administradores, usuários e permissões.' },
    },
    {
      element: '[data-tour="help"]',
      popover: { title: 'Sempre que precisar', description: 'Ajuda e tour abre a central de ajuda, que explica cada tela passo a passo e refaz os tours guiados. Ctrl + K abre a busca de qualquer tela. O tour do projeto começa sozinho na primeira vez que você abrir um projeto.' },
    },
  ];
}

// No celular a barra lateral fica escondida na gaveta (☰): troca os passos
// dela por um passo só, apontando para o botão do menu.
const SIDEBAR_STEPS = ['new-project', 'open-projects', 'global-schedule', 'team-hours', 'more-options', 'help'];
function adaptForMobile(steps) {
  if (!window.matchMedia?.('(max-width: 768px)').matches) return steps;
  const out = steps.filter(st => !SIDEBAR_STEPS.some(k => st.element === `[data-tour="${k}"]`));
  if (out.length !== steps.length) {
    out.push({
      element: '.mobile-topbar-btn',
      popover: {
        title: 'O menu fica aqui',
        description: 'Toque no ☰ para abrir projetos, cronograma geral, horas da equipe, busca, ajuda e o tour. A lupa ao lado busca em tudo.',
      },
    });
  }
  return out;
}

function projeto({ isManager }) {
  return [
    {
      element: '[data-tour="project-tabs"]',
      popover: { title: 'Dentro do projeto', description: 'Três abas: Atividades (reuniões e pedidos do cliente), Tarefas (quadro Kanban) e Cronograma (Gantt). Vamos passar por elas.' },
    },
    {
      element: '[data-tour="tab-activities"]',
      before: click('[data-tour="tab-activities"]'),
      popover: { title: 'Atividades', description: 'Registre reuniões com a duração e quem participou — cada pessoa da empresa recebe essas horas no projeto. Pedidos de melhoria ou correção viram um card no quadro automaticamente.' },
    },
    {
      element: '[data-tour="new-activity"]',
      popover: { title: 'Nova atividade', description: 'Escolha Reunião, Melhoria ou Correção. Em reuniões, separe quem é da empresa (recebe horas) de quem é de fora (cliente, fornecedor).' },
    },
    {
      element: '[data-tour="tab-kanban"]',
      before: click('[data-tour="tab-kanban"]'),
      popover: { title: 'Quadro de tarefas', description: 'Arraste os cards entre as colunas. Quando um card chega na coluna de versão, a versão do projeto sobe sozinha, conforme as regras do versionamento.' },
    },
    {
      element: '.kanban-board',
      popover: { title: 'Cards', description: 'Cada card mostra prioridade, complexidade, responsável, prazo e o progresso do checklist. Clique para editar; o ícone de cronograma indica que ele está ligado a uma tarefa do Gantt.' },
    },
    {
      element: '[data-tour="tab-schedule"]',
      before: click('[data-tour="tab-schedule"]'),
      popover: { title: 'Cronograma', description: 'Tabela e Gantt lado a lado. Mude início ou duração e as tarefas dependentes se reagendam sozinhas, pulando fins de semana e feriados.' },
    },
    {
      element: '.schedule-table thead th:nth-child(2)',
      popover: { title: 'Concluir lança as horas', description: 'Marque a tarefa como concluída e cada pessoa alocada recebe as horas dela no projeto, com a área de cada um. Desmarcar reabre e retira as horas.' },
    },
    {
      element: '.schedule-table thead th:nth-child(5)',
      popover: { title: 'Horas da tarefa', description: 'Quanto cada recurso recebe ao concluir. Em "Recursos" dá pra ajustar o valor de uma pessoa específica.' },
    },
    {
      element: '[data-tour="new-task"]',
      popover: { title: 'Nova tarefa', description: 'Nome, datas, horas e quem trabalha nela. Toda tarefa nova ganha um card correspondente no quadro.' },
    },
    {
      element: '[data-tour="project-actions"]',
      popover: { title: 'Relatório, resumo e duplicar', description: 'Relatório gera o PDF de status. Resumo do projeto mostra descrição, orçamento de horas, previsto × realizado' + (isManager ? ', custo e a equipe fixa (quem aparece primeiro nos seletores).' : ' e a equipe.') + ' Duplicar cria um projeto novo usando este como modelo, com o cronograma nas novas datas.' },
    },
  ];
}

const TOURS = { geral, projeto };

export function startGuidedTour(kind, { isManager = false, onDone } = {}) {
  const all = adaptForMobile((TOURS[kind] || geral)({ isManager }));

  const d = driver({
    showProgress: true,
    progressText: '{{current}} de {{total}}',
    nextBtnText: 'Próximo',
    prevBtnText: 'Anterior',
    doneBtnText: 'Concluir',
    allowClose: true,
    overlayOpacity: 0.55,
    stagePadding: 6,
    stageRadius: 10,
    popoverClass: 'gp-tour',
    steps: [],
    onDestroyed: () => {
      try { localStorage.setItem(TOUR_DONE_KEY + ':' + kind, '1'); } catch { /* ignora */ }
      onDone?.();
    },
  });

  // Monta os passos já com os "before" ligados ao botão Próximo/Anterior, e
  // descarta passos cujo elemento não existe (nem depois do before).
  const steps = all.map((step, i) => ({
    ...step,
    popover: {
      ...step.popover,
      onNextClick: () => go(i + 1, 1),
      onPrevClick: () => go(i - 1, -1),
    },
  }));

  function exists(step) {
    if (!step.element) return true;
    // Só conta elemento visível (ex.: o sino da barra lateral some no celular).
    return Array.from(document.querySelectorAll(step.element)).some(el => el.getClientRects().length > 0);
  }

  function go(index, dir) {
    let i = index;
    while (i >= 0 && i < steps.length) {
      steps[i].before?.();
      if (exists(steps[i])) break;
      i += dir;
    }
    if (i < 0) return;
    if (i >= steps.length) { d.destroy(); return; }
    // dá um respiro pra aba trocar antes de destacar
    setTimeout(() => d.drive(i), steps[i].before ? 220 : 0);
  }

  d.setSteps(steps);
  go(0, 1);
  return d;
}

export function tourAlreadySeen(kind) {
  try { return localStorage.getItem(TOUR_DONE_KEY + ':' + kind) === '1'; } catch { return true; }
}
