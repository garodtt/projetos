// Liga a conta Google de quem está logado: recebe o código de autorização
// do popup do Google (Minha conta › Conectar Google), troca por tokens e
// guarda o refresh token no banco (google_connections, só o servidor lê).
import { adminClient, emailFromIdToken, exchangeCode, handle, HttpError, json, userFromRequest } from '../_shared/google.ts';

Deno.serve(handle(async (req) => {
  const { userId } = await userFromRequest(req);
  const { code, action } = await req.json().catch(() => ({}));

  // Desconectar: revoga o acesso no Google (assim, ao conectar de novo, o
  // Google pede a autorização completa) e apaga a conexão.
  if (action === 'disconnect') {
    const admin = adminClient();
    const { data } = await admin.from('google_connections').select('refresh_token').eq('user_id', userId).maybeSingle();
    if (data?.refresh_token) {
      await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(data.refresh_token), { method: 'POST' }).catch(() => null);
    }
    await admin.from('google_connections').delete().eq('user_id', userId);
    return json({ ok: true });
  }

  if (!code) throw new HttpError(400, 'Código de autorização ausente.');

  const tokens = await exchangeCode(code);
  if (!tokens.refresh_token) {
    throw new HttpError(400, 'O Google não enviou a autorização permanente. Remova o acesso do app em myaccount.google.com/permissions e conecte de novo.');
  }
  const email = emailFromIdToken(tokens.id_token);

  const admin = adminClient();
  const { error } = await admin.from('google_connections').upsert({
    user_id: userId,
    google_email: email,
    refresh_token: tokens.refresh_token,
    scopes: tokens.scope || null,
    connected_at: new Date().toISOString(),
    last_error: null,
  });
  if (error) throw new HttpError(500, 'Não foi possível salvar a conexão: ' + error.message);

  return json({ ok: true, google_email: email, scopes: tokens.scope || null });
}));
