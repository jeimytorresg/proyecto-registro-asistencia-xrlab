import type { DeviceClientInfo } from '../models/device-error.models';

const MAX_UA_LENGTH = 500;
const MAX_SHORT_LENGTH = 100;

/** Navegadores dentro de otras apps (WhatsApp, Instagram, Facebook, WebView de Android): suelen bloquear la cámara. */
const IN_APP_BROWSER = /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|Twitter|TikTok|; wv\)/i;

/** Lo mínimo de `navigator` y `window` que se lee: así la función se prueba sin un navegador real. */
export interface DeviceEnvironment {
  navigator: {
    userAgent: string;
    language?: string;
    platform?: string;
    mediaDevices?: { getUserMedia?: unknown };
    standalone?: boolean;
  };
  window: {
    isSecureContext: boolean;
    matchMedia?: (query: string) => { matches: boolean };
    BarcodeDetector?: unknown;
  };
}

export function isInAppBrowser(userAgent: string): boolean {
  return IN_APP_BROWSER.test(userAgent);
}

/** Datos del navegador para acompañar un reporte de error de cámara. */
export function collectDeviceInfo(env: DeviceEnvironment): DeviceClientInfo {
  const userAgent = env.navigator.userAgent ?? '';
  const standalone =
    env.navigator.standalone === true || env.window.matchMedia?.('(display-mode: standalone)').matches === true;

  return {
    userAgent: userAgent.slice(0, MAX_UA_LENGTH),
    platform: env.navigator.platform?.slice(0, MAX_SHORT_LENGTH) || undefined,
    language: env.navigator.language?.slice(0, 35) || undefined,
    timezone: currentTimezone(),
    secureContext: env.window.isSecureContext === true,
    standalone,
    hasMediaDevices: typeof env.navigator.mediaDevices?.getUserMedia === 'function',
    hasBarcodeDetector: typeof env.window.BarcodeDetector === 'function',
    inAppBrowser: isInAppBrowser(userAgent),
  };
}

/** El entorno real del navegador. */
export function browserEnvironment(): DeviceEnvironment {
  return {
    navigator: navigator as unknown as DeviceEnvironment['navigator'],
    window: window as unknown as DeviceEnvironment['window'],
  };
}

function currentTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone?.slice(0, MAX_SHORT_LENGTH);
  } catch {
    // Algunos navegadores viejos no exponen la zona horaria: el reporte se envía igual sin ese dato.
    return undefined;
  }
}
