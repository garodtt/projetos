// Testes dos módulos puros. Rodar com:  node --experimental-strip-types --test supabase/functions/_tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGeminiNotes, titleFromNotesFileName, buildMeetingDescription } from '../_shared/meetNotes.ts';
import { matchParticipants, suggestProject, normalizeName } from '../_shared/matching.ts';

const NOTES_PT = `17 de dez. de 2026
Alinhamento semanal - Anotações do Gemini

Convidados Mariana Costa João Silva

Resumo
A equipe definiu o escopo da integração com o ERP e combinou a entrega da API para sexta.

Detalhes
Escopo: Mariana Costa explicou o escopo.
Prazo: João Silva confirmou a sexta-feira.

Próximas etapas sugeridas
[João Silva] Entregar a API de pedidos na sexta.
[Mariana Costa] Enviar o escopo ao cliente.

Você deve revisar as anotações do Gemini para garantir que estão corretas.`;

test('lê resumo e próximas etapas da ata em português', () => {
  const p = parseGeminiNotes(NOTES_PT);
  assert.match(p.summary, /^A equipe definiu o escopo/);
  assert.match(p.nextSteps, /Entregar a API/);
  assert.match(p.details, /Prazo: João/);
  assert.doesNotMatch(p.nextSteps, /revisar as anotações/);
});

test('lê ata em inglês', () => {
  const p = parseGeminiNotes('Summary\nWe agreed on scope.\n\nDetails\nx\n\nSuggested next steps\n[Ana] Send email.');
  assert.equal(p.summary, 'We agreed on scope.');
  assert.equal(p.nextSteps, '[Ana] Send email.');
});

test('sem seções: usa o começo do texto', () => {
  assert.equal(parseGeminiNotes('Primeiro parágrafo.\n\nSegundo.\n\nTerceiro.').summary, 'Primeiro parágrafo.\n\nSegundo.');
});

test('título a partir do nome do arquivo da ata', () => {
  assert.equal(titleFromNotesFileName('Alinhamento semanal - 2026/12/17 10:00 GMT-03:00 - Anotações do Gemini'), 'Alinhamento semanal');
  assert.equal(titleFromNotesFileName('Kickoff ACME – Notes by Gemini'), 'Kickoff ACME');
});

test('descrição junta resumo, próximas etapas e link', () => {
  const d = buildMeetingDescription({ summary: 'S', nextSteps: 'N', details: '' }, 'https://docs/x');
  assert.equal(d, 'S\n\nPróximas etapas:\nN\n\nAta completa: https://docs/x');
});

const resources = [
  { id: 'r1', name: 'Mariana Costa', user_id: 'u1' },
  { id: 'r2', name: 'João Silva', user_id: null },
  { id: 'r3', name: 'Rafael Souza', user_id: null },
  { id: 'r4', name: 'João Pereira', user_id: null },
];
const profiles = [{ id: 'u1', email: 'mariana@empresa.com' }];

test('reconhece por e-mail, por nome completo e marca externos e anônimos', () => {
  const m = matchParticipants([
    { name: 'M. Costa', email: 'MARIANA@empresa.com', kind: 'conta' },
    { name: 'Rafael C. Souza', kind: 'conta' },
    { name: 'Cliente ACME', kind: 'conta' },
    { name: '', kind: 'telefone' },
  ], resources, profiles);
  assert.deepEqual(m.map(x => [x.kind, x.resource_id ?? null]), [
    ['interno', 'r1'], ['interno', 'r3'], ['externo', null], ['anonimo', null],
  ]);
});

test('nome só "João" é ambíguo (dois Joãos): fica externo para revisão', () => {
  const m = matchParticipants([{ name: 'João', kind: 'conta' }], resources, profiles);
  assert.equal(m[0].kind, 'externo');
});

test('mesma pessoa duas vezes conta uma', () => {
  const m = matchParticipants([{ name: 'João Silva', kind: 'conta' }, { name: 'joao silva', kind: 'conta' }], resources, profiles);
  assert.equal(m.filter(x => x.kind === 'interno').length, 1);
});

test('normaliza acentos e parênteses', () => {
  assert.equal(normalizeName('  João  da Silva (ACME) '), 'joao da silva');
});

const projects = [
  { id: 'p1', name: 'TESTE', memberResourceIds: ['r1', 'r2'] },
  { id: 'p2', name: 'Portal do Cliente ACME', memberResourceIds: ['r1', 'r2', 'r3'] },
];
test('sugere projeto pelo nome no título', () => {
  assert.equal(suggestProject('[TESTE] Alinhamento', [], projects), 'p1');
  assert.equal(suggestProject('Status — Portal do Cliente ACME', [], projects), 'p2');
});
test('sugere projeto pela equipe; empate não sugere', () => {
  const m = [{ name: 'a', kind: 'interno', resource_id: 'r2' }, { name: 'b', kind: 'interno', resource_id: 'r3' }] as any;
  assert.equal(suggestProject('Reunião', m, projects), 'p2');
  const tie = [{ name: 'a', kind: 'interno', resource_id: 'r1' }, { name: 'b', kind: 'interno', resource_id: 'r2' }] as any;
  assert.equal(suggestProject('Reunião', tie, projects), null);
});
