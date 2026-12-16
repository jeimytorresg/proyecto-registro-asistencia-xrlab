import type { AuditService } from '../audit/audit.service';
import type { DatabaseService } from '../database/database.service';
import { FirstAccessService } from './first-access.service';
import type { PasswordService } from './password.service';

const PROFILE = { id: 'profile-1', email: 'nueva@xrlab.test', role: 'STUDENT' };

describe('FirstAccessService', () => {
  let client: { query: jest.Mock };
  let db: { query: jest.Mock; withTransaction: jest.Mock };
  let passwords: { hash: jest.Mock };
  let audit: { record: jest.Mock };
  let service: FirstAccessService;

  beforeEach(() => {
    client = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    db = {
      query: jest.fn(),
      withTransaction: jest.fn((work: (c: typeof client) => Promise<unknown>) => work(client)),
    };
    passwords = { hash: jest.fn().mockResolvedValue('$argon2id$hash') };
    audit = { record: jest.fn().mockResolvedValue(undefined) };
    service = new FirstAccessService(
      db as unknown as DatabaseService,
      passwords as unknown as PasswordService,
      audit as unknown as AuditService,
    );
  });

  describe('status', () => {
    it('devuelve FIRST_ACCESS si la cuenta está habilitada y aún no tiene contraseña', async () => {
      db.query.mockResolvedValue({ rows: [{ ...PROFILE, eligible: true }] });

      await expect(service.status('nueva@xrlab.test')).resolves.toBe('FIRST_ACCESS');
      expect(db.query).toHaveBeenCalledWith(expect.any(String), ['nueva@xrlab.test']);
    });

    it.each([
      ['no está habilitada o ya tiene contraseña', [{ ...PROFILE, eligible: false }]],
      ['no existe', []],
    ])('devuelve PASSWORD si la cuenta %s, sin revelar cuál de los dos casos es', async (_label, rows) => {
      db.query.mockResolvedValue({ rows });

      await expect(service.status('x@xrlab.test')).resolves.toBe('PASSWORD');
    });

    it('exige habilitación explícita, ninguna contraseña y el perfil y su registro activos', async () => {
      db.query.mockResolvedValue({ rows: [] });

      await service.status('x@xrlab.test');

      const sql = String(db.query.mock.calls[0]?.[0]);
      expect(sql).toContain('first_access_enabled');
      expect(sql).toContain('password_hash is null');
      expect(sql).toContain('legacy_password_hash is null');
      expect(sql).toContain('student.active');
      expect(sql).toContain('teacher.active');
    });
  });

  describe('complete', () => {
    it('calcula el hash fuera de la transacción y guarda, cierra el primer ingreso y audita bajo bloqueo', async () => {
      db.query.mockResolvedValue({ rows: [{ ...PROFILE, eligible: true }] });
      client.query.mockResolvedValueOnce({ rows: [{ ...PROFILE, eligible: true }] });

      await expect(service.complete('nueva@xrlab.test', 'Clave.Nueva1', 'req-1')).resolves.toEqual({
        email: 'nueva@xrlab.test',
      });

      expect(String(client.query.mock.calls[0]?.[0])).toContain('for update of profile');
      expect(passwords.hash).toHaveBeenCalledWith('Clave.Nueva1');
      expect(passwords.hash.mock.invocationCallOrder[0]).toBeLessThan(db.withTransaction.mock.invocationCallOrder[0] ?? 0);
      expect(client.query).toHaveBeenCalledWith(expect.stringContaining('first_access_enabled = false'), [
        'profile-1',
        '$argon2id$hash',
      ]);
      expect(audit.record).toHaveBeenCalledWith(
        client,
        expect.objectContaining({
          actorUserProfileId: 'profile-1',
          actorRole: 'STUDENT',
          action: 'FIRST_ACCESS_COMPLETED',
          entityType: 'users_profiles',
          entityId: 'profile-1',
          requestId: 'req-1',
        }),
      );
    });

    it.each([
      ['no habilitada o con contraseña', [{ ...PROFILE, eligible: false }]],
      ['inexistente', []],
    ])('rechaza una cuenta %s con 409 sin calcular el hash ni abrir la transacción', async (_label, rows) => {
      db.query.mockResolvedValue({ rows });

      await expect(service.complete('x@xrlab.test', 'Clave.Nueva1', 'req-1')).rejects.toMatchObject({
        code: 'FIRST_ACCESS_UNAVAILABLE',
      });
      expect(passwords.hash).not.toHaveBeenCalled();
      expect(db.withTransaction).not.toHaveBeenCalled();
    });

    it('si otra petición la completó mientras tanto, la recomprobación bajo bloqueo la rechaza', async () => {
      db.query.mockResolvedValue({ rows: [{ ...PROFILE, eligible: true }] });
      client.query.mockResolvedValueOnce({ rows: [{ ...PROFILE, eligible: false }] });

      await expect(service.complete('nueva@xrlab.test', 'Clave.Nueva1', 'req-1')).rejects.toMatchObject({
        code: 'FIRST_ACCESS_UNAVAILABLE',
      });
      expect(audit.record).not.toHaveBeenCalled();
    });
  });
});
