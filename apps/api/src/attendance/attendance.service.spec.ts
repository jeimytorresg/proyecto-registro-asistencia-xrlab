import type { PoolClient } from 'pg';
import type { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/api-error';
import type { DatabaseService } from '../database/database.service';
import type { QrTokenService } from '../qr/qr-token.service';
import type { QrTokenPayload } from '../qr/qr-token.types';
import type { AttendanceObservationService } from './attendance-observation.service';
import { AttendanceService, type AttendanceActor } from './attendance.service';

type QueryResponse = { rows: unknown[]; rowCount?: number };
type Route = [RegExp, QueryResponse];

const actor: AttendanceActor = { userProfileId: 'user-1', requestId: 'req-1', clientInfo: { userAgent: 'jest' } };

const qrPayload: QrTokenPayload = {
  v: 1,
  kioskId: 'XR-KIOSK-01',
  kioskSessionId: 'ks-1',
  jti: 'jti-1',
  iat: '2026-03-01T10:00:00.000Z',
  exp: '2026-03-01T10:01:00.000Z',
  seq: 1,
};

const ENTRY_AT = new Date('2026-03-01T10:00:00.000Z');
const EXIT_AT = new Date('2026-03-01T12:30:00.000Z');

/** Rutas "felices" del contexto (kiosko, sesión, estudiante, periodo, docente); se pueden sobrescribir por patrón. */
function contextRoutes(overrides: Route[] = []): Route[] {
  const defaults: Route[] = [
    [/from kiosks where code/, { rows: [{ id: 'k-1', active: true }] }],
    [/from kiosk_sessions where id/, { rows: [{ id: 'ks-1', status: 'ACTIVE' }] }],
    [/from students where user_profile_id/, { rows: [{ id: 'st-1', active: true, first_name: 'Ana', last_name: 'Pérez' }] }],
    [/from academic_periods/, { rows: [{ id: 'p-1', tx_now: ENTRY_AT }] }],
    [/from teacher_student_assignments/, { rows: [{ teacher_id: 't-1' }] }],
  ];

  return [...overrides, ...defaults];
}

function buildClient(routes: Route[]): { client: PoolClient; query: jest.Mock } {
  const query = jest.fn(async (text: string): Promise<QueryResponse> => {
    const match = routes.find(([pattern]) => pattern.test(text));

    return match ? match[1] : { rows: [] };
  });

  return { client: { query } as unknown as PoolClient, query };
}

function buildService(client: PoolClient): {
  service: AttendanceService;
  audit: { record: jest.Mock };
  qr: { verify: jest.Mock; isPayloadExpired: jest.Mock };
  observations: { evaluate: jest.Mock; attach: jest.Mock; sendNow: jest.Mock };
} {
  const db = { withTransaction: jest.fn(async (work: (c: PoolClient) => Promise<unknown>) => work(client)) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const qr = { verify: jest.fn().mockReturnValue(qrPayload), isPayloadExpired: jest.fn().mockReturnValue(false) };
  const observations = {
    evaluate: jest.fn().mockResolvedValue(true),
    attach: jest.fn().mockResolvedValue({ teacherNotified: true, emailIds: ['mail-1'] }),
    sendNow: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AttendanceService(
    db as unknown as DatabaseService,
    audit as unknown as AuditService,
    qr as unknown as QrTokenService,
    observations as unknown as AttendanceObservationService,
  );

  return { service, audit, qr, observations };
}

async function expectApiError(promise: Promise<unknown>, status: number, code: string): Promise<void> {
  const error: unknown = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );

  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).getStatus()).toBe(status);
  expect((error as ApiError).code).toBe(code);
}

function callWith(query: jest.Mock, pattern: RegExp): unknown[] | undefined {
  return query.mock.calls.find(([text]) => pattern.test(text as string));
}

