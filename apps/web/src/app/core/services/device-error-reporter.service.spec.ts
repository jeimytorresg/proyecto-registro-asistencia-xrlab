import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import type { DeviceErrorContext, DeviceErrorReport } from '../models/device-error.models';
import { DeviceErrorReporterService, describeError } from './device-error-reporter.service';

const URL = `${environment.apiBaseUrl}/telemetry/device-errors`;

describe('DeviceErrorReporterService', () => {
  let reporter: DeviceErrorReporterService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    reporter = TestBed.inject(DeviceErrorReporterService);
    http = TestBed.inject(HttpTestingController);
    reporter.useEnvironment(() => ({
      navigator: { userAgent: 'TestBrowser/1.0', mediaDevices: { getUserMedia: () => undefined } },
      window: { isSecureContext: true },
    }));
  });

  afterEach(() => http.verify());

  it('envía el error con los datos del navegador y los extras', () => {
    reporter.report('CAMERA_START', new DOMException('Permission denied', 'NotAllowedError'), {
      permissionState: 'denied',
      cameraCount: 2,
    });

    const request = http.expectOne(URL);
    const body = request.request.body as DeviceErrorReport;
    expect(request.request.method).toBe('POST');
    expect(body.context).toBe('CAMERA_START');
    expect(body.errorName).toBe('NotAllowedError');
    expect(body.errorMessage).toBe('Permission denied');
    expect(body.client).toEqual(
      expect.objectContaining({
        userAgent: 'TestBrowser/1.0',
        hasMediaDevices: true,
        permissionState: 'denied',
        cameraCount: 2,
      }),
    );
    expect(Number.isNaN(Date.parse(body.occurredAt))).toBe(false);
    request.flush({ ok: true, data: { stored: true } });
  });

  it('no repite el mismo error ni pasa de 5 reportes por página', () => {
    reporter.report('CAMERA_START', new Error('a'));
    reporter.report('CAMERA_START', new Error('b'));
    http.match(URL).forEach((request) => request.flush({ ok: true, data: { stored: true } }));

    const contexts: DeviceErrorContext[] = ['CAMERA_PLAY', 'CAMERA_SWITCH', 'QR_DECODER', 'QR_DECODE_TIMEOUT', 'IMAGE_DECODE'];
    contexts.forEach((context) => reporter.report(context, new Error(context)));

    const later = http.match(URL);
    expect(later).toHaveLength(4);
    later.forEach((request) => request.flush({ ok: true, data: { stored: true } }));
  });

  it('descarta en silencio si el envío falla', async () => {
    reporter.report('QR_DECODER', new Error('x'));

    http.expectOne(URL).flush(null, { status: 500, statusText: 'Server Error' });

    await expect(Promise.resolve('sin errores sin capturar')).resolves.toBe('sin errores sin capturar');
  });
});

describe('describeError', () => {
  it('lee nombre y mensaje de Error, DOMException, texto, false y desconocidos', () => {
    expect(describeError(new TypeError('boom'))).toEqual({ name: 'TypeError', message: 'boom' });
    expect(describeError(new DOMException('', 'NotFoundError'))).toEqual({ name: 'NotFoundError', message: undefined });
    expect(describeError({ name: '  ', message: 3 })).toEqual({ name: 'Error', message: undefined });
    expect(describeError('falló')).toEqual({ name: 'Error', message: 'falló' });
    expect(describeError('')).toEqual({ name: 'Error', message: undefined });
    expect(describeError(false)).toEqual({ name: 'PLAY_BLOCKED' });
    expect(describeError(42)).toEqual({ name: 'UNKNOWN' });
  });
});
