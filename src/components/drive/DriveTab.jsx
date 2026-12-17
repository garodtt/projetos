import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { isGoogleConfigured, listDriveFiles, resolveDriveFolder } from '../../lib/google';
import { useCurrentUser } from '../../lib/currentUser';
import { useToast } from '../Toast';
import { showConfirm } from '../../utils/dialog';
import { DriveIcon, ExternalLinkIcon, SearchIcon, RefreshIcon, FolderIcon, GoogleIcon, ChevronIcon, FileTextIcon, SheetIcon, VideoIcon, ImageIcon, PresentationIcon } from '../icons/Icons';

const FOLDER = 'application/vnd.google-apps.folder';
const KIND = {
  'application/vnd.google-apps.document': 'Documento',
  'application/vnd.google-apps.spreadsheet': 'Planilha',
  'application/vnd.google-apps.presentation': 'Apresentação',
  'application/vnd.google-apps.folder': 'Pasta',
  'application/vnd.google-apps.shortcut': 'Atalho',
  'application/pdf': 'PDF',
  'video/mp4': 'Vídeo',
};

function kindOf(f) {
  if (KIND[f.mimeType]) return KIND[f.mimeType];
  if (f.mimeType?.startsWith('image/')) return 'Imagem';
  if (f.mimeType?.startsWith('video/')) return 'Vídeo';
  return 'Arquivo';
}
function FileIcon({ f }) {
  if (f.iconLink) return <img src={f.iconLink} alt="" width={16} height={16} />;
  const m = f.mimeType || '';
  if (m.includes('spreadsheet')) return <SheetIcon width={16} className="fi fi-sheet" />;
  if (m.includes('presentation')) return <PresentationIcon width={16} className="fi fi-slides" />;
  if (m.startsWith('video/')) return <VideoIcon width={16} className="fi fi-video" />;
  if (m.startsWith('image/')) return <ImageIcon width={16} className="fi fi-image" />;
  if (m === 'application/pdf') return <FileTextIcon width={16} className="fi fi-pdf" />;
  return <FileTextIcon width={16} className="fi fi-doc" />;
}
function isMeetFile(f) {
  return /anota[cç][oõ]es do gemini|notes by gemini|transcri[cç][aã]o|transcript|recording|grava[cç][aã]o/i.test(f.name);
}
function fmtSize(b) {
  const n = Number(b);
  if (!n) return '—';
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
  if (n < 1024 ** 3) return (n / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
  return (n / 1024 ** 3).toFixed(1).replace('.', ',') + ' GB';
}
function fmtWhen(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return 'hoje, ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('pt-BR');
}

// Aba "Drive" do projeto: liga uma pasta do Google Drive ao projeto e lista
// os arquivos dela (com subpastas), abrindo cada um no Drive.
export default function DriveTab({ project, onProjectSaved, active }) {
  const { userId, isManager } = useCurrentUser();
  const showToast = useToast();
  const [link, setLink] = useState('');
  const [linking, setLinking] = useState(false);
  const [folderId, setFolderId] = useState(null); // subpasta aberta (null = raiz)
  const [state, setState] = useState({ loading: false, files: [], path: [], next: null, error: '' });
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');

  const linked = Boolean(project.drive_folder_id);
  const canManage = isManager || project.drive_folder_linked_by === userId || !project.drive_folder_linked_by;

  const load = useCallback(async (opts = {}) => {
    if (!linked || !isGoogleConfigured) return;
    setState(s => ({ ...s, loading: true, error: '' }));
    try {
      const r = await listDriveFiles(project.id, { folderId: folderId || undefined, q: appliedQuery, pageToken: opts.pageToken });
      setState(s => ({
        loading: false, error: '',
        files: opts.pageToken ? [...s.files, ...(r.files || [])] : (r.files || []),
        path: r.path || [], next: r.nextPageToken || null,
      }));
    } catch (e) {
      setState(s => ({ ...s, loading: false, error: e.message }));
    }
  }, [project.id, linked, folderId, appliedQuery]);

  useEffect(() => { if (active) load(); }, [active, load]);
  useEffect(() => { setFolderId(null); setAppliedQuery(''); setQuery(''); }, [project.drive_folder_id]);

  async function linkFolder() {
    setLinking(true);
    try {
      const f = await resolveDriveFolder(link);
      const { error } = await supabase.from('projects')
        .update({ drive_folder_id: f.id, drive_folder_name: f.name, drive_folder_linked_by: userId })
        .eq('id', project.id);
      if (error) throw new Error(error.message);
      showToast(`Pasta “${f.name}” ligada ao projeto`);
      setLink('');
      onProjectSaved?.();
    } catch (e) {
      showToast(e.message, { variant: 'error' });
    }
    setLinking(false);
  }

  async function unlink() {
    if (!(await showConfirm('Desligar a pasta do Drive deste projeto? Nada é apagado no Drive.', { confirmLabel: 'Desligar' }))) return;
    const { error } = await supabase.from('projects')
      .update({ drive_folder_id: null, drive_folder_name: null, drive_folder_linked_by: null }).eq('id', project.id);
    if (error) { showToast(error.message, { variant: 'error' }); return; }
    showToast('Pasta desligada do projeto');
    onProjectSaved?.();
  }

  if (!isGoogleConfigured) {
    return (
      <div className="drive-empty">
        <span className="drive-empty-icon"><GoogleIcon width={26} /></span>
        <h3>Arquivos do Google Drive</h3>
        <p>Esta aba mostra a pasta do Drive do projeto: documentos, planilhas, atas e gravações do Meet. Ela fica ativa quando o administrador configurar a integração com o Google (passo a passo em <code>docs/google-workspace.md</code>).</p>
      </div>
    );
  }

  if (!linked) {
    return (
      <div className="drive-empty">
        <span className="drive-empty-icon"><DriveIcon width={24} /></span>
        <h3>Ligue uma pasta do Drive a este projeto</h3>
        <p>Abra a pasta no Google Drive, copie o link do navegador e cole aqui. Todo mundo do projeto passa a ver os arquivos dela nesta aba, sem precisar de acesso próprio à pasta.</p>
        <div className="drive-link-row">
          <input
            value={link}
            onChange={e => setLink(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && link.trim()) linkFolder(); }}
            placeholder="https://drive.google.com/drive/folders/…"
            aria-label="Link da pasta do Drive"
          />
          <button type="button" className="primary" onClick={linkFolder} disabled={!link.trim() || linking}>{linking ? 'Conferindo…' : 'Ligar pasta'}</button>
        </div>
        <small className="drive-hint">A pasta é lida com a sua conta Google (conectada em Minha conta).</small>
      </div>
    );
  }

  const path = state.path.length ? state.path : [{ id: project.drive_folder_id, name: project.drive_folder_name || 'Pasta do projeto' }];
  const rootUrl = `https://drive.google.com/drive/folders/${folderId || project.drive_folder_id}`;

  return (
    <div className="drive">
      <div className="drive-head">
        <nav className="drive-path" aria-label="Caminho da pasta">
          <DriveIcon width={16} />
          {path.map((p, i) => (
            <span key={p.id} className="drive-path-item">
              {i > 0 && <ChevronIcon width={13} className="drive-path-sep" />}
              {i < path.length - 1
                ? <button type="button" onClick={() => setFolderId(i === 0 ? null : p.id)}>{p.name}</button>
                : <strong>{p.name}</strong>}
            </span>
          ))}
        </nav>
        <div className="drive-actions">
          <label className="cs-search drive-search">
            <SearchIcon width={15} />
            <input
              type="search"
              placeholder="Buscar nesta pasta"
              value={query}
              onChange={e => { setQuery(e.target.value); if (!e.target.value) setAppliedQuery(''); }}
              onKeyDown={e => { if (e.key === 'Enter') setAppliedQuery(query.trim()); }}
            />
          </label>
          <button type="button" className="secondary small" onClick={() => load()} disabled={state.loading} title="Atualizar"><RefreshIcon width={14} /> Atualizar</button>
          <a className="secondary small btn-link" href={rootUrl} target="_blank" rel="noreferrer"><ExternalLinkIcon width={14} /> Abrir no Drive</a>
          {canManage && <button type="button" className="link-btn" onClick={unlink}>Desligar pasta</button>}
        </div>
      </div>

      {state.error ? (
        <div className="drive-error">
          <p>{state.error}</p>
          <button type="button" className="secondary small" onClick={() => load()}>Tentar de novo</button>
        </div>
      ) : (
        <div className="drive-table-wrap">
          <table className="drive-table">
            <thead>
              <tr><th>Nome</th><th>Tipo</th><th>Alterado por</th><th>Alterado</th><th className="num">Tamanho</th></tr>
            </thead>
            <tbody>
              {state.loading && !state.files.length && [0, 1, 2, 3].map(i => (
                <tr key={i} className="drive-sk"><td colSpan={5}><span className="sk" /></td></tr>
              ))}
              {!state.loading && !state.files.length && (
                <tr><td colSpan={5} className="drive-none">{appliedQuery ? `Nada com “${appliedQuery}” nesta pasta.` : 'Pasta vazia.'}</td></tr>
              )}
              {state.files.map(f => {
                const isFolder = f.mimeType === FOLDER || f.shortcutDetails?.targetMimeType === FOLDER;
                return (
                  <tr key={f.id} className={isFolder ? 'is-folder' : ''}>
                    <td>
                      {isFolder ? (
                        <button type="button" className="drive-name" onClick={() => { setFolderId(f.shortcutDetails?.targetId || f.id); setAppliedQuery(''); setQuery(''); }}>
                          <FolderIcon width={16} className="drive-folder-icon" /> <span>{f.name}</span>
                        </button>
                      ) : (
                        <a className="drive-name" href={f.webViewLink} target="_blank" rel="noreferrer">
                          <FileIcon f={f} />
                          <span>{f.name}</span>
                          {isMeetFile(f) && <span className="drive-badge">Meet</span>}
                        </a>
                      )}
                    </td>
                    <td>{kindOf(f)}</td>
                    <td>{f.lastModifyingUser?.displayName || f.owners?.[0]?.displayName || '—'}</td>
                    <td>{fmtWhen(f.modifiedTime)}</td>
                    <td className="num">{isFolder ? '—' : fmtSize(f.size)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {state.next && (
            <div className="drive-more">
              <button type="button" className="secondary small" onClick={() => load({ pageToken: state.next })} disabled={state.loading}>{state.loading ? 'Carregando…' : 'Carregar mais'}</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
