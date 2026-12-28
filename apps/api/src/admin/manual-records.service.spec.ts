import type { PoolClient } from 'pg';
import type { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { ApiError } from '../common/api-error';
import type { DatabaseService } from '../database/database.service';
import type { AdminAccessService } from './admin-access.service';
import type { ManualRecordDto } from './admin.schemas';
import type { AdminActor } from './admin.types';
import { ManualRecordsService } from './manual-records.service';

const STUDENT_ID = '11111111-1111-4111-8111-111111111111';
const PERIOD_ID = '22222222-2222-4222-8222-222222222222';
const KIOSK_ID = '33333333-3333-4333-8333-333333333333';
const TEACHER_ID = '44444444-4444-4444-8444-444444444444';
const ATTENDANCE_ID = '55555555-5555-4555-8555-555555555555';

const actor: AdminActor = { userProfileId: 'profile-1', role: 'ADMIN', requestId: 'req-1' };

type QueryResponse = { rows: unknown[]; rowCount?: number };
type Route = [RegExp, QueryResponse];

function buildUser(role: 'ADMIN' | 'TEACHER'): AuthenticatedUser {
  return { id: 'u', role } as unknown as AuthenticatedUser;
}

function buildInput(overrides: Partial<ManualRecordDto> = {}): ManualRecordDto {
  return {
    studentId: STUDENT_ID,
    entryAt: '2026-03-01T10:00:00.000Z',
    exitAt: '2026-03-01T12:00:00.000Z',
    activities: ['Pruebas', 'Revisión'],
    reason: 'Olvidó marcar la salida',
    ...overrides,
  };
}

function happyRoutes(overrides: Route[] = []): Route[] {
  return [
    ...overrides,
    [/from students where id/, { rows: [{}], rowCount: 1 }],
    [/from academic_periods where is_active/, { rows: [{ id: PERIOD_ID }] }],
    [/from academic_periods where id/, { rows: [{ id: PERIOD_ID }] }],
    [/from teacher_student_assignments/, { rows: [{ id: TEACHER_ID }] }],
    [/from kiosks where id/, { rows: [{}], rowCount: 1 }],
    [/from teachers where id/, { rows: [{}], rowCount: 1 }],
    [/insert into attendance_sessions/, { rows: [{ id: ATTENDANCE_ID }] }],
    [
      /select id, status::text/,
      { rows: [{ id: ATTENDANCE_ID, status: 'MANUAL_CREATED', source: 'ADMIN_MANUAL', duration_minutes: 120 }] },
    ],
  ];
}

function buildService(
  teacherId: string | null,
  routes: Route[],
): {
  service: ManualRecordsService;
  query: jest.Mock;
  client: PoolClient;
  audit: { record: jest.Mock };
  access: { teacherIdFor: jest.Mock; assertTeacherCanAccessStudent: jest.Mock };
} {
  const query = jest.fn(async (text: string): Promise<QueryResponse> => {
    const match = routes.find(([pattern]) => pattern.test(text));

    return match ? match[1] : { rows: [] };
  });
  const client = { query } as unknown as PoolClient;
  const db = { withTransaction: jest.fn(async (work: (c: PoolClient) => Promise<unknown>) => work(client)) };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const access = {
    teacherIdFor: jest.fn().mockResolvedValue(teacherId),
    assertTeacherCanAccessStudent: jest.fn().mockResolvedValue(undefined),
  };
  const service = new ManualRecordsService(
    db as unknown as DatabaseService,
    audit as unknown as AuditService,
    access as unknown as AdminAccessService,
  );

  return { service, query, client, audit, access };
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
}

async function expectApiError(promise: Promise<unknown>, status: number, code: string): Promise<void> {
  const error = await captureError(promise);

  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).getStatus()).toBe(status);
  expect((error as ApiError).code).toBe(code);
}

const callWith = (query: jest.Mock, pattern: RegExp): unknown[] | undefined =>
  query.mock.calls.find(([text]) => pattern.test(text as string));

