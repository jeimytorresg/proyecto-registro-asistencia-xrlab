import type { DatabaseService } from '../database/database.service';
import {
  LOGIN_MAX_FAILURES,
  LOGIN_WINDOW_MINUTES,
  LoginAttemptsService,
  loginAttemptKey,
} from './login-attempts.service';
import { hashOpaqueToken } from './token.service';

describe('LoginAttemptsService', () => {
  let db: { query: jest.Mock };
  let service: LoginAttemptsService;
  const key = hashOpaqueToken('login:ana@xrlab.test');

  beforeEach(() => {
    db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    service = new LoginAttemptsService(db as unknown as DatabaseService);
  });

  it('guarda el correo hasheado, nunca en claro', async () => {
    await service.recordFailure('ana@xrlab.test');

    const params = db.query.mock.calls[0]?.[1] as unknown[];
    expect(params[0]).toBe(key);
    expect(JSON.stringify(db.query.mock.calls)).not.toContain('ana@xrlab.test');
  });

  it('cuenta los fallos dentro de la ventana y reinicia el conteo cuando la ventana venció', async () => {
    await service.recordFailure('ana@xrlab.test');

    const [sql, params] = db.query.mock.calls[0] ?? [];
    expect(String(sql)).toContain('on conflict (key) do update');
    expect(params).toEqual([key, LOGIN_WINDOW_MINUTES]);
  });

  it.each([
    [true, [{ blocked: true }]],
    [false, [{ blocked: false }]],
    [false, []],
  ])('isBlocked devuelve %s según el registro de la cuenta', async (expected, rows) => {
    db.query.mockResolvedValue({ rows });

    await expect(service.isBlocked('ana@xrlab.test')).resolves.toBe(expected);
    expect(db.query.mock.calls[0]?.[1]).toEqual([key, LOGIN_MAX_FAILURES, LOGIN_WINDOW_MINUTES]);
  });

  it('la clave no distingue mayúsculas ni espacios del correo', () => {
    expect(loginAttemptKey(' Ana@XRLab.test ')).toBe(key);
  });

  it('clear borra el contador de la cuenta tras un login correcto', async () => {
    await service.clear('ana@xrlab.test');

    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('delete from auth_attempts'), [key]);
  });
});
