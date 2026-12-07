// Diálogos do próprio sistema, no lugar de alert/confirm/prompt nativos
// (que destoam do visual e são bloqueados em alguns navegadores
// embutidos). Funcionam de qualquer lugar — componente ou utilitário — e
// devolvem uma Promise:
//
//   showAlert('Erro ao salvar: ...')                      -> Promise<void>
//   if (!(await showConfirm('Excluir?'))) return;         -> Promise<boolean>
//   const nome = await showPrompt('Novo nome:', 'atual'); -> Promise<string|null>
//
// Quem desenha é o <DialogHost /> montado em main.jsx.

let listener = null;
const queue = [];
let nextId = 1;

function enqueue(dialog) {
  return new Promise(resolve => {
    const item = { id: nextId++, ...dialog, resolve };
    if (listener) listener(item);
    else queue.push(item);
  });
}

export function subscribeDialogs(fn) {
  listener = fn;
  while (queue.length) fn(queue.shift());
  return () => { if (listener === fn) listener = null; };
}

export function showAlert(message, options = {}) {
  return enqueue({ kind: 'alert', message: String(message ?? ''), title: options.title, variant: options.variant });
}

export function showConfirm(message, options = {}) {
  return enqueue({
    kind: 'confirm',
    message: String(message ?? ''),
    title: options.title,
    confirmLabel: options.confirmLabel || 'Confirmar',
    cancelLabel: options.cancelLabel || 'Cancelar',
    danger: Boolean(options.danger),
  });
}

export function showPrompt(message, defaultValue = '', options = {}) {
  return enqueue({
    kind: 'prompt',
    message: String(message ?? ''),
    defaultValue: defaultValue ?? '',
    title: options.title,
    placeholder: options.placeholder,
    inputType: options.inputType || 'text',
    confirmLabel: options.confirmLabel || 'OK',
  });
}