describe('ManualRecordsService.createOrCorrect validación de fechas', () => {
  it('rechaza fechas inválidas con 422 sin abrir transacción', async () => {
    const { service, access } = buildService(null, happyRoutes());

    await expectApiError(
      service.createOrCorrect(buildUser('ADMIN'), buildInput({ entryAt: 'no-es-fecha' }), actor),
      422,
      'VALIDATION_ERROR',
    );
    expect(access.teacherIdFor).not.toHaveBeenCalled();
  });

  it('rechaza una salida anterior a la entrada', async () => {
    const { service } = buildService(null, happyRoutes());

    await expectApiError(
      service.createOrCorrect(
        buildUser('ADMIN'),
        buildInput({ entryAt: '2026-03-01T12:00:00.000Z', exitAt: '2026-03-01T10:00:00.000Z' }),
        actor,
      ),
      422,
      'VALIDATION_ERROR',
    );
  });

  it('rechaza una salida en el futuro (más de 5 minutos)', async () => {
    const { service } = buildService(null, happyRoutes());
    const future = new Date(Date.now() + 60 * 60 * 1000);
    const entry = new Date(future.getTime() - 60 * 1000);

    await expectApiError(
      service.createOrCorrect(
        buildUser('ADMIN'),
        buildInput({ entryAt: entry.toISOString(), exitAt: future.toISOString() }),
        actor,
      ),
      422,
      'VALIDATION_ERROR',
    );
  });

  it('rechaza registros de más de 24 horas', async () => {
    const { service } = buildService(null, happyRoutes());

    await expectApiError(
      service.createOrCorrect(
        buildUser('ADMIN'),
        buildInput({ entryAt: '2026-03-01T00:00:00.000Z', exitAt: '2026-03-02T00:00:01.000Z' }),
        actor,
      ),
      422,
      'VALIDATION_ERROR',
    );
  });

  it('acepta exactamente 24 horas', async () => {
    const { service } = buildService(null, happyRoutes());

    await expect(
      service.createOrCorrect(
        buildUser('ADMIN'),
        buildInput({ entryAt: '2026-03-01T00:00:00.000Z', exitAt: '2026-03-02T00:00:00.000Z' }),
        actor,
      ),
    ).resolves.toBeDefined();
  });
});

