import { Toaster, toast } from 'sonner';

// Avisos rápidos (sonner). Mantém a mesma API de antes:
//   const showToast = useToast();
//   showToast('Salvo');
//   showToast('Excluído', { actionLabel: 'Desfazer', onAction: () => ..., duration, variant: 'error' })
function showToast(message, options = {}) {
  const { actionLabel, onAction, duration, variant } = options;
  const opts = {
    duration: duration ?? (actionLabel ? 6000 : 2800),
    action: actionLabel ? { label: actionLabel, onClick: () => onAction?.() } : undefined,
  };
  return variant === 'error' ? toast.error(message, opts) : toast.success(message, opts);
}

export function ToastProvider({ children }) {
  return (
    <>
      {children}
      <Toaster position="bottom-right" richColors closeButton toastOptions={{ style: { fontFamily: 'var(--font)' } }} />
    </>
  );
}

export function useToast() {
  return showToast;
}
