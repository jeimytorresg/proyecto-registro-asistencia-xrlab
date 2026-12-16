import type { DeviceEnvironment } from '../../core/device/device-info';
import { detectScannerSupport } from './browser-support';

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

function env(userAgent: string, secure = true, camera = true): DeviceEnvironment {
  return {
    navigator: { userAgent, mediaDevices: camera ? { getUserMedia: () => undefined } : undefined },
    window: { isSecureContext: secure },
  };
}

describe('detectScannerSupport', () => {
  it('permite la cámara en un navegador normal y seguro', () => {
    const support = detectScannerSupport(env(ANDROID_UA));

    expect(support).toEqual(
      expect.objectContaining({
        canUseCamera: true,
        issue: null,
        isIOS: false,
        inAppBrowser: false,
        warning: null,
      }),
    );
  });

  it('reconoce iOS', () => {
    expect(detectScannerSupport(env(IPHONE_UA)).isIOS).toBe(true);
  });

  it('bloquea la cámara fuera de https', () => {
    const support = detectScannerSupport(env(ANDROID_UA, false));

    expect(support.canUseCamera).toBe(false);
    expect(support.issue).toBe('INSECURE_CONTEXT');
    expect(support.warning).toContain('https://');
  });

  it('avisa cuando el navegador no tiene API de cámara', () => {
    const support = detectScannerSupport(env(ANDROID_UA, true, false));

    expect(support.issue).toBe('NO_CAMERA_API');
    expect(support.warning).toContain('Leer desde una foto');
  });

  it('avisa del navegador de WhatsApp/Instagram sin impedir intentar la cámara', () => {
    const support = detectScannerSupport(env(`${IPHONE_UA} Instagram 340.0`));

    expect(support.canUseCamera).toBe(true);
    expect(support.inAppBrowser).toBe(true);
    expect(support.warning).toContain('dentro de otra app');
  });
});
