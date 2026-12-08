// Abre a central de ajuda num assunto, de qualquer lugar do app:
//   openHelp('cronograma')
export function openHelp(topic = 'inicio') {
  window.dispatchEvent(new CustomEvent('gp:help', { detail: topic }));
}

export function startTourFromAnywhere(kind = 'geral') {
  window.dispatchEvent(new CustomEvent('gp:tour', { detail: kind }));
}
