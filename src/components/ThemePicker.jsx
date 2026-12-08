import { useState } from 'react';
import { getThemePref, setThemePref } from '../utils/theme';
import { useToast } from './Toast';

const OPTIONS = [
  { value: 'claro', label: 'Claro', hint: 'Fundo claro, o padrão' },
  { value: 'escuro', label: 'Escuro', hint: 'Descansa a vista à noite' },
  { value: 'sistema', label: 'Automático', hint: 'Segue o modo do aparelho' },
];

// Escolha do modo de visualização, com uma miniatura de cada tema.
export default function ThemePicker() {
  const [pref, setPref] = useState(getThemePref);
  const showToast = useToast();

  function choose(value) {
    setPref(value);
    setThemePref(value);
    showToast(value === 'sistema' ? 'Tema automático: segue o aparelho' : `Modo ${value} ativado`);
  }

  return (
    <div className="theme-picker" role="radiogroup" aria-label="Modo de visualização">
      {OPTIONS.map(o => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={pref === o.value}
          className={'theme-option' + (pref === o.value ? ' selected' : '')}
          onClick={() => choose(o.value)}
        >
          <span className={'theme-thumb theme-thumb-' + o.value} aria-hidden="true">
            <span className="tt-side" />
            <span className="tt-main"><span className="tt-bar" /><span className="tt-bar short" /><span className="tt-card" /></span>
          </span>
          <span className="theme-option-label">{o.label}</span>
          <span className="theme-option-hint">{o.hint}</span>
        </button>
      ))}
    </div>
  );
}
