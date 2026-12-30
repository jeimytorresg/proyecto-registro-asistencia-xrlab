import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { of } from 'rxjs';
import { ApiRequestError } from '../../../core/http/api-errors';
import type { QrBatchResponse } from '../../../core/models/kiosk.models';
import { AuthService } from '../../../core/services/auth.service';
import { KioskLockStore } from '../../../core/services/kiosk-lock.store';
import { KioskService } from '../../../core/services/kiosk.service';
import { KioskUnlock } from '../../components/kiosk-unlock-dialog/kiosk-unlock-dialog';
import { KioskHome } from './kiosk-home';

vi.mock('qrcode', () => ({ toDataURL: () => Promise.resolve('data:image/png;base64,') }));

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const NOON = new Date(2026, 11, 21, 12, 0, 0);
const LATE_NIGHT = new Date(2026, 11, 21, 23, 0, 0);
const SESSION = {
  id: 'ks-1',
  status: 'ACTIVE' as const,
  openedAt: NOON.toISOString(),
  closedAt: null,
  kiosk: { id: 'k-1', code: 'XR-KIOSK-01', name: 'Entrada', location: 'Lab', active: true },
};

interface Deferred<Value> {
  promise: Promise<Value>;
  resolve: (value: Value) => void;
  reject: (reason: Error) => void;
}

function deferred<Value>(): Deferred<Value> {
  let settle: Omit<Deferred<Value>, 'promise'> | undefined;
  const promise = new Promise<Value>((resolve, reject) => {
    settle = { resolve, reject };
  });

  return { promise, resolve: (value) => settle?.resolve(value), reject: (reason) => settle?.reject(reason) };
}

function freshBatch(): QrBatchResponse {
  const firstSeq = Math.floor(Date.now() / 10_000);

  return {
    kioskSessionId: 'ks-1',
    kioskCode: 'XR-KIOSK-01',
    serverNow: new Date().toISOString(),
    rotateEverySeconds: 10,
    ttlSeconds: 30,
    tokens: Array.from({ length: 7 }, (_unused, index) => {
      const startsAt = (firstSeq + index) * 10_000;

      return {
        seq: firstSeq + index,
        jti: `jti-${firstSeq + index}`,
        token: `token-${firstSeq + index}`,
        validFrom: new Date(startsAt).toISOString(),
        expiresAt: new Date(startsAt + 30_000).toISOString(),
      };
    }),
  };
}

