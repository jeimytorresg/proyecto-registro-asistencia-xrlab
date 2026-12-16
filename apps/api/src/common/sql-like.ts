/** Escapa `\`, `%` y `_` para usar un texto del usuario como literal dentro de un patrón `ILIKE '%…%'`. */
export const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

/** Patrón "contiene" ya escapado, listo para pasarlo como parámetro a `ILIKE`. */
export const containsPattern = (value: string): string => `%${escapeLike(value)}%`;
