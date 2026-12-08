// Id de uma seção do manual a partir do título (usado nos links #m-...).
export function slugify(text) {
  return 'm-' + text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}
