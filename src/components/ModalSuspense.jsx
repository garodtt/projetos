import { Suspense } from 'react';
import Spinner from './Spinner';

// Fronteira de carregamento para janelas carregadas sob demanda (lazy):
// enquanto o código da janela chega, mostra só um modal com spinner — sem
// esconder o resto da tela.
export default function ModalSuspense({ children }) {
  return (
    <Suspense fallback={<div className="overlay"><div className="modal"><Spinner /></div></div>}>
      {children}
    </Suspense>
  );
}

export function InlineSuspense({ children }) {
  return <Suspense fallback={<div className="empty-state"><Spinner /></div>}>{children}</Suspense>;
}
