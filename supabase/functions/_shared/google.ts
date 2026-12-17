// Utilidades das funções do servidor (Supabase Edge Functions, Deno):
// CORS, clientes do Supabase, tokens e chamadas às APIs do Google.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

export const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/drive.readonly',          // listar a pasta do projeto e ler as atas
  'https://www.googleapis.com/auth/meetings.space.readonly',  // reuniões, participantes, atas e transcrições do Meet
  'https://www.googleapis.com/auth/directory.readonly',       // e-mail dos participantes (só em contas Workspace)
];

const ALLOWED_ORIGIN = Deno.env.get('APP_ORIGIN') || '*';

export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function env(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new HttpError(500, `Integração Google não configurada no servidor (falta ${name}). Veja docs/google-workspace.md.`);
  return v;
}

export function adminClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
}

// Cliente "como o usuário" (respeita as permissões do banco) + id do usuário.
export async function userFromRequest(req: Request): Promise<{ client: SupabaseClient; userId: string }> {
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) throw new HttpError(401, 'Faça login no sistema.');
  const client = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    auth: { persistSession: false },
    global: { headers: { Authorization: auth } },
  });
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) throw new HttpError(401, 'Sessão expirada. Entre de novo no sistema.');
  return { client, userId: data.user.id };
}

// ---------- OAuth ----------

export async function exchangeCode(code: string): Promise<{ refresh_token?: string; access_token: string; id_token?: string; scope?: string }> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env('GOOGLE_CLIENT_ID'),
      client_secret: env('GOOGLE_CLIENT_SECRET'),
      redirect_uri: 'postmessage', // fluxo de popup do Google Identity Services
      grant_type: 'authorization_code',
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new HttpError(400, 'O Google recusou a autorização: ' + (body.error_description || body.error || res.status));
  return body;
}

export class GoogleAuthExpired extends Error {}

export async function accessTokenFrom(refreshToken: string): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: env('GOOGLE_CLIENT_ID'),
      client_secret: env('GOOGLE_CLIENT_SECRET'),
      grant_type: 'refresh_token',
    }),
  });
  const body = await res.json();
  if (!res.ok) {
    if (body.error === 'invalid_grant') throw new GoogleAuthExpired('A conexão com o Google expirou ou foi removida. Conecte de novo em Minha conta.');
    throw new Error('Falha ao renovar o acesso ao Google: ' + (body.error_description || body.error || res.status));
  }
  return body.access_token as string;
}

export function emailFromIdToken(idToken?: string): string | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(atob(idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.email || null;
  } catch { return null; }
}

// ---------- chamadas às APIs ----------

export async function gget<T = any>(token: string, url: string, params?: Record<string, string | number | boolean | undefined>): Promise<T> {
  const u = new URL(url);
  Object.entries(params || {}).forEach(([k, v]) => { if (v !== undefined && v !== '') u.searchParams.set(k, String(v)); });
  const res = await fetch(u, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    let msg = String(res.status);
    try { const b = await res.json(); msg = b.error?.message || msg; } catch { /* corpo vazio */ }
    const err = new Error(`Google (${res.status}): ${msg}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return await res.json() as T;
}

export async function gtext(token: string, url: string): Promise<string> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Google (${res.status}) ao ler ${url}`);
  return await res.text();
}

// Aceita link de pasta do Drive ou o id puro.
export function folderIdFrom(input: string): string | null {
  const s = (input || '').trim();
  const m = s.match(/\/folders\/([a-zA-Z0-9_-]{10,})/) || s.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(s)) return s;
  return null;
}

export function handle(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    try {
      return await fn(req);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      console.error(e);
      return json({ error: (e as Error).message || 'Erro inesperado.' }, status);
    }
  };
}
