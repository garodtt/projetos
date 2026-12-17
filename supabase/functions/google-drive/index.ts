// Pasta do Drive do projeto.
//  { action: 'resolve', folder }                         → confere o link/id da pasta (conta Google de quem chama)
//  { action: 'list', projectId, folderId?, q?, pageToken? } → arquivos da pasta do projeto (ou de uma subpasta dela)
import {
  accessTokenFrom, adminClient, folderIdFrom, GoogleAuthExpired, gget, handle, HttpError, json, userFromRequest,
} from '../_shared/google.ts';

const FOLDER = 'application/vnd.google-apps.folder';
const FILE_FIELDS = 'nextPageToken,files(id,name,mimeType,modifiedTime,size,iconLink,webViewLink,lastModifyingUser(displayName),owners(displayName),shortcutDetails(targetId,targetMimeType))';

async function tokenForUser(userId: string): Promise<string> {
  const { data } = await adminClient().from('google_connections').select('refresh_token').eq('user_id', userId).maybeSingle();
  if (!data) throw new HttpError(409, 'not_connected');
  try {
    return await accessTokenFrom(data.refresh_token);
  } catch (e) {
    if (e instanceof GoogleAuthExpired) {
      await adminClient().from('google_connections').update({ last_error: e.message }).eq('user_id', userId);
      throw new HttpError(409, e.message);
    }
    throw e;
  }
}

Deno.serve(handle(async (req) => {
  const { client, userId } = await userFromRequest(req);
  const body = await req.json().catch(() => ({}));

  if (body.action === 'resolve') {
    const id = folderIdFrom(body.folder || '');
    if (!id) throw new HttpError(400, 'Cole o link de uma pasta do Drive (drive.google.com/drive/folders/...).');
    const token = await tokenForUser(userId);
    const f = await gget(token, `https://www.googleapis.com/drive/v3/files/${id}`, {
      fields: 'id,name,mimeType,webViewLink', supportsAllDrives: true,
    }).catch(() => { throw new HttpError(404, 'Não encontrei essa pasta com a sua conta Google. Confira o link e se você tem acesso a ela.'); });
    if (f.mimeType !== FOLDER) throw new HttpError(400, 'Esse link é de um arquivo, não de uma pasta.');
    return json({ id: f.id, name: f.name, url: f.webViewLink });
  }

  if (body.action === 'list') {
    // RLS: só devolve o projeto se quem chama tiver acesso a ele.
    const { data: project } = await client.from('projects')
      .select('id, drive_folder_id, drive_folder_linked_by').eq('id', body.projectId).maybeSingle();
    if (!project) throw new HttpError(404, 'Projeto não encontrado.');
    if (!project.drive_folder_id) return json({ files: [], linked: false });

    // A pasta é lida com a conta de quem a ligou ao projeto (os membros do
    // projeto não precisam ter acesso próprio a ela). Sem isso, a de quem chama.
    let token: string;
    try {
      token = await tokenForUser(project.drive_folder_linked_by || userId);
    } catch (e) {
      if (e instanceof HttpError && e.status === 409 && project.drive_folder_linked_by !== userId) token = await tokenForUser(userId);
      else throw e;
    }

    const root = project.drive_folder_id as string;
    const target = body.folderId && body.folderId !== root ? String(body.folderId) : root;

    // Subpasta: confere que está dentro da pasta do projeto e monta o caminho.
    const path: Array<{ id: string; name: string }> = [];
    let cursor = target;
    for (let depth = 0; depth < 12; depth++) {
      const f = await gget(token, `https://www.googleapis.com/drive/v3/files/${cursor}`, { fields: 'id,name,parents', supportsAllDrives: true });
      path.unshift({ id: f.id, name: f.name });
      if (f.id === root) break;
      if (!f.parents?.length || depth === 11) throw new HttpError(403, 'Essa pasta não fica dentro da pasta do projeto.');
      cursor = f.parents[0];
    }

    const q = String(body.q || '').trim().replace(/['\\]/g, ' ');
    const query = `'${target}' in parents and trashed = false` + (q ? ` and name contains '${q}'` : '');
    const res = await gget(token, 'https://www.googleapis.com/drive/v3/files', {
      q: query, fields: FILE_FIELDS, orderBy: 'folder,modifiedTime desc', pageSize: 100,
      pageToken: body.pageToken, supportsAllDrives: true, includeItemsFromAllDrives: true,
    });
    return json({ linked: true, path, files: res.files || [], nextPageToken: res.nextPageToken || null });
  }

  throw new HttpError(400, 'Ação desconhecida.');
}));