describe('AttendanceService.scan', () => {
  it('registra la entrada, guarda el uso del QR y audita con origen STUDENT_QR', async () => {
    const { client, query } = buildClient(
      contextRoutes([[/insert into attendance_sessions/, { rows: [{ id: 'att-1', entry_at: ENTRY_AT }] }]]),
    );
    const { service, audit } = buildService(client);

    const result = await service.scan('qr-token', actor);

    expect(result).toEqual({
      action: 'ENTRY_REGISTERED',
      attendanceSessionId: 'att-1',
      entryAt: '2026-03-01T10:00:00.000Z',
      observationRequired: false,
      message: 'Entrada registrada correctamente.',
    });
    expect(callWith(query, /insert into attendance_sessions/)?.[1]).toEqual([
      'st-1',
      'p-1',
      't-1',
      'k-1',
      'user-1',
      true,
    ]);
    expect(callWith(query, /insert into qr_token_usages/)?.[1]).toEqual([
      'jti-1',
      'k-1',
      'ks-1',
      'st-1',
      'ENTRY_REGISTERED',
      'req-1',
    ]);
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        action: 'ATTENDANCE_ENTRY_REGISTERED',
        actorRole: 'STUDENT',
        entityId: 'att-1',
        source: 'STUDENT_QR',
        requestId: 'req-1',
      }),
    );
  });

  it('usa aislamiento SERIALIZABLE y verifica el QR sin permitir vencidos', async () => {
    const { client, query } = buildClient(
      contextRoutes([[/insert into attendance_sessions/, { rows: [{ id: 'att-1', entry_at: ENTRY_AT }] }]]),
    );
    const { service, qr } = buildService(client);

    await service.scan('qr-token', actor);

    expect(qr.verify).toHaveBeenCalledWith('qr-token');
    expect(query.mock.calls[0]?.[0]).toBe('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
  });

  it('si ya hay entrada abierta pide actividades y no crea otra sesión', async () => {
    const { client, query } = buildClient(
      contextRoutes([[/from attendance_sessions where student_id/, { rows: [{ id: 'att-9', entry_at: ENTRY_AT }] }]]),
    );
    const { service, audit } = buildService(client);

    const result = await service.scan('qr-token', actor);

    expect(result.action).toBe('EXIT_REQUIRES_ACTIVITIES');
    expect(result.attendanceSessionId).toBe('att-9');
    expect(result.entryAt).toBe('2026-03-01T10:00:00.000Z');
    expect(callWith(query, /insert into attendance_sessions/)).toBeUndefined();
    expect(callWith(query, /insert into qr_token_usages/)?.[1]).toContain('EXIT_REQUIRES_ACTIVITIES');
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ action: 'ATTENDANCE_EXIT_REQUIRES_ACTIVITIES', entityId: 'att-9' }),
    );
  });

  it.each([
    ['fuera de su horario', false, true],
    ['sin horario declarado', null, false],
  ])('con una entrada %s guarda la evaluación y dice si hace falta el motivo', async (_name, within, required) => {
    const { client, query } = buildClient(
      contextRoutes([[/insert into attendance_sessions/, { rows: [{ id: 'att-1', entry_at: ENTRY_AT }] }]]),
    );
    const { service, observations } = buildService(client);
    observations.evaluate.mockResolvedValue(within);

    const result = await service.scan('qr-token', actor);

    expect(observations.evaluate).toHaveBeenCalledWith(client, 'st-1', 'p-1', ENTRY_AT);
    expect((callWith(query, /insert into attendance_sessions/)?.[1] as unknown[])[5]).toBe(within);
    expect(result.action).toBe('ENTRY_REGISTERED');
    expect(result.observationRequired).toBe(required);
  });

  it('al escanear la salida avisa si el motivo de la entrada sigue pendiente', async () => {
    const { client } = buildClient(
      contextRoutes([
        [
          /from attendance_sessions where student_id/,
          { rows: [{ id: 'att-9', entry_at: ENTRY_AT, entry_within_schedule: false, schedule_observation: null }] },
        ],
      ]),
    );
    const { service } = buildService(client);

    await expect(service.scan('qr-token', actor)).resolves.toMatchObject({
      action: 'EXIT_REQUIRES_ACTIVITIES',
      observationRequired: true,
    });
  });

  it('propaga el error del verificador de QR sin abrir transacción', async () => {
    const { client, query } = buildClient(contextRoutes());
    const { service, qr } = buildService(client);
    qr.verify.mockImplementation(() => {
      throw new ApiError(400, 'QR_EXPIRED', 'expirado');
    });

    await expectApiError(service.scan('qr-token', actor), 400, 'QR_EXPIRED');
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    ['kiosko inexistente', [/from kiosks where code/, { rows: [] }] as Route, 400, 'QR_KIOSK_INACTIVE'],
    ['kiosko inactivo', [/from kiosks where code/, { rows: [{ id: 'k-1', active: false }] }] as Route, 400, 'QR_KIOSK_INACTIVE'],
    ['sesión inexistente', [/from kiosk_sessions where id/, { rows: [] }] as Route, 400, 'QR_SESSION_INACTIVE'],
    [
      'sesión cerrada',
      [/from kiosk_sessions where id/, { rows: [{ id: 'ks-1', status: 'CLOSED' }] }] as Route,
      400,
      'QR_SESSION_INACTIVE',
    ],
    ['estudiante inexistente', [/from students where user_profile_id/, { rows: [] }] as Route, 403, 'STUDENT_INACTIVE'],
    [
      'estudiante inactivo',
      [/from students where user_profile_id/, { rows: [{ id: 'st-1', active: false }] }] as Route,
      403,
      'STUDENT_INACTIVE',
    ],
    ['sin periodo activo', [/from academic_periods/, { rows: [] }] as Route, 400, 'ACTIVE_PERIOD_REQUIRED'],
    ['sin docente asignado', [/from teacher_student_assignments/, { rows: [] }] as Route, 403, 'STUDENT_NOT_ASSIGNED'],
  ])('rechaza con %s', async (_name, route, status, code) => {
    const { client } = buildClient(contextRoutes([route]));
    const { service } = buildService(client);

    await expectApiError(service.scan('qr-token', actor), status, code);
  });

  it.each(['scan', 'exit'])('si otro envío cambió el registro a la vez (%s) pide intentarlo de nuevo', async (step) => {
    const { client, query } = buildClient(contextRoutes());
    const { service } = buildService(client);
    query.mockRejectedValue(Object.assign(new Error('could not serialize access'), { code: '40001' }));

    const attempt =
      step === 'scan'
        ? service.scan('qr-token', actor)
        : service.completeExit({ qrToken: 'qr-token', attendanceSessionId: 'att-1', activities: ['Práctica'] }, actor);

    await expectApiError(attempt, 409, 'ATTENDANCE_CHANGED');
  });

  it('traduce la violación de unicidad 23505 a 409 ATTENDANCE_ALREADY_OPEN', async () => {
    const { client, query } = buildClient(contextRoutes());
    const { service } = buildService(client);
    query.mockImplementation(async (text: string) => {
      if (/insert into attendance_sessions/.test(text)) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }

      return contextRoutes().find(([pattern]) => pattern.test(text))?.[1] ?? { rows: [] };
    });

    await expectApiError(service.scan('qr-token', actor), 409, 'ATTENDANCE_ALREADY_OPEN');
  });

  it('no enmascara otros errores de base de datos', async () => {
    const { client, query } = buildClient(contextRoutes());
    const { service } = buildService(client);
    query.mockImplementation(async (text: string) => {
      if (/insert into attendance_sessions/.test(text)) {
        throw Object.assign(new Error('boom'), { code: '57014' });
      }

      return contextRoutes().find(([pattern]) => pattern.test(text))?.[1] ?? { rows: [] };
    });

    await expect(service.scan('qr-token', actor)).rejects.toThrow('boom');
  });
});

