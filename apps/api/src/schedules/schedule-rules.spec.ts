import {
  evaluateEntry,
  findOverlaps,
  MAX_BLOCKS,
  type ScheduleBlock,
  scheduleProblems,
  toLocalParts,
  toMinutes,
  weeklyMinutes,
} from './schedule-rules';

const TZ = 'America/Guayaquil';
const block = (dayOfWeek = 1, startTime = '08:00', endTime = '10:00'): ScheduleBlock => ({
  dayOfWeek,
  startTime,
  endTime,
});
const mondayAt = (time: string) => {
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 10, 30, hours! + 5, minutes));
};

describe('schedule-rules', () => {
  it('convierte HH:MM a minutos y rechaza formatos inválidos', () => {
    expect(toMinutes('00:00')).toBe(0);
    expect(toMinutes('08:30')).toBe(510);
    expect(toMinutes('23:59')).toBe(1439);
    expect(() => toMinutes('24:00')).toThrow('Hora inválida');
    expect(() => toMinutes('8:30')).toThrow('Hora inválida');
  });

  it('suma los minutos de la semana', () => {
    expect(weeklyMinutes([block(), block(3, '14:00', '17:30')])).toBe(120 + 210);
  });

  it('detecta bloques que se cruzan el mismo día, pero no los que solo se tocan', () => {
    expect(findOverlaps([block(1, '08:00', '10:00'), block(1, '09:30', '11:00')])).toHaveLength(1);
    expect(findOverlaps([block(1, '08:00', '10:00'), block(1, '10:00', '12:00')])).toHaveLength(0);
    expect(findOverlaps([block(1, '08:00', '10:00'), block(2, '08:00', '10:00')])).toHaveLength(0);
  });

  describe('scheduleProblems', () => {
    it('acepta un horario válido', () => {
      expect(scheduleProblems([block(), block(2, '14:00', '18:00')])).toEqual([]);
    });

    it.each<[string, ScheduleBlock[], RegExp]>([
      ['sin bloques', [], /al menos un bloque/],
      ['demasiados bloques', Array.from({ length: MAX_BLOCKS + 1 }, () => block()), /como máximo/],
      ['hora mal escrita', [block(1, '8:00', '10:00')], /HH:MM/],
      ['bloque corto', [block(1, '08:00', '08:20')], /al menos 30 minutos/],
      ['fin antes del inicio', [block(1, '10:00', '08:00')], /terminar después/],
      ['bloques cruzados', [block(1, '08:00', '10:00'), block(1, '09:00', '11:00')], /se cruzan/],
      ['más de 70 h', [1, 2, 3, 4, 5, 6].map((day) => block(day, '00:00', '12:00')), /70 horas/],
    ])('rechaza %s', (_name, blocks, message) => {
      expect(scheduleProblems(blocks).join(' ')).toMatch(message);
    });
  });

  it('toLocalParts usa la zona horaria (23:30 local es el día siguiente en UTC)', () => {
    const lateMonday = new Date('2026-12-01T04:30:00.000Z');

    expect(toLocalParts(lateMonday, TZ)).toEqual({ isoDow: 1, minutesOfDay: 23 * 60 + 30, localDate: '2026-11-30' });
    expect(toLocalParts(lateMonday, 'UTC')).toEqual({ isoDow: 2, minutesOfDay: 4 * 60 + 30, localDate: '2026-12-01' });
    expect(toLocalParts(new Date('2026-12-06T15:00:00.000Z'), TZ).isoDow).toBe(7);
  });

  describe('evaluateEntry (lunes 08:00-10:00 y 14:00-16:00, tolerancia 30 min)', () => {
    const blocks = [block(1, '08:00', '10:00'), block(1, '14:00', '16:00'), block(3, '08:00', '10:00')];

    it.each([
      ['07:30', true],
      ['07:29', false],
      ['08:00', true],
      ['09:50', true],
      ['09:59', true],
      ['10:00', false],
      ['13:30', true],
      ['12:00', false],
    ])('a las %s → dentro: %s', (time, within) => {
      expect(evaluateEntry(blocks, mondayAt(time), TZ).withinSchedule).toBe(within);
    });

    it('informa el bloque que coincide y el más cercano del día', () => {
      expect(evaluateEntry(blocks, mondayAt('08:15'), TZ).matchedBlock).toEqual(block(1, '08:00', '10:00'));
      expect(evaluateEntry(blocks, mondayAt('12:30'), TZ)).toEqual({
        withinSchedule: false,
        matchedBlock: null,
        nearestBlockToday: block(1, '14:00', '16:00'),
      });
      expect(evaluateEntry(blocks, mondayAt('10:20'), TZ).nearestBlockToday).toEqual(block(1, '08:00', '10:00'));
    });

    it('un día sin bloques queda fuera y sin bloque cercano', () => {
      const tuesday = new Date(mondayAt('08:00').getTime() + 24 * 60 * 60 * 1000);

      expect(evaluateEntry(blocks, tuesday, TZ)).toEqual({
        withinSchedule: false,
        matchedBlock: null,
        nearestBlockToday: null,
      });
    });

    it('acepta otra tolerancia', () => {
      expect(evaluateEntry(blocks, mondayAt('07:45'), TZ, 10).withinSchedule).toBe(false);
    });
  });
});
