import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { kioskLeaveGuard, type LeaveConfirmable } from './kiosk-leave.guard';

function leave(component: LeaveConfirmable): unknown {
  return kioskLeaveGuard(
    component,
    {} as ActivatedRouteSnapshot,
    {} as RouterStateSnapshot,
    {} as RouterStateSnapshot,
  );
}

describe('kioskLeaveGuard', () => {
  it('deja salir cuando el kiosko lo permite', async () => {
    await expect(leave({ canLeave: () => Promise.resolve(true) })).resolves.toBe(true);
  });

  it('se queda en el kiosko si no se desbloqueó', async () => {
    await expect(leave({ canLeave: () => Promise.resolve(false) })).resolves.toBe(false);
  });
});