describe('AttendanceService.completeExit', () => {
  const input = { qrToken: 'qr-token', attendanceSessionId: 'att-1', activities: ['  Revisión de código  ', '', '   '] };

  const completedRoutes = (): Route[] =>
    contextRoutes([
      [/where id = \$1 and student_id = \$2 and status = 'OPEN' for update/, { rows: [{ id: 'att-1', entry_at: ENTRY_AT }] }],
      [
        /update attendance_sessions/,
        { rows: [{ id: 'att-1', entry_at: ENTRY_AT, exit_at: EXIT_AT, duration_minutes: 150 }] },
      ],
    ]);

  it('lanza 422 ACTIVITY_REQUIRED si todas las actividades están vacías, sin verificar el QR', async () => {
    const { client } = buildClient(completedRoutes());
    const { service, qr } = buildService(client);

    await expectApiError(
      service.completeExit({ ...input, activities: ['  ', ''] }, actor),
      422,
      'ACTIVITY_REQUIRED',
    );
    expect(qr.verify).not.toHaveBeenCalled();
  });

  it('completa la salida, depura actividades, calcula duración y audita', async () => {
    const { client, query } = buildClient(completedRoutes());
    const { service, audit, qr } = buildService(client);

    const result = await service.completeExit(input, actor);

    expect(qr.verify).toHaveBeenCalledWith('qr-token', { allowExpired: true });
    expect(result).toEqual({
      action: 'EXIT_REGISTERED',
      attendanceSessionId: 'att-1',
      entryAt: '2026-03-01T10:00:00.000Z',
      exitAt: '2026-03-01T12:30:00.000Z',
      durationMinutes: 150,
      activities: ['Revisión de código'],
      message: 'Salida registrada correctamente.',
    });
    expect(callWith(query, /into activities/)?.[1]).toEqual(['att-1', ['Revisión de código']]);
    expect(callWith(query, /update attendance_sessions/)?.[1]).toEqual(['att-1', 'st-1']);
    expect(callWith(query, /insert into qr_token_usages/)?.[1]).toContain('EXIT_REGISTERED');
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        action: 'ATTENDANCE_EXIT_REGISTERED',
        entityId: 'att-1',
        source: 'STUDENT_QR',
        oldData: { attendanceSessionId: 'att-1', entryAt: '2026-03-01T10:00:00.000Z', status: 'OPEN' },
      }),
    );
  });

  describe('con el motivo de la entrada pendiente', () => {
    const OBSERVATION = 'Vine a terminar el prototipo';
    const pendingRoutes = (): Route[] => [
      [
        /where id = \$1 and student_id = \$2 and status = 'OPEN' for update/,
        {
          rows: [
            {
              id: 'att-1',
              academic_period_id: 'p-1',
              entry_at: ENTRY_AT,
              entry_within_schedule: false,
              schedule_observation: null,
            },
          ],
        },
      ],
      ...completedRoutes(),
    ];

    it('lanza 422 OBSERVATION_REQUIRED y no cierra la asistencia si no lo escribe', async () => {
      const { client, query } = buildClient(pendingRoutes());
      const { service, observations } = buildService(client);

      await expectApiError(service.completeExit(input, actor), 422, 'OBSERVATION_REQUIRED');
      expect(callWith(query, /update attendance_sessions/)).toBeUndefined();
      expect(observations.sendNow).not.toHaveBeenCalled();
    });

    it('guarda el motivo con la salida y envía el correo después de confirmar', async () => {
      const { client } = buildClient(pendingRoutes());
      const { service, observations } = buildService(client);

      const result = await service.completeExit({ ...input, observation: OBSERVATION }, actor);

      expect(result.action).toBe('EXIT_REGISTERED');
      expect(observations.attach).toHaveBeenCalledWith(
        client,
        expect.objectContaining({
          session: { id: 'att-1', periodId: 'p-1', entryAt: ENTRY_AT },
          observation: OBSERVATION,
        }),
      );
      expect(observations.sendNow).toHaveBeenCalledWith(['mail-1']);
    });
  });

  it('ignora un motivo que no hacía falta', async () => {
    const { client } = buildClient(completedRoutes());
    const { service, observations } = buildService(client);

    await service.completeExit({ ...input, observation: 'No hacía falta escribirlo' }, actor);

    expect(observations.attach).not.toHaveBeenCalled();
    expect(observations.sendNow).toHaveBeenCalledWith([]);
  });

  it('lanza 409 NO_OPEN_SESSION si el estudiante no tiene esa entrada abierta', async () => {
    const { client } = buildClient(
      contextRoutes([[/where id = \$1 and student_id = \$2 and status = 'OPEN' for update/, { rows: [] }]]),
    );
    const { service } = buildService(client);

    await expectApiError(service.completeExit(input, actor), 409, 'NO_OPEN_SESSION');
  });

  it('lanza 409 DB_CONFLICT_RETRY si el update no devuelve filas', async () => {
    const { client } = buildClient(
      contextRoutes([
        [/where id = \$1 and student_id = \$2 and status = 'OPEN' for update/, { rows: [{ id: 'att-1', entry_at: ENTRY_AT }] }],
        [/update attendance_sessions/, { rows: [] }],
      ]),
    );
    const { service } = buildService(client);

    await expectApiError(service.completeExit(input, actor), 409, 'DB_CONFLICT_RETRY');
  });

  it('con QR expirado sin intención de salida reciente lanza 400 QR_EXPIRED', async () => {
    const { client, query } = buildClient([[/from qr_token_usages/, { rows: [], rowCount: 0 }], ...completedRoutes()]);
    const { service, qr } = buildService(client);
    qr.isPayloadExpired.mockReturnValue(true);

    await expectApiError(service.completeExit(input, actor), 400, 'QR_EXPIRED');
    expect(callWith(query, /from qr_token_usages/)?.[1]).toEqual(['jti-1', 'k-1', 'ks-1', 'st-1']);
  });

  it('con QR expirado pero con intención de salida reciente permite completar', async () => {
    const { client } = buildClient([[/from qr_token_usages/, { rows: [{}], rowCount: 1 }], ...completedRoutes()]);
    const { service, qr } = buildService(client);
    qr.isPayloadExpired.mockReturnValue(true);

    const result = await service.completeExit(input, actor);

    expect(result.action).toBe('EXIT_REGISTERED');
  });

  it('con QR vigente no consulta qr_token_usages para validar intención', async () => {
    const { client, query } = buildClient(completedRoutes());
    const { service } = buildService(client);

    await service.completeExit(input, actor);

    expect(callWith(query, /select 1 from qr_token_usages/)).toBeUndefined();
  });
});
