import {
  HttpClient,
  HttpErrorResponse,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService, SessionExpiredError } from '../services/auth.service';
import { authInterceptor } from './auth.interceptor';

const API = environment.apiBaseUrl;

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

describe('authInterceptor', () => {
  let http: HttpClient;
  let controller: HttpTestingController;
  let getAccessToken: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    getAccessToken = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { getAccessToken } },
      ],
    });
    http = TestBed.inject(HttpClient);
    controller = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    controller.verify();
  });

  it('agrega el Bearer a las llamadas a la API', async () => {
    getAccessToken.mockResolvedValue('access-1');

    const pending = firstValueFrom(http.get(`${API}/admin/catalogs`));
    await flushMicrotasks();
    const req = controller.expectOne(`${API}/admin/catalogs`);
    expect(req.request.headers.get('Authorization')).toBe('Bearer access-1');
    req.flush({ ok: true });

    await expect(pending).resolves.toEqual({ ok: true });
  });

  it.each([
    '/auth/login',
    '/auth/refresh',
    '/auth/logout',
    '/auth/set-password',
    '/auth/forgot-password',
  ])('no pide token para el endpoint público %s', async (path) => {
    const pending = firstValueFrom(http.post(`${API}${path}`, {}));
    const req = controller.expectOne(`${API}${path}`);
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush({ ok: true });

    await pending;
    expect(getAccessToken).not.toHaveBeenCalled();
  });

  it('no toca peticiones fuera de la API', async () => {
    const pending = firstValueFrom(http.get('https://cdn.example.com/archivo.json'));
    const req = controller.expectOne('https://cdn.example.com/archivo.json');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush({});

    await pending;
    expect(getAccessToken).not.toHaveBeenCalled();
  });

  it('ante un 401 renueva el token y reintenta una vez', async () => {
    getAccessToken.mockResolvedValueOnce('access-1').mockResolvedValueOnce('access-2');

    const pending = firstValueFrom(http.get(`${API}/kiosk/sessions/current`));
    await flushMicrotasks();
    controller
      .expectOne(`${API}/kiosk/sessions/current`)
      .flush({ ok: false }, { status: 401, statusText: 'Unauthorized' });
    await flushMicrotasks();
    const retry = controller.expectOne(`${API}/kiosk/sessions/current`);
    expect(retry.request.headers.get('Authorization')).toBe('Bearer access-2');
    retry.flush({ ok: true });

    await expect(pending).resolves.toEqual({ ok: true });
    expect(getAccessToken).toHaveBeenLastCalledWith({ rejected: 'access-1' });
  });

  it('si el reintento también da 401 entrega el error sin entrar en bucle', async () => {
    getAccessToken.mockResolvedValueOnce('access-1').mockResolvedValueOnce('access-2');

    const pending = firstValueFrom(http.get(`${API}/admin/catalogs`));
    await flushMicrotasks();
    controller
      .expectOne(`${API}/admin/catalogs`)
      .flush({}, { status: 401, statusText: 'Unauthorized' });
    await flushMicrotasks();
    controller
      .expectOne(`${API}/admin/catalogs`)
      .flush({}, { status: 401, statusText: 'Unauthorized' });

    const error = await pending.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect((error as HttpErrorResponse).status).toBe(401);
    expect(getAccessToken).toHaveBeenCalledTimes(2);
  });

  it('otros errores no disparan una renovación', async () => {
    getAccessToken.mockResolvedValue('access-1');

    const pending = firstValueFrom(http.get(`${API}/admin/catalogs`));
    await flushMicrotasks();
    controller
      .expectOne(`${API}/admin/catalogs`)
      .flush({}, { status: 403, statusText: 'Forbidden' });

    await expect(pending).rejects.toBeInstanceOf(HttpErrorResponse);
    expect(getAccessToken).toHaveBeenCalledTimes(1);
  });

  it('sin sesión no envía la petición', async () => {
    getAccessToken.mockRejectedValue(new SessionExpiredError());

    await expect(firstValueFrom(http.get(`${API}/admin/catalogs`))).rejects.toBeInstanceOf(
      SessionExpiredError,
    );
    controller.expectNone(`${API}/admin/catalogs`);
  });
});
