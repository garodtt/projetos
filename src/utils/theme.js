// Modo de visualização: 'claro', 'escuro' ou 'sistema' (segue o aparelho).
// A escolha fica no navegador (abre já no tema certo) e no perfil do login
// (user_metadata.theme), para acompanhar a pessoa em outro computador.
import { supabase } from '../lib/supabaseClient';

const KEY = 'gp_theme';
const VALID = ['claro', 'escuro', 'sistema'];
let mql = null;

export function getThemePref() {
  try {
    const v = localStorage.getItem(KEY);
    return VALID.includes(v) ? v : 'claro';
  } catch { return 'claro'; }
}

function resolve(pref) {
  if (pref === 'sistema') return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro';
  return pref;
}

function paint(pref) {
  const dark = resolve(pref) === 'escuro';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0c141c' : '#1D2B3A');
  window.dispatchEvent(new CustomEvent('gp:theme', { detail: dark ? 'dark' : 'light' }));
}

export function applyTheme(pref = getThemePref()) {
  paint(pref);
  if (!mql && window.matchMedia) {
    mql = window.matchMedia('(prefers-color-scheme: dark)');
    mql.addEventListener('change', () => { if (getThemePref() === 'sistema') paint('sistema'); });
  }
}

export async function setThemePref(pref, { syncProfile = true } = {}) {
  if (!VALID.includes(pref)) return;
  try { localStorage.setItem(KEY, pref); } catch { /* ignora */ }
  applyTheme(pref);
  if (syncProfile) {
    const { error } = await supabase.auth.updateUser({ data: { theme: pref } });
    if (error) console.warn('Não foi possível salvar o tema no perfil:', error.message);
  }
}

// Ao entrar: se o perfil tem um tema salvo (de outro aparelho), usa ele.
export function adoptProfileTheme(user) {
  const t = user?.user_metadata?.theme;
  if (VALID.includes(t) && t !== getThemePref()) setThemePref(t, { syncProfile: false });
}

export function isDarkNow() {
  return document.documentElement.dataset.theme === 'dark';
}
