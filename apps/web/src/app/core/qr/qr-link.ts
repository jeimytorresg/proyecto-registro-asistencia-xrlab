export const QR_LINK_PATH = '/registrar';

const TOKEN_PARAM = 't';

export function buildQrLink(origin: string, token: string): string {
  return `${origin}${QR_LINK_PATH}#${TOKEN_PARAM}=${encodeURIComponent(token)}`;
}

export function tokenFromFragment(fragment: string | null | undefined): string | null {
  if (!fragment) {
    return null;
  }

  const value = new URLSearchParams(fragment.replace(/^#/, '')).get(TOKEN_PARAM)?.trim();

  return value ? value : null;
}

export function extractQrToken(scanned: string): string {
  const text = scanned.trim();
  const hashIndex = text.indexOf('#');

  if (hashIndex === -1) {
    return text;
  }

  return tokenFromFragment(text.slice(hashIndex + 1)) ?? text;
}
