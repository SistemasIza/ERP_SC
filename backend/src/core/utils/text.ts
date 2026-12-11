// Utilidades de texto basadas en grapheme clusters (caracteres visibles).
// String.length cuenta unidades UTF-16, así que emojis como 👨‍💻 (ZWJ) o
// banderas cuentan como varios caracteres aunque se ven como uno. WhatsApp
// y la UI muestran caracteres visibles, por eso los límites de botones del
// bot deben medirse en graphemes para no cortar emojis ni texto a la mitad.

const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter('es', { granularity: 'grapheme' })
    : null;

/** Cantidad de caracteres visibles (graphemes) del string. */
export const graphemeLength = (s: string): number => {
  const text = String(s ?? '');
  if (!segmenter) return Array.from(text).length;
  return Array.from(segmenter.segment(text)).length;
};

/** Recorta el string a `max` caracteres visibles sin romper emojis. */
export const sliceGraphemes = (s: string, max: number): string => {
  const text = String(s ?? '');
  if (!segmenter) return Array.from(text).slice(0, max).join('');
  return Array.from(segmenter.segment(text))
    .slice(0, max)
    .map((g) => g.segment)
    .join('');
};
