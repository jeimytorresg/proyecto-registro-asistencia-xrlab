import { deviceErrorQuerySchema, deviceErrorSchema } from './device-errors.schemas';

const validReport = {
  context: 'CAMERA_START',
  errorName: 'NotFoundError',
  errorMessage: 'Requested device not found',
  occurredAt: '2026-12-02T15:00:00.000-05:00',
  client: {
    userAgent: 'Mozilla/5.0',
    secureContext: true,
    standalone: false,
    hasMediaDevices: true,
    hasBarcodeDetector: false,
    inAppBrowser: false,
    permissionState: 'prompt',
    cameraCount: 0,
    videoSettings: { width: 1280, height: 720, facingMode: 'environment' },
  },
};

const withClient = (client: Record<string, unknown>) => ({ ...validReport, client: { ...validReport.client, ...client } });

describe('deviceErrorSchema', () => {
  it('acepta un reporte válido', () => {
    expect(deviceErrorSchema.safeParse(validReport).success).toBe(true);
  });

  it('rechaza campos extra y contextos desconocidos', () => {
    expect(deviceErrorSchema.safeParse({ ...validReport, extra: 1 }).success).toBe(false);
    expect(deviceErrorSchema.safeParse(withClient({ foo: 'x' })).success).toBe(false);
    expect(deviceErrorSchema.safeParse({ ...validReport, context: 'OTHER' }).success).toBe(false);
  });

  it('acota los tamaños', () => {
    expect(deviceErrorSchema.safeParse({ ...validReport, errorName: 'x'.repeat(101) }).success).toBe(false);
    expect(deviceErrorSchema.safeParse({ ...validReport, errorMessage: 'x'.repeat(1001) }).success).toBe(false);
    expect(deviceErrorSchema.safeParse(withClient({ userAgent: 'x'.repeat(501) })).success).toBe(false);
    expect(deviceErrorSchema.safeParse(withClient({ cameraCount: 21 })).success).toBe(false);
  });

  it('exige una fecha ISO con zona', () => {
    expect(deviceErrorSchema.safeParse({ ...validReport, occurredAt: 'ayer' }).success).toBe(false);
  });
});

describe('deviceErrorQuerySchema', () => {
  it('convierte la paginación, limita a 100 y valida fechas', () => {
    expect(deviceErrorQuerySchema.parse({ limit: '20', offset: '40' })).toEqual({ limit: 20, offset: 40 });
    expect(deviceErrorQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(deviceErrorQuerySchema.safeParse({ dateFrom: '02/12/2026' }).success).toBe(false);
  });
});
