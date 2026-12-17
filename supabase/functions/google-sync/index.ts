// Busca as reuniões do Meet já encerradas e coloca na caixa "Atas para
// revisar" (tabela meet_imports): duração, participantes reconhecidos, ata do
// Gemini (resumo e próximas etapas), transcrição e gravação.
//
// Chamada de dois jeitos:
//  - pelo app (botão "Buscar reuniões agora"): sincroniza a conta de quem chamou;
//  - pelo agendamento (cabeçalho x-cron-secret = CRON_SECRET): todas as contas.
import {
  accessTokenFrom, adminClient, env, GoogleAuthExpired, gget, gtext, handle, HttpError, json, userFromRequest,
} from '../_shared/google.ts';
import { buildMeetingDescription, parseGeminiNotes, titleFromNotesFileName } from '../_shared/meetNotes.ts';
import { matchParticipants, suggestProject, type MeetPerson } from '../_shared/matching.ts';

const MEET = 'https://meet.googleapis.com/v2';
const MIN_MINUTES = 5;              // ignora entradas rápidas por engano
const NOTES_GRACE_MS = 3 * 3600e3;  // espera até 3h a ata do Gemini ficar pronta
const FIRST_SYNC_DAYS = 14;

type Admin = ReturnType<typeof adminClient>;

