// Integração com o Google Workspace (Drive e Meet), lado do navegador.
// O navegador só abre o popup de autorização do Google e manda o código para
// a função do servidor (google-connect), que guarda o acesso com segurança.
// Sem VITE_GOOGLE_CLIENT_ID configurado, a integração fica "pronta para ligar".
import { supabase } from './supabaseClient';

export const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
export const isGoogleConfigured = Boolean(GOOGLE_CLIENT_ID);

const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/meetings.space.readonly',
  'https://www.googleapis.com/auth/directory.readonly',
].join(' ');

let gisPromise = null;
function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisPromise = null; reject(new Error('Não foi possível carregar o login do Google. Verifique a internet ou um bloqueador.')); };
      document.head.appendChild(s);
    });
  }
  return gisPromise;
}

// Erros das funções do servidor chegam como { error } no corpo.
async function invoke(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try {
      const ctx = await error.context?.json?.();
      if (ctx?.error) msg = ctx.error;
    } catch { /* sem corpo */ }
    if (/Failed to send|Function not found|404/i.test(msg)) {
      msg = 'As funções do Google ainda não foram publicadas no Supabase. Veja docs/google-workspace.md.';
    }
    throw new Error(msg === 'not_connected' ? 'Conecte sua conta Google em Minha conta primeiro.' : msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function connectGoogle(loginHint) {
  if (!isGoogleConfigured) throw new Error('Integração Google não configurada (falta VITE_GOOGLE_CLIENT_ID).');
  await loadGis();
  const code = await new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initCodeClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPES,
      ux_mode: 'popup',
      select_account: true,
      login_hint: loginHint || undefined,
      callback: resp => (resp.error ? reject(new Error('Autorização cancelada no Google.')) : resolve(resp.code)),
      error_callback: err => reject(new Error(err?.type === 'popup_closed' ? 'A janela do Google foi fechada antes de terminar.' : 'Não foi possível abrir a janela do Google (verifique o bloqueador de popups).')),
    });
    client.requestCode();
  });
  return invoke('google-connect', { code });
}

export async function disconnectGoogle() {
  return invoke('google-connect', { action: 'disconnect' });
}

export async function getGoogleConnection() {
  const { data, error } = await supabase.rpc('my_google_connection');
  if (error) return null;
  return (Array.isArray(data) ? data[0] : data) || null;
}

export function syncMeetNow() {
  return invoke('google-sync', {});
}

export function resolveDriveFolder(folder) {
  return invoke('google-drive', { action: 'resolve', folder });
}

export function listDriveFiles(projectId, { folderId, q, pageToken } = {}) {
  return invoke('google-drive', { action: 'list', projectId, folderId, q, pageToken });
}
