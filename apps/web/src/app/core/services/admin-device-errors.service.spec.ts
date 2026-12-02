import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { AdminDeviceErrorsService } from './admin-device-errors.service';

const API = environment.apiBaseUrl;

describe('AdminDeviceErrorsService', () => {
  let service: AdminDeviceErrorsService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(AdminDeviceErrorsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lista con los filtros no vacíos en la query', async () => {
    const pending = service.list({ context: 'CAMERA_START', studentEmail: '' });

    http
      .expectOne(`${API}/admin/device-errors?context=CAMERA_START`)
      .flush({ ok: true, data: { rows: [], total: 0, limit: 50, offset: 0 } });

    await expect(pending).resolves.toEqual({ rows: [], total: 0, limit: 50, offset: 0 });
  });

  it('pide el resumen sin query cuando no hay filtros', async () => {
    const pending = service.summary();

    http.expectOne(`${API}/admin/device-errors/summary`).flush({ ok: true, data: [] });

    await expect(pending).resolves.toEqual([]);
  });

  it('falla con el mensaje de la API si responde ok: false', async () => {
    const pending = service.summary();

    http
      .expectOne(`${API}/admin/device-errors/summary`)
      .flush({ ok: false, error: { code: 'X', message: 'No autorizado.' } });

    await expect(pending).rejects.toThrow('No autorizado.');
  });
});
