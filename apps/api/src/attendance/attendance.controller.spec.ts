import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { MessagedResponse } from '../common/messaged-response';
import { AttendanceController } from './attendance.controller';
import type { AttendanceObservationService } from './attendance-observation.service';
import type { AttendanceExitDto, AttendanceScanDto } from './attendance.schemas';
import type { AttendanceService } from './attendance.service';

const user = { id: 'u-1', role: 'STUDENT', profile: { id: 'profile-1' } } as unknown as AuthenticatedUser;

function buildController() {
  const attendance = { scan: jest.fn(), completeExit: jest.fn() };
  const observations = { submit: jest.fn() };
  const controller = new AttendanceController(
    attendance as unknown as AttendanceService,
    observations as unknown as AttendanceObservationService,
  );

  return { controller, attendance, observations };
}

describe('AttendanceController', () => {
  it('scan delega con el perfil, el request id y la info del cliente, y usa el mensaje del servicio', async () => {
    const { controller, attendance } = buildController();
    attendance.scan.mockResolvedValue({ message: 'Entrada registrada.', id: 'a-1' });
    const body = { qrToken: 'qr-1', clientInfo: { platform: 'web' } } as unknown as AttendanceScanDto;

    const response = await controller.scan(body, user, 'req-1');

    expect(attendance.scan).toHaveBeenCalledWith('qr-1', {
      userProfileId: 'profile-1',
      requestId: 'req-1',
      clientInfo: { platform: 'web' },
    });
    expect(response).toBeInstanceOf(MessagedResponse);
    expect(response.message).toBe('Entrada registrada.');
    expect(response.data).toEqual({ message: 'Entrada registrada.', id: 'a-1' });
  });

  it('exit pasa el cuerpo completo al servicio y usa su mensaje', async () => {
    const { controller, attendance } = buildController();
    attendance.completeExit.mockResolvedValue({ message: 'Salida registrada.' });
    const body = { attendanceId: 'a-1', activities: [], clientInfo: { platform: 'web' } } as unknown as AttendanceExitDto;

    const response = await controller.exit(body, user, 'req-2');

    expect(attendance.completeExit).toHaveBeenCalledWith(body, {
      userProfileId: 'profile-1',
      requestId: 'req-2',
      clientInfo: { platform: 'web' },
    });
    expect(response.message).toBe('Salida registrada.');
  });

  it('submitObservation delega con el perfil del estudiante y el id del registro', async () => {
    const { controller, observations } = buildController();
    observations.submit.mockResolvedValue({ attendanceSessionId: 'a-1', teacherNotified: true });

    const result = await controller.submitObservation('a-1', { observation: 'Vine a practicar' }, user, 'req-4');

    expect(observations.submit).toHaveBeenCalledWith('profile-1', 'a-1', 'Vine a practicar', 'req-4');
    expect(result).toEqual({ attendanceSessionId: 'a-1', teacherNotified: true });
  });

  it('propaga el error del servicio sin envolverlo', async () => {
    const { controller, attendance } = buildController();
    attendance.scan.mockRejectedValue(new Error('QR vencido'));

    await expect(controller.scan({ qrToken: 'x' } as unknown as AttendanceScanDto, user, 'req-3')).rejects.toThrow('QR vencido');
  });
});
