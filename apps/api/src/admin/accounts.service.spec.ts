import type { PoolClient } from 'pg';
import { loginAttemptKey } from '../auth/login-attempts.service';
import { AccountsService } from './accounts.service';

type QueryCall = [string, unknown[]];

function buildClient(...results: Array<{ rows: unknown[] }>): { client: PoolClient; calls: () => QueryCall[] } {
  const query = jest.fn();

  for (const result of results) {
    query.mockResolvedValueOnce(result);
  }
  query.mockResolvedValue({ rows: [] });

  return {
    client: { query } as unknown as PoolClient,
    calls: () => query.mock.calls.map(([sql, params]) => [String(sql), params as unknown[]]),
  };
}

const profileRow = (overrides: Record<string, unknown> = {}) => ({
  email: 'ana@xrlab.test',
  role: 'STUDENT',
  has_password: false,
  ...overrides,
});

describe('AccountsService', () => {
  const service = new AccountsService();

  describe('ensureAccount', () => {
    it('sin contraseña habilita el primer ingreso y lo informa', async () => {
      const { client, calls } = buildClient({ rows: [profileRow()] });

      await expect(service.ensureAccount(client, { profileId: 'p-1', role: 'STUDENT' })).resolves.toEqual({
        email: 'ana@xrlab.test',
        firstAccessPending: true,
      });

      expect(calls()[0]?.[0]).toContain('for update');
      expect(calls()[0]?.[0]).toContain('legacy_password_hash is not null');
      expect(calls()[1]).toEqual([expect.stringContaining('first_access_enabled = true'), ['p-1']]);
    });

    it('con contraseña no cambia nada', async () => {
      const { client, calls } = buildClient({ rows: [profileRow({ has_password: true })] });

      await expect(service.ensureAccount(client, { profileId: 'p-1', role: 'STUDENT' })).resolves.toEqual({
        email: 'ana@xrlab.test',
        firstAccessPending: false,
      });
      expect(calls()).toHaveLength(1);
    });

    it('rechaza con 409 EMAIL_IN_USE si el perfil tiene otro rol', async () => {
      const { client } = buildClient({ rows: [profileRow({ role: 'ADMIN' })] });

      await expect(service.ensureAccount(client, { profileId: 'p-1', role: 'STUDENT' })).rejects.toMatchObject({
        code: 'EMAIL_IN_USE',
      });
    });

    it('rechaza con 404 si el perfil no existe', async () => {
      const { client } = buildClient({ rows: [] });

      await expect(service.ensureAccount(client, { profileId: 'p-1', role: 'STUDENT' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });
  });

  describe('retireTeacherAccount', () => {
    it('desactiva solo cuentas de docente, borra sus credenciales y cierra sesiones y enlaces', async () => {
      const client = { query: jest.fn().mockResolvedValue({ rows: [] }) };

      await new AccountsService().retireTeacherAccount(client as unknown as PoolClient, 'profile-viejo');

      const statements = client.query.mock.calls.map(([text]) => String(text));
      expect(statements[0]).toMatch(/active = false, password_hash = null/);
      expect(statements[0]).toContain("role = 'TEACHER'");
      expect(statements[1]).toContain('update refresh_tokens');
      expect(statements[2]).toContain('update auth_tokens');
      expect(client.query.mock.calls.every(([, params]) => params[0] === 'profile-viejo')).toBe(true);
    });
  });

  describe('resetRecordAccess', () => {
    it('borra la contraseña, habilita el primer ingreso y cierra todas las sesiones', async () => {
      const { client, calls } = buildClient(
        { rows: [{ user_profile_id: 'p-1', active: true }] },
        { rows: [profileRow({ has_password: true })] },
      );

      await expect(service.resetRecordAccess(client, 'students', 'rec-1')).resolves.toEqual({
        email: 'ana@xrlab.test',
        firstAccessPending: true,
      });

      const executed = calls();
      expect(executed[0]).toEqual([expect.stringContaining('from students'), ['rec-1']]);
      const reset = executed.find(([sql]) => sql.includes('update users_profiles'));
      expect(reset?.[0]).toContain('password_hash = null');
      expect(reset?.[0]).toContain('legacy_password_hash = null');
      expect(reset?.[0]).toContain('first_access_enabled = true');
      expect(reset?.[0]).toContain('sessions_revoked_at');
      expect(reset?.[1]).toEqual(['p-1']);
      expect(executed.some(([sql]) => sql.includes('update refresh_tokens'))).toBe(true);
      expect(executed.some(([sql]) => sql.includes('update auth_tokens'))).toBe(true);
      expect(executed).toContainEqual([expect.stringContaining('delete from auth_attempts'), [loginAttemptKey('ana@xrlab.test')]]);
    });

    it('usa el rol de la tabla para validar el perfil', async () => {
      const { client } = buildClient(
        { rows: [{ user_profile_id: 'p-1', active: true }] },
        { rows: [profileRow({ role: 'STUDENT' })] },
      );

      await expect(service.resetRecordAccess(client, 'teachers', 'rec-1')).rejects.toMatchObject({
        code: 'EMAIL_IN_USE',
      });
    });

    it('rechaza con 404 si el registro no existe o no tiene perfil', async () => {
      const { client } = buildClient({ rows: [{ user_profile_id: null, active: true }] });

      await expect(service.resetRecordAccess(client, 'students', 'rec-1')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('rechaza con 409 INACTIVE un registro desactivado', async () => {
      const { client } = buildClient({ rows: [{ user_profile_id: 'p-1', active: false }] });

      await expect(service.resetRecordAccess(client, 'students', 'rec-1')).rejects.toMatchObject({
        code: 'INACTIVE',
      });
    });
  });
});
