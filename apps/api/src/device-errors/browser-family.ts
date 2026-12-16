/** Familia de navegador a partir del user agent, para agrupar los errores de cámara en el panel. */
export type BrowserFamily =
  | 'In-app (WhatsApp/Instagram/Facebook)'
  | 'Samsung Internet'
  | 'Edge'
  | 'Firefox'
  | 'Chrome iOS'
  | 'Safari iOS'
  | 'Chrome Android'
  | 'Chrome desktop'
  | 'Safari macOS'
  | 'Otro';

const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|Twitter|TikTok|; wv\)/i;

/** Las reglas van de la más específica a la más general: casi todos los user agents dicen "Safari" o "Chrome". */
const RULES: ReadonlyArray<readonly [RegExp, BrowserFamily]> = [
  [IN_APP, 'In-app (WhatsApp/Instagram/Facebook)'],
  [/SamsungBrowser/i, 'Samsung Internet'],
  [/Edg(e|A|iOS)?\//i, 'Edge'],
  [/Firefox|FxiOS/i, 'Firefox'],
  [/CriOS/i, 'Chrome iOS'],
  [/(iPhone|iPad|iPod).*Safari/i, 'Safari iOS'],
  [/Android.*Chrome/i, 'Chrome Android'],
  [/Chrome|Chromium/i, 'Chrome desktop'],
  [/Macintosh.*Safari/i, 'Safari macOS'],
];

export function browserFamily(userAgent: string | null | undefined): BrowserFamily {
  if (!userAgent) {
    return 'Otro';
  }

  return RULES.find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'Otro';
}
