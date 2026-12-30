import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../environments/environment';
import { AuthService } from './auth.service';
import { KIOSK_LOCK_STORAGE, KioskLockStore } from './kiosk-lock.store';
import { isInternalPath, NOTIFICATIONS_POLL_MS, NotificationsService } from './notifications.service';

const API = environment.apiBaseUrl;
const COUNT_URL = `${API}/notifications/unread-count`;

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
}

describe('NotificationsService', () => {
  const authenticated = signal(true);
  const userId = signal('u1');
  let http: HttpTestingController;

  function create(): NotificationsService {
    const service = TestBed.inject(NotificationsService);
    http = TestBed.inject(HttpTestingController);
    return service;
  }

  beforeEach(() => {
    authenticated.set(true);
    userId.set('u1');
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: KIOSK_LOCK_STORAGE, useValue: null },
        {
          provide: AuthService,
          useValue: {
            isAuthenticated: authenticated,
            session: computed(() => (authenticated() ? { uid: userId() } : null)),
          },
        },
      ],
    });
  });

  afterEach(() => http.verify());

  it('al iniciar con sesión pide el contador de no leídos', async () => {
    const service = create();

    http.expectOne(COUNT_URL).flush({ ok: true, data: { unread: 3 } });
    await settle();

    expect(service.unread()).toBe(3);
  });

  it('sin sesión no llama a la API y deja el contador en 0', async () => {
    authenticated.set(false);
    const service = create();
    service.unread.set(2);

    await service.refresh();

    http.expectNone(COUNT_URL);
    expect(service.unread()).toBe(0);
  });

  it.each([
    ['sin kiosko abierto', false, 1],
    ['en un equipo que está de kiosko', true, 0],
  ])('%s, la revisión periódica solo pide si hace falta', async (_name, locked, expected) => {
    vi.useFakeTimers();

    try {
      create();
      http.expectOne(COUNT_URL).flush({ ok: true, data: { unread: 0 } });

      if (locked) {
        TestBed.inject(KioskLockStore).lock();
      }

      await vi.advanceTimersByTimeAsync(NOTIFICATIONS_POLL_MS);

      const requests = http.match(COUNT_URL);
      expect(requests.length).toBe(expected);
      requests.forEach((request) => request.flush({ ok: true, data: { unread: 0 } }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('si el contador falla conserva el último valor', async () => {
    const service = create();
    service.unread.set(5);

    http.expectOne(COUNT_URL).flush('x', { status: 500, statusText: 'Error' });
    await settle();

    expect(service.unread()).toBe(5);
  });

  it('descarta el contador si mientras tanto entró otra persona', async () => {
    const service = create();
    const pending = http.expectOne(COUNT_URL);

    userId.set('u2');
    pending.flush({ ok: true, data: { unread: 9 } });
    await settle();

    expect(service.unread()).toBe(0);
  });

  it('lista con los parámetros en la query y actualiza el contador', async () => {
    const service = create();
    http.expectOne(COUNT_URL).flush({ ok: true, data: { unread: 0 } });

    const pending = service.list({ unreadOnly: true, limit: 10, offset: 20 });
    http
      .expectOne(`${API}/notifications?unreadOnly=true&limit=10&offset=20`)
      .flush({ ok: true, data: { rows: [], total: 0, unread: 7 } });

    await expect(pending).resolves.toEqual({ rows: [], total: 0, unread: 7 });
    expect(service.unread()).toBe(7);
  });

  it('marcar uno como leído baja el contador sin pasar de 0', async () => {
    const service = create();
    http.expectOne(COUNT_URL).flush({ ok: true, data: { unread: 0 } });
    await settle();

    const pending = service.markRead('abc');
    const request = http.expectOne(`${API}/notifications/abc/read`);
    expect(request.request.method).toBe('POST');
    request.flush({ ok: true, data: { id: 'abc', readAt: '2026-12-02T10:00:00.000Z' } });
    await pending;

    expect(service.unread()).toBe(0);
  });

  it('marcar todo deja el contador en 0', async () => {
    const service = create();
    http.expectOne(COUNT_URL).flush({ ok: true, data: { unread: 4 } });
    await settle();

    const pending = service.markAllRead();
    http.expectOne(`${API}/notifications/read-all`).flush({ ok: true, data: { updated: 4 } });
    await pending;

    expect(service.unread()).toBe(0);
  });

  it('falla con el mensaje de la API si responde ok: false', async () => {
    const service = create();
    http.expectOne(COUNT_URL).flush({ ok: true, data: { unread: 0 } });

    const pending = service.markAllRead();
    http
      .expectOne(`${API}/notifications/read-all`)
      .flush({ ok: false, error: { code: 'X', message: 'No se pudo' } });

    await expect(pending).rejects.toThrow('No se pudo');
  });
});

describe('isInternalPath', () => {
  it.each([
    ['/admin/attendance', true],
    ['/notifications?x=1', true],
    ['//evil.example', false],
    ['https://evil.example', false],
    ['/\\evil.example', false],
    [null, false],
  ])('%s → %s', (path, expected) => {
    expect(isInternalPath(path)).toBe(expected);
  });
});
