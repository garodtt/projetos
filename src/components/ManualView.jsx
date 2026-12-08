import { useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import manualSource from '../help/manual.md?raw';
import { SearchIcon, PrinterIcon, BookIcon, LinkIcon, XIcon } from './icons/Icons';
import { useToast } from './Toast';
import { slugify } from '../help/manualSlug';

// Manual do usuário dentro do sistema. O texto vem de src/help/manual.md
// (Markdown): cada "##" vira uma seção com índice, busca e link direto.
// A linha [[diagrama-horas]] vira o diagrama do fluxo de horas.

const DIAGRAM_MARK = '[[diagrama-horas]]';

const normalize = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const renderer = new marked.Renderer();
renderer.heading = function heading({ tokens, depth, text }) {
  return `<h${depth} id="${slugify(text)}">${this.parser.parseInline(tokens)}</h${depth}>`;
};
renderer.table = function table(token) {
  return `<div class="manual-table-wrap">${marked.Renderer.prototype.table.call(this, token)}</div>`;
};

function buildSections() {
  const tokens = marked.lexer(manualSource.replace(/<!--[\s\S]*?-->/g, ''), { gfm: true });
  const sections = [];
  let current = null;
  tokens.forEach(tok => {
    if (tok.type === 'heading' && tok.depth === 2) {
      current = { id: slugify(tok.text), title: tok.text, tokens: [tok], subs: [] };
      sections.push(current);
      return;
    }
    if (!current) return;
    if (tok.type === 'heading' && tok.depth === 3) current.subs.push({ id: slugify(tok.text), title: tok.text });
    current.tokens.push(tok);
  });
  sections.forEach(sec => {
    // pedaços de HTML, com o diagrama no meio quando houver
    const chunks = [];
    let buf = [];
    const flush = () => {
      if (!buf.length) return;
      const list = Object.assign([...buf], { links: {} });
      chunks.push({ html: marked.parser(list, { renderer, gfm: true }) });
      buf = [];
    };
    sec.tokens.forEach(tok => {
      if (tok.type === 'paragraph' && tok.text.trim() === DIAGRAM_MARK) { flush(); chunks.push({ diagram: true }); }
      else buf.push(tok);
    });
    flush();
    sec.chunks = chunks;
    sec.searchText = normalize(sec.tokens.map(t => t.raw).join(' '));
  });
  return sections;
}

export default function ManualView({ initialSection, onClose }) {
  const sections = useMemo(buildSections, []);
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState(sections[0]?.id);
  const contentRef = useRef(null);
  const showToast = useToast();

  const q = normalize(query.trim());
  const visible = q ? sections.filter(s => s.searchText.includes(q)) : sections;

  // Vai direto para a seção pedida (ex.: "Ver no manual" da ajuda).
  useEffect(() => {
    const id = initialSection || (window.location.hash.startsWith('#m-') ? window.location.hash.slice(1) : null);
    if (!id) { window.scrollTo(0, 0); return; }
    setActiveId(id);
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
  }, [initialSection]);

  // Índice acompanha a leitura.
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return undefined;
    const heads = Array.from(root.querySelectorAll('h2[id], h3[id]'));
    const obs = new IntersectionObserver(entries => {
      const top = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (top) setActiveId(top.target.id);
    }, { rootMargin: '0px 0px -70% 0px' });
    heads.forEach(h => obs.observe(h));
    return () => obs.disconnect();
  }, [visible.length]);

  // Realça o termo buscado no texto.
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    root.querySelectorAll('mark.manual-hit').forEach(m => m.replaceWith(document.createTextNode(m.textContent)));
    root.normalize();
    const term = query.trim();
    if (term.length < 2) return;
    const re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(node => {
      if (!re.test(node.nodeValue)) return;
      re.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0;
      node.nodeValue.replace(re, (m, idx) => {
        frag.appendChild(document.createTextNode(node.nodeValue.slice(last, idx)));
        const mark = document.createElement('mark');
        mark.className = 'manual-hit';
        mark.textContent = m;
        frag.appendChild(mark);
        last = idx + m.length;
        return m;
      });
      frag.appendChild(document.createTextNode(node.nodeValue.slice(last)));
      node.replaceWith(frag);
    });
  }, [query, visible.length]);

  function go(id) {
    setActiveId(id);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    history.replaceState(null, '', '#' + id);
  }

  async function copyLink(id) {
    const url = window.location.origin + window.location.pathname + '#' + id;
    try { await navigator.clipboard.writeText(url); showToast('Link da seção copiado'); } catch { /* ignora */ }
  }

  return (
    <div className="manual">
      <header className="manual-head">
        <div>
          <h1><BookIcon width={24} /> Manual do usuário</h1>
          <p>Tudo o que o sistema faz, passo a passo. Busque um assunto ou navegue pelo índice.</p>
        </div>
        <div className="manual-actions">
          <button type="button" className="secondary" onClick={() => window.print()}><PrinterIcon width={15} /> Imprimir ou salvar PDF</button>
          {onClose && <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar manual" title="Fechar manual"><XIcon width={18} /></button>}
        </div>
      </header>

      <div className="manual-layout">
        <aside className="manual-toc" aria-label="Índice do manual">
          <label className="cs-search manual-search">
            <SearchIcon width={15} />
            <input type="search" placeholder="Buscar no manual" value={query} onChange={e => setQuery(e.target.value)} aria-label="Buscar no manual" />
          </label>
          {q && <p className="manual-found">{visible.length ? `${visible.length} seção(ões) com “${query.trim()}”` : `Nada encontrado para “${query.trim()}”.`}</p>}
          <select className="cs-select manual-jump" value="" onChange={e => e.target.value && go(e.target.value)} aria-label="Ir para a seção">
            <option value="">Ir para a seção…</option>
            {visible.map(sec => <option key={sec.id} value={sec.id}>{sec.title}</option>)}
          </select>
          <nav>
            {visible.map(sec => {
              const secActive = sec.id === activeId || sec.subs.some(s => s.id === activeId);
              return (
                <div key={sec.id} className={'manual-toc-group' + (secActive ? ' open' : '')}>
                  <button type="button" className={'manual-toc-item' + (sec.id === activeId ? ' active' : '')} onClick={() => go(sec.id)}>{sec.title}</button>
                  {secActive && sec.subs.map(sub => (
                    <button key={sub.id} type="button" className={'manual-toc-sub' + (sub.id === activeId ? ' active' : '')} onClick={() => go(sub.id)}>{sub.title}</button>
                  ))}
                </div>
              );
            })}
          </nav>
        </aside>

        <article className="manual-content" ref={contentRef}>
          {visible.length === 0 && (
            <div className="manual-empty">
              <p>Nenhuma seção fala de “{query.trim()}”. Tente outra palavra.</p>
              <button type="button" className="secondary small" onClick={() => setQuery('')}>Limpar busca</button>
            </div>
          )}
          {visible.map(sec => (
            <section key={sec.id} className="manual-section" aria-labelledby={sec.id}>
              <button type="button" className="manual-anchor" onClick={() => copyLink(sec.id)} title="Copiar link desta seção" aria-label={'Copiar link da seção ' + sec.title}>
                <LinkIcon width={14} />
              </button>
              {sec.chunks.map((c, i) => (c.diagram
                ? <HoursFlowDiagram key={i} />
                : <div key={i} dangerouslySetInnerHTML={{ __html: c.html }} />))}
            </section>
          ))}
        </article>
      </div>
    </div>
  );
}

