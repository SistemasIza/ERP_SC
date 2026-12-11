// Utilidades de texto basadas en grapheme clusters (caracteres visibles).
// String.length cuenta unidades UTF-16, así que emojis como 👨‍💻 (ZWJ) o
// banderas cuentan como varios caracteres aunque se ven como uno.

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
