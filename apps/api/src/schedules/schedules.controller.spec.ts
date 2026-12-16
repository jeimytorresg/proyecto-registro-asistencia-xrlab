import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { SchedulesAdminController, StudentScheduleController } from './schedules.controller';
import { changeScheduleSchema, declareScheduleSchema, scheduleListQuerySchema } from './schedules.schemas';
import type { SchedulesService } from './schedules.service';

const user = { role: 'ADMIN', profile: { id: 'u-1' } } as unknown as AuthenticatedUser;
const blocks = [{ dayOfWeek: 1, startTime: '08:00', endTime: '10:00' }];

describe('schedules controllers', () => {
  const schedules = {
    home: jest.fn(),
    declareOwn: jest.fn(),
    listStatus: jest.fn(),
    getForStudent: jest.fn(),
    changeByStaff: jest.fn(),
  };
  const service = schedules as unknown as SchedulesService;

  it('el estudiante ve su pantalla y declara su horario', async () => {
    const controller = new StudentScheduleController(service);

    await controller.me(user);
    await controller.declare({ blocks }, user, 'req-1');

    expect(schedules.home).toHaveBeenCalledWith('u-1');
    expect(schedules.declareOwn).toHaveBeenCalledWith('u-1', { blocks }, 'req-1');
  });

  it('el admin lista, consulta y cambia horarios', async () => {
    const controller = new SchedulesAdminController(service);
    const query = { missingOnly: false, limit: 50, offset: 0 };

    await controller.list(query, user);
    await controller.get('st-1', user);
    await controller.change('st-1', { blocks, reason: 'Cambio de turno' }, user, 'req-1');

    expect(schedules.listStatus).toHaveBeenCalledWith(user, query);
    expect(schedules.getForStudent).toHaveBeenCalledWith(user, 'st-1');
    expect(schedules.changeByStaff).toHaveBeenCalledWith({ user, requestId: 'req-1' }, 'st-1', {
      blocks,
      reason: 'Cambio de turno',
    });
  });
});

describe('schedules schemas', () => {
  it('valida los bloques con las mismas reglas que el formulario', () => {
    expect(declareScheduleSchema.safeParse({ blocks }).success).toBe(true);
    expect(declareScheduleSchema.safeParse({ blocks: [] }).success).toBe(false);

    const crossed = declareScheduleSchema.safeParse({
      blocks: [...blocks, { dayOfWeek: 1, startTime: '09:00', endTime: '11:00' }],
    });
    expect(crossed.success).toBe(false);
    expect(crossed.error?.issues[0]?.message).toMatch(/se cruzan/);
    expect(
      declareScheduleSchema.safeParse({ blocks: [{ dayOfWeek: 8, startTime: '08:00', endTime: '10:00' }] }).success,
    ).toBe(false);
  });

  it('el cambio exige un motivo', () => {
    expect(changeScheduleSchema.safeParse({ blocks, reason: 'ok' }).success).toBe(false);
    expect(changeScheduleSchema.safeParse({ blocks, reason: '  Cambio de turno  ' }).data?.reason).toBe(
      'Cambio de turno',
    );
  });

  it('la lista acepta missingOnly como texto y pone valores por defecto', () => {
    expect(scheduleListQuerySchema.parse({})).toEqual({ missingOnly: false, limit: 50, offset: 0 });
    expect(scheduleListQuerySchema.parse({ missingOnly: 'true', limit: '10' })).toEqual(
      expect.objectContaining({ missingOnly: true, limit: 10 }),
    );
    expect(scheduleListQuerySchema.safeParse({ missingOnly: 'si' }).success).toBe(false);
  });
});