describe('KioskHome', () => {
  const getQrBatch = vi.fn();
  const isAuthenticated = vi.fn();
  const openSession = vi.fn();
  const lock = vi.fn();
  let fixture: ComponentFixture<KioskHome>;

  function mountAt(now: Date): KioskHome {
    vi.useFakeTimers({ now });
    TestBed.configureTestingModule({
      imports: [KioskHome],
      providers: [
        {
          provide: KioskService,
          useValue: {
            listActiveKiosks: vi.fn().mockResolvedValue([]),
            openSession,
            closeSession: vi.fn().mockResolvedValue({ session: SESSION }),
            getQrBatch,
          },
        },
        { provide: AuthService, useValue: { isAuthenticated } },
        { provide: KioskLockStore, useValue: { isLocked: () => false, lock, unlock: vi.fn() } },
        { provide: KioskUnlock, useValue: { ask: vi.fn().mockResolvedValue(true) } },
        { provide: Router, useValue: { navigateByUrl: vi.fn(), events: of() } },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({ codigo: 'XR-KIOSK-01' })) } },
      ],
    });
    TestBed.overrideComponent(KioskHome, { set: { template: '', imports: [] } });
    fixture = TestBed.createComponent(KioskHome);

    return fixture.componentInstance;
  }

  async function openKioskAt(now: Date): Promise<KioskHome> {
    const kiosk = mountAt(now);
    await kiosk.openKiosk('XR-KIOSK-01');

    return kiosk;
  }

  beforeEach(() => {
    getQrBatch.mockReset();
    getQrBatch.mockImplementation(async () => freshBatch());
    openSession.mockReset();
    openSession.mockResolvedValue({ session: SESSION, reused: false });
    lock.mockReset();
    isAuthenticated.mockReset();
    isAuthenticated.mockReturnValue(true);
  });

  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
  });

  it('si pedir el QR falla, espera cada vez más en lugar de repetir sin pausa', async () => {
    await openKioskAt(NOON);
    getQrBatch.mockClear();
    getQrBatch.mockRejectedValue(new ApiRequestError('Demasiadas solicitudes', 'RATE_LIMITED', 429));

    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS);

    expect(getQrBatch.mock.calls.length).toBeGreaterThan(5);
    expect(getQrBatch.mock.calls.length).toBeLessThanOrEqual(30);
  });

  it('se recupera solo cuando el servidor vuelve', async () => {
    const kiosk = await openKioskAt(NOON);
    getQrBatch.mockRejectedValue(new ApiRequestError('Sin conexión', null, 0));
    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS);
    expect(kiosk.currentToken()).toBeNull();

    getQrBatch.mockImplementation(async () => freshBatch());
    await vi.advanceTimersByTimeAsync(MINUTE_MS);

    expect(kiosk.currentToken()).not.toBeNull();
    expect(kiosk.error()).toBeNull();
  });

  it.each(['KIOSK_SESSION_INACTIVE', 'KIOSK_SESSION_NOT_FOUND', 'KIOSK_INACTIVE'])(
    'deja de pedir y vuelve al inicio cuando la API responde %s',
    async (code) => {
      const kiosk = await openKioskAt(NOON);
      getQrBatch.mockClear();
      getQrBatch.mockRejectedValue(new ApiRequestError('La sesión de kiosko no está activa.', code, 400));

      await vi.advanceTimersByTimeAsync(HOUR_MS);

      expect(getQrBatch).toHaveBeenCalledTimes(1);
      expect(kiosk.session()).toBeNull();
      expect(kiosk.error()).toContain('no está activa');
    },
  );

  it('deja de pedir cuando se perdió la sesión de quien lo abrió', async () => {
    const kiosk = await openKioskAt(NOON);
    getQrBatch.mockClear();
    getQrBatch.mockRejectedValue(new ApiRequestError('Tu sesión expiró.', null, 0));
    isAuthenticated.mockReturnValue(false);

    await vi.advanceTimersByTimeAsync(HOUR_MS);

    expect(getQrBatch).toHaveBeenCalledTimes(1);
    expect(kiosk.session()).toBeNull();
  });

  it('si salió de la pantalla mientras se abría, no bloquea el equipo ni pide QR', async () => {
    const opened = deferred<{ session: typeof SESSION; reused: boolean }>();
    openSession.mockReturnValue(opened.promise);
    const opening = mountAt(NOON).openKiosk('XR-KIOSK-01');

    fixture.destroy();
    opened.resolve({ session: SESSION, reused: false });
    await opening;
    await vi.advanceTimersByTimeAsync(HOUR_MS);

    expect(lock).not.toHaveBeenCalled();
    expect(getQrBatch).not.toHaveBeenCalled();
  });

  it('si salió mientras llegaba el primer QR, no sigue pidiendo más', async () => {
    const firstBatch = deferred<QrBatchResponse>();
    getQrBatch.mockReturnValueOnce(firstBatch.promise);
    const opening = mountAt(NOON).openKiosk('XR-KIOSK-01');
    await vi.advanceTimersByTimeAsync(0);

    fixture.destroy();
    firstBatch.resolve(freshBatch());
    await opening;
    await vi.advanceTimersByTimeAsync(HOUR_MS);

    expect(getQrBatch).toHaveBeenCalledTimes(1);
  });

  it('al reabrir no espera el pedido colgado de la sesión anterior', async () => {
    const kiosk = await openKioskAt(NOON);
    getQrBatch.mockReturnValueOnce(new Promise(() => undefined));
    void kiosk.refreshBatch();
    await kiosk.closeKiosk();

    openSession.mockResolvedValue({ session: { ...SESSION, id: 'ks-2' }, reused: false });
    await kiosk.openKiosk('XR-KIOSK-01');

    expect(getQrBatch).toHaveBeenLastCalledWith('ks-2');
    expect(kiosk.currentToken()).not.toBeNull();
  });

  it('un fallo que llega cuando ya está en pausa no deja el error a la vista toda la noche', async () => {
    const kiosk = await openKioskAt(LATE_NIGHT);
    const late = deferred<QrBatchResponse>();
    getQrBatch.mockReturnValue(late.promise);
    await vi.advanceTimersByTimeAsync(16 * MINUTE_MS);
    expect(kiosk.isPaused()).toBe(true);

    late.reject(new ApiRequestError('Sin conexión', null, 0));
    await vi.advanceTimersByTimeAsync(MINUTE_MS);

    expect(kiosk.error()).toBeNull();
  });

  it('en horario del laboratorio pide un lote por minuto como mucho', async () => {
    await openKioskAt(NOON);
    getQrBatch.mockClear();

    await vi.advanceTimersByTimeAsync(HOUR_MS);

    expect(getQrBatch.mock.calls.length).toBeLessThanOrEqual(90);
  });

  it('de noche muestra el QR 15 minutos y luego se pausa', async () => {
    const kiosk = await openKioskAt(LATE_NIGHT);
    expect(kiosk.isPaused()).toBe(false);

    await vi.advanceTimersByTimeAsync(16 * MINUTE_MS);
    getQrBatch.mockClear();
    await vi.advanceTimersByTimeAsync(8 * HOUR_MS);

    expect(kiosk.isPaused()).toBe(true);
    expect(kiosk.currentToken()).toBeNull();
    expect(getQrBatch).not.toHaveBeenCalled();
  });

  it('en pausa, el botón vuelve a mostrar el QR', async () => {
    const kiosk = await openKioskAt(LATE_NIGHT);
    await vi.advanceTimersByTimeAsync(16 * MINUTE_MS);

    await kiosk.refreshBatch();

    expect(kiosk.isPaused()).toBe(false);
    expect(kiosk.currentToken()).not.toBeNull();
  });

  it('sale solo de la pausa cuando abre el laboratorio', async () => {
    const kiosk = await openKioskAt(LATE_NIGHT);

    await vi.advanceTimersByTimeAsync(9 * HOUR_MS + 31 * MINUTE_MS);

    expect(kiosk.isPaused()).toBe(false);
    expect(kiosk.currentToken()).not.toBeNull();
  });
});