// Como as horas entram e onde aparecem (desenhado em HTML/CSS: segue o tema).
function HoursFlowDiagram() {
  return (
    <figure className="manual-flow" aria-label="Como as horas entram e onde aparecem">
      <div className="mf-col">
        <span className="mf-label">Entram por</span>
        <div className="mf-box mf-in"><strong>Tarefa concluída</strong><small>horas da tarefa para cada recurso</small></div>
        <div className="mf-box mf-in"><strong>Reunião registrada</strong><small>duração para cada participante da empresa</small></div>
        <div className="mf-box mf-in"><strong>Ajuste aprovado</strong><small>valor pedido, pode ser negativo</small></div>
      </div>
      <div className="mf-arrow" aria-hidden="true" />
      <div className="mf-col mf-mid">
        <span className="mf-label">Ficam em</span>
        <div className="mf-box mf-hub"><strong>Lançamentos de horas</strong><small>pessoa · área · projeto · data · custo do momento</small><small className="mf-lock">mês fechado = congelado</small></div>
      </div>
      <div className="mf-arrow" aria-hidden="true" />
      <div className="mf-col">
        <span className="mf-label">Aparecem em</span>
        <div className="mf-box">Início (painel)</div>
        <div className="mf-box">Horas da equipe</div>
        <div className="mf-box">Relatório do projeto (PDF)</div>
        <div className="mf-box">Minhas horas</div>
      </div>
      <figcaption>Ninguém digita horas: as três origens à esquerda são as únicas portas de entrada.</figcaption>
    </figure>
  );
}
