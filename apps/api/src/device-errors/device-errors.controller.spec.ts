import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { DeviceErrorsAdminController, DeviceErrorsController } from './device-errors.controller';
import type { DeviceErrorDto } from './device-errors.schemas';
import type { DeviceErrorsService } from './device-errors.service';

describe('DeviceErrors controllers', () => {
  const service = {
    record: jest.fn().mockResolvedValue({ stored: true }),
    list: jest.fn().mockResolvedValue({ rows: [], total: 0, limit: 50, offset: 0 }),
    summary: jest.fn().mockResolvedValue([]),
  };
  const deviceErrors = service as unknown as DeviceErrorsService;

  it('el estudiante reporta con su perfil y el request id', async () => {
    const user = { profile: { id: 'u-1' } } as unknown as AuthenticatedUser;
    const body = { context: 'CAMERA_START' } as DeviceErrorDto;

    await expect(new DeviceErrorsController(deviceErrors).report(body, user, 'req-1')).resolves.toEqual({
      stored: true,
    });
    expect(service.record).toHaveBeenCalledWith('u-1', body, 'req-1');
  });

  it('el admin lista y resume', async () => {
    const controller = new DeviceErrorsAdminController(deviceErrors);

    await controller.list({ limit: 10 });
    await controller.summary({});

    expect(service.list).toHaveBeenCalledWith({ limit: 10 });
    expect(service.summary).toHaveBeenCalledWith({});
  });
});
