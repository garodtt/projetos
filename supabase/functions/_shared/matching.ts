// Reconhece os participantes de uma reunião do Meet entre as pessoas
// cadastradas e sugere o projeto. Módulo puro, testado em matching.test.ts.

export interface MeetPerson {
  name: string;
  email?: string | null;
  kind: 'conta' | 'anonimo' | 'telefone';
}
export interface Resource { id: string; name: string; user_id?: string | null }
export interface Profile { id: string; email: string }
export interface MatchedPerson {
  name: string;
  email?: string | null;
  kind: 'interno' | 'externo' | 'anonimo';
  resource_id?: string;
  user_id?: string;
}

export function normalizeName(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// "Mariana Costa" ≈ "Mariana C. Costa" ≈ "mariana costa (ACME)": primeiro e
// último nome iguais. Um nome só ("Mariana") só casa se for único.
function nameScore(meetName: string, resourceName: string): number {
  const a = normalizeName(meetName).split(' ').filter(Boolean);
  const b = normalizeName(resourceName).split(' ').filter(Boolean);
  if (!a.length || !b.length) return 0;
  if (a.join(' ') === b.join(' ')) return 3;
  if (a.length >= 2 && b.length >= 2 && a[0] === b[0] && a[a.length - 1] === b[b.length - 1]) return 2;
  if (a.length === 1 && a[0] === b[0]) return 1;
  return 0;
}

export function matchParticipants(people: MeetPerson[], resources: Resource[], profiles: Profile[]): MatchedPerson[] {
  const profileByEmail = new Map(profiles.map(p => [p.email.toLowerCase(), p.id]));
  const resourceByUser = new Map(resources.filter(r => r.user_id).map(r => [r.user_id as string, r]));
  const seen = new Set<string>();
  const out: MatchedPerson[] = [];

  for (const person of people) {
    if (person.kind !== 'conta') {
      out.push({ name: person.name || 'Participante anônimo', kind: 'anonimo' });
      continue;
    }
    let res: Resource | undefined;
    let userId: string | undefined;
    if (person.email) {
      userId = profileByEmail.get(person.email.toLowerCase());
      if (userId) res = resourceByUser.get(userId);
    }
    if (!res) {
      const scored = resources
        .map(r => ({ r, s: nameScore(person.name, r.name) }))
        .filter(x => x.s > 0)
        .sort((x, y) => y.s - x.s);
      // só aceita se o melhor for único naquela pontuação
      if (scored.length && (scored.length === 1 || scored[0].s > scored[1].s)) res = scored[0].r;
    }
    if (res && !seen.has(res.id)) {
      seen.add(res.id);
      out.push({ name: res.name, email: person.email ?? null, kind: 'interno', resource_id: res.id, user_id: res.user_id ?? userId });
    } else if (!res) {
      out.push({ name: person.name, email: person.email ?? null, kind: 'externo', user_id: userId });
    }
  }
  return out;
}

export interface ProjectCandidate { id: string; name: string; memberResourceIds: string[] }

// Sugestão de projeto: nome do projeto citado no título (ex.: "[TESTE]
// Alinhamento" ou "Alinhamento — Portal do Cliente ACME"); senão, o projeto
// cuja equipe tem mais participantes da reunião (pelo menos 2 e sem empate).
export function suggestProject(title: string, matched: MatchedPerson[], projects: ProjectCandidate[]): string | null {
  const t = normalizeName(title || '');
  if (t) {
    const byName = projects
      .filter(p => normalizeName(p.name).length >= 3 && (` ${t} `).includes(` ${normalizeName(p.name)} `))
      .sort((a, b) => b.name.length - a.name.length);
    if (byName.length) return byName[0].id;
  }
  const ids = new Set(matched.filter(m => m.resource_id).map(m => m.resource_id as string));
  if (!ids.size) return null;
  const ranked = projects
    .map(p => ({ id: p.id, n: p.memberResourceIds.filter(r => ids.has(r)).length }))
    .filter(x => x.n >= 2)
    .sort((a, b) => b.n - a.n);
  if (!ranked.length) return null;
  if (ranked.length > 1 && ranked[0].n === ranked[1].n) return null;
  return ranked[0].id;
}
