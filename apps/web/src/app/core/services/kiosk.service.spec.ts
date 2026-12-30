import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApiRequestError } from '../http/api-errors';
import { apiUrl } from '../http/api-url';
import { KioskService, QR_REQUEST_TIMEOUT_MS } from './kiosk.service';

describe('KioskService.getQrBatch', () => {
  let http: HttpTestingController;
  let service: KioskService;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(KioskService);
  });

  afterEach(() => vi.useRealTimers());

  it('espera lo suficiente para que el servidor despierte', async () => {
    const batch = service.getQrBatch('ks-1');
    await vi.advanceTimersByTimeAsync(QR_REQUEST_TIMEOUT_MS - 1_000);
    http.expectOne(apiUrl('/kiosk/qr/batch')).flush({ ok: true, data: { kioskSessionId: 'ks-1' } });

    await expect(batch).resolves.toEqual({ kioskSessionId: 'ks-1' });
  });

  it('cancela una petición que nunca responde', async () => {
    const batch = expect(service.getQrBatch('ks-1')).rejects.toBeInstanceOf(ApiRequestError);
    const pending = http.expectOne(apiUrl('/kiosk/qr/batch'));

    await vi.advanceTimersByTimeAsync(QR_REQUEST_TIMEOUT_MS);

    await batch;
    expect(pending.cancelled).toBe(true);
  });
});