function docId(dest?: { document?: string; file?: string }): string | null {
  const raw = dest?.document || dest?.file || '';
  return raw ? raw.replace(/^(documents|files)\//, '') : null;
}

async function listAll<T>(token: string, url: string, key: string, params: Record<string, string | number> = {}, maxPages = 5): Promise<T[]> {
  const out: T[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const res: any = await gget(token, url, { ...params, pageToken });
    out.push(...(res[key] || []));
    pageToken = res.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

async function emailsFor(token: string, userIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!userIds.length) return map;
  try {
    const params = new URLSearchParams({ personFields: 'emailAddresses' });
    userIds.slice(0, 50).forEach(u => params.append('resourceNames', u.replace(/^users\//, 'people/')));
    const res = await fetch('https://people.googleapis.com/v1/people:batchGet?' + params, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return map; // conta pessoal ou sem permissão de diretório: segue só com nomes
    const body = await res.json();
    for (const r of body.responses || []) {
      const email = r.person?.emailAddresses?.[0]?.value;
      if (email && r.requestedResourceName) map.set(r.requestedResourceName.replace(/^people\//, 'users/'), email);
    }
  } catch { /* segue sem e-mails */ }
  return map;
}

async function loadDirectory(admin: Admin) {
  const [res, prof, proj, members] = await Promise.all([
    admin.from('resources').select('id, name, user_id').is('deleted_at', null),
    admin.from('user_profiles').select('id, email'),
    admin.from('projects').select('id, name').eq('is_archived', false),
    admin.from('project_members').select('project_id, resource_id'),
  ]);
  const byProject = new Map<string, string[]>();
  (members.data || []).forEach((m: any) => {
    if (!byProject.has(m.project_id)) byProject.set(m.project_id, []);
    byProject.get(m.project_id)!.push(m.resource_id);
  });
  return {
    resources: res.data || [],
    profiles: prof.data || [],
    projects: (proj.data || []).map((p: any) => ({ id: p.id, name: p.name, memberResourceIds: byProject.get(p.id) || [] })),
  };
}

async function syncConnection(admin: Admin, conn: { user_id: string; refresh_token: string; last_sync_at: string | null }, dir: Awaited<ReturnType<typeof loadDirectory>>) {
  let token: string;
  try {
    token = await accessTokenFrom(conn.refresh_token);
  } catch (e) {
    const msg = (e as Error).message;
    await admin.from('google_connections').update({ last_error: msg }).eq('user_id', conn.user_id);
    if (e instanceof GoogleAuthExpired) return { user_id: conn.user_id, error: msg, found: 0, added: 0 };
    throw e;
  }

  const since = conn.last_sync_at
    ? new Date(new Date(conn.last_sync_at).getTime() - 2 * 86400e3)
    : new Date(Date.now() - FIRST_SYNC_DAYS * 86400e3);
  const records: any[] = await listAll(token, `${MEET}/conferenceRecords`, 'conferenceRecords', {
    filter: `end_time>="${since.toISOString()}"`, pageSize: 50,
  });

  const names = records.map(r => r.name);
  const { data: existing } = names.length
    ? await admin.from('meet_imports').select('conference_record').in('conference_record', names)
    : { data: [] as any[] };
  const known = new Set((existing || []).map((e: any) => e.conference_record));

  let added = 0;
  for (const rec of records) {
    if (!rec.endTime || known.has(rec.name)) continue;
    const start = new Date(rec.startTime);
    const end = new Date(rec.endTime);
    const minutes = Math.round((end.getTime() - start.getTime()) / 60000);
    if (minutes < MIN_MINUTES) continue;

    const [participants, notes, transcripts, recordings] = await Promise.all([
      listAll<any>(token, `${MEET}/${rec.name}/participants`, 'participants', { pageSize: 100 }, 3),
      listAll<any>(token, `${MEET}/${rec.name}/smartNotes`, 'smartNotes').catch(() => []),
      listAll<any>(token, `${MEET}/${rec.name}/transcripts`, 'transcripts').catch(() => []),
      listAll<any>(token, `${MEET}/${rec.name}/recordings`, 'recordings').catch(() => []),
    ]);

    // Ata do Gemini ainda sendo gerada: tenta de novo na próxima busca.
    const pendingNotes = notes.some((n: any) => n.state && n.state !== 'FILE_GENERATED');
    if (pendingNotes && Date.now() - end.getTime() < NOTES_GRACE_MS) continue;

    const signedIds = participants.map((p: any) => p.signedinUser?.user).filter(Boolean);
    const emails = await emailsFor(token, signedIds);
    const people: MeetPerson[] = participants.map((p: any) => {
      if (p.signedinUser) return { name: p.signedinUser.displayName || '', email: emails.get(p.signedinUser.user) || null, kind: 'conta' };
      if (p.phoneUser) return { name: p.phoneUser.displayName || 'Participante por telefone', kind: 'telefone' };
      return { name: p.anonymousUser?.displayName || 'Participante anônimo', kind: 'anonimo' };
    });
    const matched = matchParticipants(people, dir.resources, dir.profiles);

    let title = '';
    let notesUrl: string | null = null;
    let parsed = { summary: '', nextSteps: '', details: '' };
    const note = notes.find((n: any) => n.state === 'FILE_GENERATED') || notes[0];
    const noteId = docId(note?.docsDestination);
    if (noteId) {
      try {
        const meta = await gget(token, `https://www.googleapis.com/drive/v3/files/${noteId}`, { fields: 'name,webViewLink', supportsAllDrives: true });
        title = titleFromNotesFileName(meta.name || '');
        notesUrl = meta.webViewLink || note?.docsDestination?.exportUri || null;
        const text = await gtext(token, `https://www.googleapis.com/drive/v3/files/${noteId}/export?mimeType=text/plain`);
        parsed = parseGeminiNotes(text);
      } catch (e) {
        console.warn('Ata do Gemini indisponível', rec.name, (e as Error).message);
        notesUrl = note?.docsDestination?.exportUri || null;
      }
    }
    if (!title) {
      try {
        const space = await gget(token, `${MEET}/${rec.space}`);
        title = `Reunião no Meet (${space.meetingCode || 'sem código'})`;
      } catch { title = 'Reunião no Meet'; }
    }
    const transcriptUrl = transcripts[0]?.docsDestination?.exportUri || null;
    const recordingUrl = recordings[0]?.driveDestination?.exportUri || null;

    const { error } = await admin.from('meet_imports').insert({
      conference_record: rec.name,
      found_by: conn.user_id,
      meeting_code: null,
      title,
      started_at: start.toISOString(),
      ended_at: end.toISOString(),
      duration_minutes: minutes,
      participants: matched,
      notes_doc_url: notesUrl,
      transcript_doc_url: transcriptUrl,
      recording_url: recordingUrl,
      summary: buildMeetingDescription(parsed, null) || null,
      next_steps: parsed.nextSteps || null,
      notes_text: parsed.details || null,
      suggested_project_id: suggestProject(title, matched, dir.projects),
    });
    if (!error) added++;
    else if (!String(error.message).includes('duplicate')) console.error('Falha ao gravar ata', rec.name, error.message);
  }

  await admin.from('google_connections').update({ last_sync_at: new Date().toISOString(), last_error: null }).eq('user_id', conn.user_id);
  return { user_id: conn.user_id, found: records.length, added };
}

Deno.serve(handle(async (req) => {
  const admin = adminClient();
  const cronSecret = req.headers.get('x-cron-secret');
  let userFilter: string | null = null;

  if (cronSecret) {
    if (cronSecret !== env('CRON_SECRET')) throw new HttpError(401, 'Segredo do agendamento inválido.');
  } else {
    userFilter = (await userFromRequest(req)).userId;
  }

  let query = admin.from('google_connections').select('user_id, refresh_token, last_sync_at');
  if (userFilter) query = query.eq('user_id', userFilter);
  const { data: conns, error } = await query;
  if (error) throw new HttpError(500, error.message);
  if (userFilter && !conns?.length) throw new HttpError(409, 'Conecte sua conta Google em Minha conta primeiro.');

  const dir = await loadDirectory(admin);
  const results = [];
  for (const conn of conns || []) {
    try {
      results.push(await syncConnection(admin, conn, dir));
    } catch (e) {
      const msg = (e as Error).message;
      await admin.from('google_connections').update({ last_error: msg }).eq('user_id', conn.user_id);
      results.push({ user_id: conn.user_id, error: msg, found: 0, added: 0 });
    }
  }
  const added = results.reduce((s, r: any) => s + (r.added || 0), 0);
  const firstError = results.find((r: any) => r.error) as any;
  return json({ added, results: userFilter ? undefined : results, error: userFilter ? firstError?.error : undefined });
}));
