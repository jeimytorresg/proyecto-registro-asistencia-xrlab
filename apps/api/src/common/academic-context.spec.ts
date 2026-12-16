import type { PoolClient } from 'pg';
import { findActiveAdmins, findTutor, loadActivePeriod, requireTutor } from './academic-context';
import { ApiError } from './api-error';

function clientReturning(rows: unknown[]): { client: PoolClient; query: jest.Mock } {
  const query = jest.fn().mockResolvedValue({ rows });

  return { client: { query } as unknown as PoolClient, query };
}

describe('academic-context', () => {
  it('loadActivePeriod devuelve el periodo y la hora de la transacción', async () => {
    const txNow = new Date('2026-03-02T13:00:00.000Z');
    const { client } = clientReturning([{ id: 'p-1', tx_now: txNow }]);

    await expect(loadActivePeriod(client)).resolves.toEqual({ id: 'p-1', txNow });
  });

  it('loadActivePeriod usa la hora local si la consulta no trae tx_now', async () => {
    const { client } = clientReturning([{ id: 'p-1', tx_now: null }]);

    const period = await loadActivePeriod(client);

    expect(period.txNow).toBeInstanceOf(Date);
  });

  it('loadActivePeriod falla sin periodo activo', async () => {
    const { client } = clientReturning([]);

    await expect(loadActivePeriod(client)).rejects.toMatchObject({ code: 'ACTIVE_PERIOD_REQUIRED' });
  });

  it('findTutor mapea el docente asignado', async () => {
    const { client, query } = clientReturning([
      {
        teacher_id: 't-1',
        user_profile_id: 'u-9',
        institutional_email: 'doc@xrlab.test',
        first_name: 'Ana',
        last_name: 'Ruiz',
      },
    ]);

    await expect(findTutor(client, 'st-1', 'p-1')).resolves.toEqual({
      teacherId: 't-1',
      userProfileId: 'u-9',
      email: 'doc@xrlab.test',
      firstName: 'Ana',
      lastName: 'Ruiz',
    });
    expect(query.mock.calls[0]?.[1]).toEqual(['st-1', 'p-1']);
  });

  it('findTutor devuelve null y requireTutor falla sin asignación', async () => {
    const { client } = clientReturning([]);

    await expect(findTutor(client, 'st-1', 'p-1')).resolves.toBeNull();
    const error: unknown = await requireTutor(client, 'st-1', 'p-1').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('STUDENT_NOT_ASSIGNED');
  });

  it('findActiveAdmins mapea los admins activos', async () => {
    const { client } = clientReturning([{ id: 'u-1', email: 'admin@xrlab.test', first_name: 'Eva' }]);

    await expect(findActiveAdmins(client)).resolves.toEqual([
      { userProfileId: 'u-1', email: 'admin@xrlab.test', firstName: 'Eva' },
    ]);
  });
});