describe('ManualRecordsService.createOrCorrect alta nueva', () => {
  it('ADMIN crea con origen ADMIN_MANUAL, resuelve el docente asignado y audita en la transacción', async () => {
    const { service, query, client, audit } = buildService(null, happyRoutes());

    const result = await service.createOrCorrect(buildUser('ADMIN'), buildInput(), actor);

    expect(result).toEqual({ id: ATTENDANCE_ID, status: 'MANUAL_CREATED', source: 'ADMIN_MANUAL', durationMinutes: 120 });
    expect(callWith(query, /insert into attendance_sessions/)?.[1]).toEqual([
      STUDENT_ID,
      PERIOD_ID,
      TEACHER_ID,
      null,
      '2026-03-01T10:00:00.000Z',
      '2026-03-01T12:00:00.000Z',
      'ADMIN_MANUAL',
      'Olvidó marcar la salida',
      'profile-1',
    ]);
    expect(callWith(query, /into activities/)?.[1]).toEqual([ATTENDANCE_ID, ['Pruebas', 'Revisión']]);
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        action: 'ATTENDANCE_MANUAL_CREATED',
        entityType: 'attendance_sessions',
        entityId: ATTENDANCE_ID,
        source: 'ADMIN_MANUAL',
        reason: 'Olvidó marcar la salida',
        requestId: 'req-1',
        oldData: undefined,
      }),
    );
  });

  it('ADMIN con periodo explícito lo busca por id y usa el docente indicado', async () => {
    const { service, query } = buildService(null, happyRoutes());

    await service.createOrCorrect(
      buildUser('ADMIN'),
      buildInput({ academicPeriodId: PERIOD_ID, teacherId: TEACHER_ID, kioskId: KIOSK_ID }),
      actor,
    );

    expect(callWith(query, /from academic_periods where id/)?.[1]).toEqual([PERIOD_ID]);
    expect(callWith(query, /from teacher_student_assignments/)).toBeUndefined();
    expect(callWith(query, /insert into attendance_sessions/)?.[1]).toEqual(
      expect.arrayContaining([TEACHER_ID, KIOSK_ID]),
    );
  });

  it('docente: valida acceso al estudiante, usa su propio id, ignora el periodo pedido y marca TEACHER_MANUAL', async () => {
    const { service, query, access, client } = buildService('t-own', happyRoutes());
    query.mockImplementation(async (text: string) => {
      if (/insert into attendance_sessions/.test(text)) return { rows: [{ id: ATTENDANCE_ID }] };
      if (/select id, status::text/.test(text)) {
        return {
          rows: [{ id: ATTENDANCE_ID, status: 'MANUAL_CREATED', source: 'TEACHER_MANUAL', duration_minutes: 120 }],
        };
      }
      if (/from (students|teachers) where id/.test(text)) return { rows: [{}], rowCount: 1 };
      if (/is_active = true/.test(text)) return { rows: [{ id: PERIOD_ID }] };

      return { rows: [] };
    });

    const result = await service.createOrCorrect(
      buildUser('TEACHER'),
      buildInput({ academicPeriodId: 'otro-periodo', teacherId: TEACHER_ID }),
      { ...actor, role: 'TEACHER' },
    );

    expect(access.assertTeacherCanAccessStudent).toHaveBeenCalledWith(client, 't-own', STUDENT_ID);
    expect(callWith(query, /from academic_periods where id/)).toBeUndefined();
    expect(callWith(query, /insert into attendance_sessions/)?.[1]).toEqual(
      expect.arrayContaining(['t-own', 'TEACHER_MANUAL']),
    );
    expect(result.source).toBe('TEACHER_MANUAL');
  });

  it('propaga ROLE_FORBIDDEN si el docente no tiene al estudiante asignado y no inserta nada', async () => {
    const { service, query, access } = buildService('t-own', happyRoutes());
    access.assertTeacherCanAccessStudent.mockRejectedValue(new ApiError(403, 'ROLE_FORBIDDEN', 'no'));

    await expectApiError(service.createOrCorrect(buildUser('TEACHER'), buildInput(), actor), 403, 'ROLE_FORBIDDEN');
    expect(query).not.toHaveBeenCalled();
  });

  it('lanza 404 STUDENT_NOT_FOUND si el estudiante no existe o está inactivo', async () => {
    const { service } = buildService(null, happyRoutes([[/from students where id/, { rows: [], rowCount: 0 }]]));

    await expectApiError(service.createOrCorrect(buildUser('ADMIN'), buildInput(), actor), 404, 'STUDENT_NOT_FOUND');
  });

  it('lanza 400 ACTIVE_PERIOD_REQUIRED si no hay periodo válido', async () => {
    const { service } = buildService(
      null,
      happyRoutes([[/from academic_periods where is_active/, { rows: [] }]]),
    );

    await expectApiError(
      service.createOrCorrect(buildUser('ADMIN'), buildInput(), actor),
      400,
      'ACTIVE_PERIOD_REQUIRED',
    );
  });

  it('lanza 404 KIOSK_NOT_FOUND si el kiosko indicado no existe', async () => {
    const { service } = buildService(null, happyRoutes([[/from kiosks where id/, { rows: [], rowCount: 0 }]]));

    await expectApiError(
      service.createOrCorrect(buildUser('ADMIN'), buildInput({ kioskId: KIOSK_ID }), actor),
      404,
      'KIOSK_NOT_FOUND',
    );
  });

  it('lanza 404 TEACHER_NOT_FOUND si el docente indicado no existe', async () => {
    const { service } = buildService(null, happyRoutes([[/from teachers where id/, { rows: [], rowCount: 0 }]]));

    await expectApiError(
      service.createOrCorrect(buildUser('ADMIN'), buildInput({ teacherId: TEACHER_ID }), actor),
      404,
      'TEACHER_NOT_FOUND',
    );
  });

  it('sin docente asignado deja teacher_id nulo', async () => {
    const { service, query } = buildService(
      null,
      happyRoutes([[/from teacher_student_assignments/, { rows: [] }]]),
    );

    await service.createOrCorrect(buildUser('ADMIN'), buildInput(), actor);

    expect((callWith(query, /insert into attendance_sessions/)?.[1] as unknown[])[2]).toBeNull();
  });
});

