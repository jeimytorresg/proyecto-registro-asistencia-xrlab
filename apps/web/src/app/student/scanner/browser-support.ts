import { collectDeviceInfo, type DeviceEnvironment } from '../../core/device/device-info';

export type ScannerSupportIssue = 'INSECURE_CONTEXT' | 'NO_CAMERA_API' | null;

export interface ScannerSupport {
  /** Se puede intentar abrir la cámara (aunque el navegador dentro de otra app quizá la bloquee). */
  canUseCamera: boolean;
  issue: ScannerSupportIssue;
  inAppBrowser: boolean;
  hasBarcodeDetector: boolean;
  isIOS: boolean;
  /** Aviso para mostrar antes de abrir la cámara, o `null` si no hace falta. */
  warning: string | null;
}

const IOS = /iPhone|iPad|iPod/i;

/** Qué puede hacer este navegador con la cámara, sin pedir permisos todavía. */
export function detectScannerSupport(env: DeviceEnvironment): ScannerSupport {
  const info = collectDeviceInfo(env);
  const isIOS = IOS.test(info.userAgent);
  const issue: ScannerSupportIssue = !info.secureContext
    ? 'INSECURE_CONTEXT'
    : !info.hasMediaDevices
      ? 'NO_CAMERA_API'
      : null;

  return {
    canUseCamera: issue === null,
    issue,
    inAppBrowser: info.inAppBrowser,
    hasBarcodeDetector: info.hasBarcodeDetector,
    isIOS,
    warning: supportWarning(issue, info.inAppBrowser),
  };
}

function supportWarning(issue: ScannerSupportIssue, inAppBrowser: boolean): string | null {
  if (inAppBrowser) {
    return 'Abriste XRLAB dentro de otra app (WhatsApp, Instagram…), que suele bloquear la cámara. Ábrelo en Chrome o Safari, o usa «Leer desde una foto».';
  }

  if (issue === 'INSECURE_CONTEXT') {
    return 'La página no se abrió de forma segura (https://) y el navegador no permite usar la cámara.';
  }

  if (issue === 'NO_CAMERA_API') {
    return 'Este navegador no permite usar la cámara. Abre XRLAB en Chrome o Safari, o usa «Leer desde una foto».';
  }

  return null;
}
