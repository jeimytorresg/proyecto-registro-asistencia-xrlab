import { browserEnvironment, collectDeviceInfo, type DeviceEnvironment, isInAppBrowser } from './device-info';

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

function env(
  overrides: Partial<DeviceEnvironment['navigator']> = {},
  win: Partial<DeviceEnvironment['window']> = {},
): DeviceEnvironment {
  return {
    navigator: { userAgent: IPHONE_UA, language: 'es-EC', platform: 'iPhone', ...overrides },
    window: { isSecureContext: true, ...win },
  };
}

describe('device-info', () => {
  it('reconoce navegadores dentro de otras apps', () => {
    expect(isInAppBrowser(`${IPHONE_UA} Instagram 340.0`)).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; SM-A546E; wv) Chrome/131')).toBe(true);
    expect(isInAppBrowser(IPHONE_UA)).toBe(false);
  });

  it('describe un navegador con cámara y lector nativo', () => {
    const info = collectDeviceInfo(
      env({ mediaDevices: { getUserMedia: () => undefined } }, { BarcodeDetector: class {} }),
    );

    expect(info).toEqual(
      expect.objectContaining({
        userAgent: IPHONE_UA,
        platform: 'iPhone',
        language: 'es-EC',
        secureContext: true,
        standalone: false,
        hasMediaDevices: true,
        hasBarcodeDetector: true,
        inAppBrowser: false,
      }),
    );
  });

  it('describe un navegador sin cámara, instalado como app y con datos faltantes', () => {
    const info = collectDeviceInfo(
      env({ platform: '', language: undefined, standalone: true }, { isSecureContext: false }),
    );

    expect(info.hasMediaDevices).toBe(false);
    expect(info.hasBarcodeDetector).toBe(false);
    expect(info.standalone).toBe(true);
    expect(info.secureContext).toBe(false);
    expect(info.platform).toBeUndefined();
    expect(info.language).toBeUndefined();
  });

  it('detecta el modo standalone por media query y recorta el user agent', () => {
    const info = collectDeviceInfo(env({ userAgent: 'x'.repeat(800) }, { matchMedia: () => ({ matches: true }) }));

    expect(info.standalone).toBe(true);
    expect(info.userAgent).toHaveLength(500);
  });

  it('browserEnvironment usa el navigator y window reales', () => {
    const real = browserEnvironment();

    expect(real.navigator.userAgent).toBe(navigator.userAgent);
    expect(real.window).toBe(window);
    expect(typeof collectDeviceInfo(real).secureContext).toBe('boolean');
  });
});