describe('ManualRecordsService.createOrCorrect corrección', () => {
  const correctionInput = (): ManualRecordDto => buildInput({ attendanceSessionId: ATTENDANCE_ID });
  const oldRow = { id: ATTENDANCE_ID, student_id: STUDENT_ID, status: 'OPEN' };

  const correctionRoutes = (extra: Route[] = []): Route[] =>
    happyRoutes([
      ...extra,
      [/select \* from attendance_sessions/, { rows: [oldRow] }],
      [
        /select id, status::text/,
        { rows: [{ id: ATTENDANCE_ID, status: 'MANUAL_CORRECTED', source: 'ADMIN_MANUAL', duration_minutes: 120 }] },
      ],
    ]);

  it('actualiza el registro, reemplaza actividades y audita con el estado anterior', async () => {
    const { service, query, client, audit } = buildService(null, correctionRoutes());

    const result = await service.createOrCorrect(buildUser('ADMIN'), correctionInput(), actor);

    expect(result.status).toBe('MANUAL_CORRECTED');
    expect(callWith(query, /update attendance_sessions/)?.[1]).toEqual([
      ATTENDANCE_ID,
      STUDENT_ID,
      PERIOD_ID,
      TEACHER_ID,
      null,
      '2026-03-01T10:00:00.000Z',
      '2026-03-01T12:00:00.000Z',
      'ADMIN_MANUAL',
      'Olvidó marcar la salida',
      'profile-1',
    ]);
    expect(callWith(query, /delete from activities/)?.[1]).toEqual([ATTENDANCE_ID]);
    expect(callWith(query, /insert into attendance_sessions/)).toBeUndefined();
    expect(audit.record).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ action: 'ATTENDANCE_MANUAL_CORRECTED', oldData: oldRow }),
    );
  });

  it('lanza 404 ATTENDANCE_NOT_FOUND si el registro a corregir no existe', async () => {
    const { service } = buildService(
      null,
      correctionRoutes([[/select \* from attendance_sessions/, { rows: [] }]]),
    );

    await expectApiError(
      service.createOrCorrect(buildUser('ADMIN'), correctionInput(), actor),
      404,
      'ATTENDANCE_NOT_FOUND',
    );
  });

  it('docente: valida acceso también al estudiante original del registro', async () => {
    const { service, access, client } = buildService('t-own', correctionRoutes());

    await service.createOrCorrect(buildUser('TEACHER'), correctionInput(), actor);

    expect(access.assertTeacherCanAccessStudent).toHaveBeenCalledTimes(2);
    expect(access.assertTeacherCanAccessStudent).toHaveBeenLastCalledWith(client, 't-own', STUDENT_ID);
  });

  it('docente: no puede mover el registro a otro estudiante (403 ROLE_FORBIDDEN) y no actualiza', async () => {
    const { service, query } = buildService(
      't-own',
      correctionRoutes([
        [/select \* from attendance_sessions/, { rows: [{ ...oldRow, student_id: 'otro-estudiante' }] }],
      ]),
    );

    await expectApiError(
      service.createOrCorrect(buildUser('TEACHER'), correctionInput(), actor),
      403,
      'ROLE_FORBIDDEN',
    );
    expect(callWith(query, /update attendance_sessions/)).toBeUndefined();
  });

  it('ADMIN sí puede cambiar el estudiante de un registro existente', async () => {
    const { service, query } = buildService(
      null,
      correctionRoutes([
        [/select \* from attendance_sessions/, { rows: [{ ...oldRow, student_id: 'otro-estudiante' }] }],
      ]),
    );

    await service.createOrCorrect(buildUser('ADMIN'), correctionInput(), actor);

    expect(callWith(query, /update attendance_sessions/)?.[0]).toMatch(
      /schedule_observation = case when student_id = \$2 and date_trunc\('minute', entry_at\) = .* then schedule_observation end/,
    );
  });
});
