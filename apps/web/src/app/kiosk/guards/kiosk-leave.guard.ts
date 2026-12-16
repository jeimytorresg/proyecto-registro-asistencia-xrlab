import type { CanDeactivateFn } from '@angular/router';

export interface LeaveConfirmable {
  canLeave(): boolean | Promise<boolean>;
}

export const kioskLeaveGuard: CanDeactivateFn<LeaveConfirmable> = (component) =>
  component.canLeave();
