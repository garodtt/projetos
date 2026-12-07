import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';

// O bucket de anexos é PRIVADO: o arquivo só abre com uma URL assinada
// (temporária), gerada pra quem tem acesso ao projeto dele.
//
// O banco continua guardando em file_url / attachment_url a URL "pública"
// do arquivo (formato antigo, …/object/public/attachments/<caminho>) — ela
// não abre mais sozinha, só serve pra identificar o caminho. Assim os
// registros antigos continuam funcionando sem migração de dados.

const BUCKET = 'attachments';
const SIGNED_TTL_SECONDS = 60 * 60;
const cache = new Map(); // caminho -> { url, expiresAt }

export function storagePathFromUrl(fileUrl) {
  if (!fileUrl) return null;
  const marker = `/object/public/${BUCKET}/`;
  const idx = fileUrl.indexOf(marker);
  if (idx >= 0) return decodeURIComponent(fileUrl.slice(idx + marker.length).split('?')[0]);
  const signedMarker = `/object/sign/${BUCKET}/`;
  const sIdx = fileUrl.indexOf(signedMarker);
  if (sIdx >= 0) return decodeURIComponent(fileUrl.slice(sIdx + signedMarker.length).split('?')[0]);
  return null;
}

export async function getSignedUrl(fileUrl) {
  const path = storagePathFromUrl(fileUrl);
  if (!path) return fileUrl; // link externo qualquer: usa como está
  const hit = cache.get(path);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.url;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, SIGNED_TTL_SECONDS);
  if (error) { console.error(error); return null; }
  cache.set(path, { url: data.signedUrl, expiresAt: Date.now() + SIGNED_TTL_SECONDS * 1000 });
  return data.signedUrl;
}

export function useSignedUrl(fileUrl) {
  const [url, setUrl] = useState(() => {
    const path = storagePathFromUrl(fileUrl);
    const hit = path && cache.get(path);
    return hit && hit.expiresAt > Date.now() + 60_000 ? hit.url : (path ? null : fileUrl);
  });
  useEffect(() => {
    let cancelled = false;
    getSignedUrl(fileUrl).then(u => { if (!cancelled) setUrl(u); });
    return () => { cancelled = true; };
  }, [fileUrl]);
  return url;
}

// Sobe um arquivo em <pasta>/<projeto>/<timestamp>.<ext> — o 2º pedaço do
// caminho precisa ser o id do projeto (é o que a política do bucket usa
// pra liberar o acesso). Devolve { file_url, file_name } ou lança erro.
export async function uploadProjectFile(folder, projectId, file) {
  const ext = file.name.includes('.') ? file.name.split('.').pop() : 'bin';
  const path = `${folder}/${projectId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, file);
  if (error) throw error;
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return { file_url: data.publicUrl, file_name: file.name };
}
