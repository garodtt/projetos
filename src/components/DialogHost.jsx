import { useState, useEffect, useRef } from 'react';
import { subscribeDialogs } from '../utils/dialog';

// Desenha os diálogos pedidos por showAlert/showConfirm/showPrompt, um de
// cada vez, na ordem em que foram pedidos.
export default function DialogHost() {
  const [items, setItems] = useState([]);
  const [value, setValue] = useState('');
  const inputRef = useRef(null);
  const okRef = useRef(null);
  const current = items[0];

  useEffect(() => subscribeDialogs(item => setItems(prev => [...prev, item])), []);

  useEffect(() => {
    if (!current) return;
    if (current.kind === 'prompt') {
      setValue(current.defaultValue);
      setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select(); }, 0);
    } else {
      setTimeout(() => okRef.current?.focus(), 0);
    }
  }, [current]);

  function close(result) {
    if (!current) return;
    current.resolve(result);
    setItems(prev => prev.slice(1));
  }

  function handleOk() {
    if (current.kind === 'prompt') close(value);
    else if (current.kind === 'confirm') close(true);
    else close(undefined);
  }

  function handleCancel() {
    if (current.kind === 'prompt') close(null);
    else if (current.kind === 'confirm') close(false);
    else close(undefined);
  }

  function handleKeyDown(e) {
    // Não deixa Esc/Enter vazarem pros atalhos do modal que está por baixo.
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); handleCancel(); }
    if (e.key === 'Enter' && (current.kind !== 'prompt' || e.target === inputRef.current)) {
      e.preventDefault(); e.stopPropagation(); handleOk();
    }
  }

  if (!current) return null;

  const title = current.title || (current.kind === 'confirm' ? 'Confirmar' : current.kind === 'prompt' ? 'Informe' : 'Aviso');

  return (
    <div className="overlay dialog-overlay" onKeyDownCapture={handleKeyDown}>
      <div className="modal dialog-modal" role={current.kind === 'alert' ? 'alertdialog' : 'dialog'} aria-modal="true" aria-label={title}>
        <h3>{title}</h3>
        <p className="dialog-message">{current.message}</p>
        {current.kind === 'prompt' && (
          <input
            ref={inputRef}
            type={current.inputType}
            value={value}
            placeholder={current.placeholder}
            onChange={e => setValue(e.target.value)}
          />
        )}
        <div className="actions">
          {current.kind !== 'alert' && (
            <button type="button" className="secondary" onClick={handleCancel}>{current.cancelLabel || 'Cancelar'}</button>
          )}
          <button
            ref={okRef}
            type="button"
            className={current.danger ? 'danger' : 'primary'}
            onClick={handleOk}
          >
            {current.kind === 'alert' ? 'OK' : current.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
