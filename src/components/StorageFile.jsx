import { useSignedUrl, getSignedUrl } from '../utils/storage';

// <img> e <a> para arquivos do bucket privado: trocam a URL guardada no
// banco por uma URL assinada antes de exibir/abrir.

export function StorageImage({ src, alt = '', ...props }) {
  const url = useSignedUrl(src);
  if (!url) return <span className={(props.className || '') + ' storage-image-loading'} />;
  return <img src={url} alt={alt} {...props} />;
}

export function StorageLink({ href, children, onClick, ...props }) {
  const url = useSignedUrl(href);
  async function handleClick(e) {
    onClick?.(e);
    if (e.defaultPrevented) return;
    if (!url) {
      // URL assinada ainda chegando: abre assim que estiver pronta.
      e.preventDefault();
      const fresh = await getSignedUrl(href);
      if (fresh) window.open(fresh, '_blank', 'noopener');
    }
  }
  return (
    <a href={url || '#'} target="_blank" rel="noreferrer" onClick={handleClick} {...props}>
      {children}
    </a>
  );
}
