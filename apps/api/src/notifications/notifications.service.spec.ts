import { fakeDb } from '../../test/fake-db';
import type { DatabaseService } from '../database/database.service';
import type { EmailOutboxProcessor } from './email-outbox.processor';
import { NotificationsService } from './notifications.service';
import type { NotifyInput } from './notifications.types';

function build(responses: Parameters<typeof fakeDb>[0] = []) {
  const { db, query } = fakeDb(responses);
  const outbox = { trySendNow: jest.fn().mockResolvedValue(undefined) };
  const service = new NotificationsService(db as unknown as DatabaseService, outbox as unknown as EmailOutboxProcessor);

  return { service, db, query, outbox };
}

const input: NotifyInput = {
  recipients: [
    { userProfileId: 'u-1', email: 'Tutor@XRLab.test' },
    { userProfileId: 'u-1', email: 'tutor@xrlab.test' },
    { userProfileId: null, email: 'sin-cuenta@xrlab.test' },
    { userProfileId: 'u-2', email: null },
  ],
  type: 'SCHEDULE_OUT_OF_RANGE_OBSERVATION',
  title: 'Entrada fuera de horario',
  body: 'Ana Pérez entró a las 08:40.',
  linkPath: '/admin/attendance?session=s-1',
  entity: { type: 'attendance_session', id: 's-1' },
  dedupeKey: 'obs:s-1',
  email: {
    template: 'out-of-schedule',
    subject: 'Entrada fuera\nde horario',
    text: 'Hola',
  },
};

describe('NotificationsService.notify', () => {
  it('crea un aviso por persona con cuenta y un correo por dirección, sin repetir', async () => {
    const { service, query } = build([
      [/insert into notifications/, { rows: [{ id: 'n-1' }, { id: 'n-2' }], rowCount: 2 }],
      [/insert into email_outbox/, { rows: [{ id: 'e-1' }, { id: 'e-2' }] }],
    ]);
    const client = { query };

    const result = await service.notify(client, input);

    expect(result).toEqual({
      notificationsCreated: 2,
      emailIds: ['e-1', 'e-2'],
    });
    const notificationParams = query.mock.calls[0]?.[1] as unknown[][];
    expect(notificationParams[0]).toEqual(['u-1', 'u-2']);
    expect(notificationParams[4]).toEqual(['/admin/attendance?session=s-1', '/admin/attendance?session=s-1']);
    const emailParams = query.mock.calls[1]?.[1] as string[][];
    expect(emailParams[0]).toEqual(['tutor@xrlab.test', 'sin-cuenta@xrlab.test']);
    expect(emailParams[1]).toEqual(['Entrada fuera de horario', 'Entrada fuera de horario']);
    expect(emailParams[4]).toEqual(['obs:s-1:tutor@xrlab.test', 'obs:s-1:sin-cuenta@xrlab.test']);
  });

  it('sin correo solo escribe el aviso del panel', async () => {
    const { service, query } = build();

    await service.notify({ query }, { ...input, email: null });

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[0]).toMatch(/insert into notifications/);
  });

  it('recorta títulos largos y usa un hash si la clave del correo no cabe', async () => {
    const { service, query } = build();
    const longEmail = `${'a'.repeat(120)}@xrlab.test`;

    await service.notify(
      { query },
      {
        ...input,
        title: 't'.repeat(250),
        dedupeKey: 'k'.repeat(200),
        recipients: [{ userProfileId: 'u-1', email: longEmail }],
      },
    );

    const titles = (query.mock.calls[0]?.[1] as string[][])[2]!;
    expect(titles[0]).toHaveLength(200);
    expect(titles[0]!.endsWith('…')).toBe(true);
    const emailKey = (query.mock.calls[1]?.[1] as string[][])[4]![0]!;
    expect(emailKey.length).toBeLessThanOrEqual(300);
    expect(emailKey).toMatch(/^k{200}:[0-9a-f]{32}$/);
  });

  it.each(['https://evil.test', '//evil.test', 'javascript:alert(1)', '/ruta con espacios'])(
    'con un linkPath que no es ruta interna, avisa igual pero sin enlace: %s',
    async (linkPath) => {
      const { service, query } = build();

      await service.notify({ query }, { ...input, linkPath });

      const insert = query.mock.calls.find(([sql]) => String(sql).includes('insert into notifications'));
      expect((insert?.[1] as unknown[][])[4]).toEqual(expect.arrayContaining([null]));
      expect((insert?.[1] as unknown[][])[4]).not.toContain(linkPath);
    },
  );

  it('rechaza una dedupeKey vacía o demasiado larga', async () => {
    const { service, query } = build();

    await expect(service.notify({ query }, { ...input, dedupeKey: '  ' })).rejects.toThrow(/dedupeKey/);
    await expect(service.notify({ query }, { ...input, dedupeKey: 'k'.repeat(201) })).rejects.toThrow(/dedupeKey/);
  });
});

describe('NotificationsService (panel)', () => {
  it('lista, cuenta y marca como leídos los avisos de la persona', async () => {
    const readAt = new Date('2026-12-02T10:00:00.000Z');
    const { service } = build([
      [/count\(\*\)::int as unread/, { rows: [{ unread: 2 }] }],
      [/coalesce\(read_at, now\(\)\)/, { rows: [{ id: 'n-1', read_at: readAt }] }],
      [/set read_at = now\(\)/, { rows: [], rowCount: 5 }],
    ]);

    await expect(service.list('u-1', { unreadOnly: false, limit: 20, offset: 0 })).resolves.toEqual(
      expect.objectContaining({ rows: [] }),
    );
    await expect(service.unreadCount('u-1')).resolves.toEqual({ unread: 2 });
    await expect(service.markRead('u-1', 'n-1')).resolves.toEqual({
      id: 'n-1',
      readAt: readAt.toISOString(),
    });
    await expect(service.markAllRead('u-1')).resolves.toEqual({ updated: 5 });
  });

  it('responde 404 al marcar un aviso ajeno o inexistente', async () => {
    const { service } = build();

    await expect(service.markRead('u-1', 'n-9')).rejects.toMatchObject({
      code: 'NOTIFICATION_NOT_FOUND',
    });
  });

  it('sendNow delega en la cola de correo', async () => {
    const { service, outbox } = build();

    await service.sendNow(['e-1']);

    expect(outbox.trySendNow).toHaveBeenCalledWith(['e-1']);
  });
});
