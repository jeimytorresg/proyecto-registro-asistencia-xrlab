import {
  formatMinutes,
  hasOverlaps,
  MAX_BLOCKS,
  scheduleProblems,
  weeklyMinutes,
} from './schedule-validation';

const block = (dayOfWeek: number, startTime: string, endTime: string) => ({ dayOfWeek, startTime, endTime });

describe('schedule-validation', () => {
  it('suma los minutos semanales', () => {
    expect(weeklyMinutes([block(1, '08:00', '12:00'), block(3, '14:00', '15:30')])).toBe(330);
  });

  it('formatea los minutos', () => {
    expect(formatMinutes(45)).toBe('45 min');
    expect(formatMinutes(180)).toBe('3 h');
    expect(formatMinutes(330)).toBe('5 h 30 min');
  });

  it('acepta un horario válido', () => {
    expect(scheduleProblems([block(1, '08:00', '12:00'), block(2, '08:00', '12:00')])).toEqual([]);
  });

  it('pide al menos una franja', () => {
    expect(scheduleProblems([])).toEqual(['Agrega al menos una franja de horario.']);
  });

  it('rechaza franjas incompletas', () => {
    expect(scheduleProblems([block(1, '', '12:00')])).toEqual([
      'Completa la hora de inicio y de fin de cada franja.',
    ]);
  });

  it('rechaza franjas de menos de 30 minutos o con el fin antes del inicio', () => {
    expect(scheduleProblems([block(1, '08:00', '08:20')])).toHaveLength(1);
    expect(scheduleProblems([block(1, '10:00', '09:00')])).toHaveLength(1);
  });

  it('detecta franjas que se cruzan solo dentro del mismo día', () => {
    expect(hasOverlaps([block(1, '08:00', '10:00'), block(1, '09:00', '11:00')])).toBe(true);
    expect(hasOverlaps([block(1, '08:00', '10:00'), block(2, '09:00', '11:00')])).toBe(false);
    expect(hasOverlaps([block(1, '08:00', '10:00'), block(1, '10:00', '11:00')])).toBe(false);
    expect(scheduleProblems([block(1, '08:00', '10:00'), block(1, '09:00', '11:00')])).toContain(
      'Hay franjas del mismo día que se cruzan.',
    );
  });

  it('limita la cantidad de franjas', () => {
    const many = Array.from({ length: MAX_BLOCKS + 1 }, () => block(1, '08:00', '09:00'));

    expect(scheduleProblems(many)).toEqual([`El horario admite como máximo ${MAX_BLOCKS} franjas.`]);
  });

  it('limita el total semanal a 70 horas', () => {
    const blocks = Array.from({ length: 7 }, (_, index) => block(index + 1, '00:00', '10:00'));

    expect(scheduleProblems(blocks)).toEqual([]);
    expect(scheduleProblems([...blocks, block(1, '12:00', '13:00')])).toContain(
      'El total semanal debe estar entre 30 minutos y 70 horas.',
    );
  });
});
