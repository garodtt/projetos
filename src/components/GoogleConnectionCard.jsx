import { useEffect, useState, useCallback } from 'react';
import { connectGoogle, disconnectGoogle, getGoogleConnection, isGoogleConfigured, syncMeetNow } from '../lib/google';
import { useToast } from './Toast';
import { showConfirm } from '../utils/dialog';
import { GoogleIcon, RefreshIcon, AlertTriangleIcon } from './icons/Icons';

function when(ts) {
  if (!ts) return 'nunca';
  const d = new Date(ts);
  return d.toLocaleDateString('pt-BR') + ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

// Minha conta › Google Workspace: conectar a conta Google (Drive e Meet),
// buscar reuniões agora e desconectar.
export default function GoogleConnectionCard({ userEmail }) {
  const showToast = useToast();
  const [conn, setConn] = useState(undefined); // undefined = carregando, null = não conectado
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => setConn(await getGoogleConnection()), []);
  useEffect(() => { if (isGoogleConfigured) load(); }, [load]);

  if (!isGoogleConfigured) {
    return (
      <div className="gconn gconn-off">
        <span className="gconn-logo"><GoogleIcon width={20} /></span>
        <div>
          <strong>Integração com Google Workspace pronta para ligar</strong>
          <p>Quando o administrador configurar o Google (passo a passo em <code>docs/google-workspace.md</code>), aqui aparece o botão para conectar sua conta: pasta do Drive em cada projeto e atas do Meet entrando no Diário.</p>
        </div>
      </div>
    );
  }

  async function run(kind, fn) {
    setBusy(kind);
    try { await fn(); } catch (e) { showToast(e.message, { variant: 'error' }); }
    setBusy('');
  }

  const connect = () => run('connect', async () => {
    const r = await connectGoogle(userEmail);
    showToast('Conta Google conectada' + (r?.google_email ? ': ' + r.google_email : ''));
    await load();
    window.dispatchEvent(new CustomEvent('gp:google-changed'));
  });
  const sync = () => run('sync', async () => {
    const r = await syncMeetNow();
    if (r?.error) throw new Error(r.error);
    showToast(r?.added ? `${r.added} reunião(ões) nova(s) em Atas do Meet` : 'Nenhuma reunião nova no Meet');
    await load();
    window.dispatchEvent(new CustomEvent('gp:meet-inbox-changed'));
  });
  const disconnect = () => run('disconnect', async () => {
    if (!(await showConfirm('Desconectar sua conta Google? As pastas do Drive que você ligou aos projetos deixam de ser listadas até alguém ligar de novo.', { confirmLabel: 'Desconectar' }))) return;
    await disconnectGoogle();
    showToast('Conta Google desconectada');
    await load();
    window.dispatchEvent(new CustomEvent('gp:google-changed'));
  });

  if (conn === undefined) return <p className="version-column-hint">Carregando…</p>;

  if (!conn) {
    return (
      <div className="gconn">
        <span className="gconn-logo"><GoogleIcon width={20} /></span>
        <div className="gconn-body">
          <strong>Conecte sua conta Google</strong>
          <p>Para ligar pastas do Drive aos projetos e trazer as reuniões do Meet (com a ata do Gemini) para a caixa de atas.</p>
          <button type="button" className="primary" onClick={connect} disabled={busy === 'connect'}>{busy === 'connect' ? 'Aguardando o Google…' : 'Conectar Google'}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="gconn connected">
      <span className="gconn-logo"><GoogleIcon width={20} /></span>
      <div className="gconn-body">
        <strong>{conn.google_email || 'Conta Google conectada'}</strong>
        <small>Conectada em {when(conn.connected_at)} · última busca de reuniões: {when(conn.last_sync_at)}</small>
        {conn.last_error && (
          <p className="gconn-error"><AlertTriangleIcon width={14} /> {conn.last_error}</p>
        )}
        <div className="gconn-actions">
          <button type="button" className="secondary small" onClick={sync} disabled={!!busy}><RefreshIcon width={14} /> {busy === 'sync' ? 'Buscando…' : 'Buscar reuniões agora'}</button>
          {conn.last_error && <button type="button" className="secondary small" onClick={connect} disabled={!!busy}>Conectar de novo</button>}
          <button type="button" className="link-btn" onClick={disconnect} disabled={!!busy}>Desconectar</button>
        </div>
      </div>
    </div>
  );
}
