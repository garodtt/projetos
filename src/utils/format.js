export function formatDate(d) {
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}`;
}
// Data de HOJE no fuso do navegador (YYYY-MM-DD). Não usar
// new Date().toISOString().slice(0, 10): isso é a data em UTC, que no
// Brasil vira o dia seguinte a partir das 21h.
export function todayLocal() {
  return localDateString(new Date());
}

export function localDateString(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
