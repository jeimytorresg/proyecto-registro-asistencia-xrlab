import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { MessagedResponse } from '../common/messaged-response';
import { KioskController } from './kiosk.controller';
import type { CloseSessionDto, OpenSessionDto, QrBatchDto } from './kiosk.schemas';
import type { KioskService } from './kiosk.service';

const user = { id: 'u-1', role: 'TEACHER', profile: { id: 'profile-1' } } as unknown as AuthenticatedUser;
const expectedActor = { userProfileId: 'profile-1', role: 'TEACHER', requestId: 'req-1' };

function buildController() {
  const kiosk = { openSession: jest.fn(), closeSession: jest.fn(), createQrBatch: jest.fn() };
  const controller = new KioskController(kiosk as unknown as KioskService);

  return { controller, kiosk };
}

describe('KioskController', () => {
  it('open informa "abierta" cuando la sesión es nueva', async () => {
    const { controller, kiosk } = buildController();
    kiosk.openSession.mockResolvedValue({ session: { id: 's-1' }, reused: false });

    const response = await controller.open({ kioskCode: 'K-1' } as unknown as OpenSessionDto, user, 'req-1');

    expect(kiosk.openSession).toHaveBeenCalledWith('K-1', expectedActor);
    expect(response).toBeInstanceOf(MessagedResponse);
    expect(response.message).toBe('Sesión de kiosko abierta.');
    expect(response.data).toEqual({ session: { id: 's-1' }, reused: false });
  });

  it('open informa "reutilizada" cuando ya había una sesión abierta', async () => {
    const { controller, kiosk } = buildController();
    kiosk.openSession.mockResolvedValue({ session: { id: 's-1' }, reused: true });

    const response = await controller.open({ kioskCode: 'K-1' } as unknown as OpenSessionDto, user, 'req-1');

    expect(response.message).toBe('Sesión de kiosko reutilizada.');
  });

  it('close delega con el id de sesión y el actor, y devuelve lo del servicio', async () => {
    const { controller, kiosk } = buildController();
    kiosk.closeSession.mockResolvedValue({ session: { id: 's-1' } });

    await expect(controller.close({ kioskSessionId: 's-1' } as unknown as CloseSessionDto, user, 'req-1')).resolves.toEqual({
      session: { id: 's-1' },
    });
    expect(kiosk.closeSession).toHaveBeenCalledWith('s-1', expectedActor);
  });

  it('qrBatch pide el lote con la sesión y la duración indicadas', async () => {
    const { controller, kiosk } = buildController();
    kiosk.createQrBatch.mockResolvedValue({ tokens: [] });

    await expect(
      controller.qrBatch({ kioskSessionId: 's-1', batchSeconds: 60 } as unknown as QrBatchDto),
    ).resolves.toEqual({ tokens: [] });
    expect(kiosk.createQrBatch).toHaveBeenCalledWith('s-1', 60);
  });
});
