// Leitura das "Anotações do Gemini" (Take notes for me) exportadas como
// texto. O documento tem seções com títulos fixos, em português ou inglês:
// Resumo / Summary, Detalhes / Details, Próximas etapas sugeridas / Suggested
// next steps. Módulo puro (sem Deno/Node), testado em meetNotes.test.ts.

const SECTION_PATTERNS: Array<{ key: 'summary' | 'details' | 'next'; re: RegExp }> = [
  { key: 'summary', re: /^(resumo|summary)\s*:?\s*$/i },
  { key: 'details', re: /^(detalhes|details)\s*:?\s*$/i },
  { key: 'next', re: /^(pr[oó]ximas etapas( sugeridas)?|pr[oó]ximos passos|suggested next steps|next steps|action items|itens de a[cç][aã]o)\s*:?\s*$/i },
];

export interface ParsedNotes {
  summary: string;
  nextSteps: string;
  details: string;
}

function clean(lines: string[]): string {
  return lines
    .map(l => l.replace(/\u00a0/g, ' ').replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseGeminiNotes(text: string): ParsedNotes {
  const lines = (text || '').replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n');
  const buckets: Record<string, string[]> = { summary: [], details: [], next: [], _: [] };
  let current = '_';
  for (const raw of lines) {
    const line = raw.trim();
    const hit = SECTION_PATTERNS.find(s => s.re.test(line));
    if (hit) { current = hit.key; continue; }
    // Rodapé padrão do Gemini ("Você deve revisar as anotações do Gemini...")
    if (/revisar as anota[cç][oõ]es do gemini|you should review gemini'?s notes|avalie estas anota|rate these notes/i.test(line)) continue;
    buckets[current].push(raw);
  }
  let summary = clean(buckets.summary);
  // Sem título de seção reconhecido: usa o começo do texto como resumo.
  if (!summary && !buckets.details.length && !buckets.next.length) {
    summary = clean(buckets._).split('\n\n').slice(0, 2).join('\n\n');
  }
  return {
    summary: summary.slice(0, 4000),
    nextSteps: clean(buckets.next).slice(0, 4000),
    details: clean(buckets.details).slice(0, 20000),
  };
}

// "Alinhamento semanal - 2026/12/17 10:00 GMT-03:00 - Anotações do Gemini"
// → "Alinhamento semanal"
export function titleFromNotesFileName(name: string): string {
  if (!name) return '';
  let t = name.replace(/\s*[-–]\s*(anota[cç][oõ]es do gemini|notes by gemini|transcri[cç][aã]o|transcript)\s*$/i, '');
  t = t.replace(/\s*[-–]\s*\d{4}[/.-]\d{2}[/.-]\d{2}.*$/, '');
  return t.trim();
}

// Descrição da reunião no Diário: resumo + próximas etapas.
export function buildMeetingDescription(p: ParsedNotes, notesUrl?: string | null): string {
  const parts: string[] = [];
  if (p.summary) parts.push(p.summary);
  if (p.nextSteps) parts.push('Próximas etapas:\n' + p.nextSteps);
  if (notesUrl) parts.push('Ata completa: ' + notesUrl);
  return parts.join('\n\n').trim();
}
