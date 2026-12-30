import { isLabOpen } from './kiosk-hours';

function at(hours: number, minutes: number): number {
  return new Date(2026, 11, 21, hours, minutes).getTime();
}

describe('isLabOpen', () => {
  it.each([
    [8, 29, false],
    [8, 30, true],
    [14, 0, true],
    [20, 29, true],
    [20, 30, false],
    [3, 0, false],
  ])('a las %i:%i responde %s', (hours, minutes, expected) => {
    expect(isLabOpen(at(hours, minutes))).toBe(expected);
  });
});
