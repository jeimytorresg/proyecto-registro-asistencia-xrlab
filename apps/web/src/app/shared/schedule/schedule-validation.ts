import type { ScheduleBlock } from '../../core/models/schedule.models';

/** Mismos límites que la API (`schedule-rules.ts`): así el error sale antes de enviar. */
export const MIN_BLOCK_MINUTES = 30;
export const MIN_WEEKLY_MINUTES = 30;
export const MAX_WEEKLY_MINUTES = 70 * 60;
export const MAX_BLOCKS = 21;

export const DAYS: ReadonlyArray<{ number: number; label: string }> = [
  { number: 1, label: 'Lunes' },
  { number: 2, label: 'Martes' },
  { number: 3, label: 'Miércoles' },
  { number: 4, label: 'Jueves' },
  { number: 5, label: 'Viernes' },
  { number: 6, label: 'Sábado' },
  { number: 7, label: 'Domingo' },
];

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function toMinutes(time: string): number | null {
  const match = TIME.exec(time);

  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function blockMinutes(block: ScheduleBlock): number {
  const start = toMinutes(block.startTime);
  const end = toMinutes(block.endTime);

  return start === null || end === null ? 0 : end - start;
}

export function weeklyMinutes(blocks: readonly ScheduleBlock[]): number {
  return blocks.reduce((total, block) => total + Math.max(0, blockMinutes(block)), 0);
}

/** "12 h 30 min", "45 min", "3 h". */
export function formatMinutes(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;

  if (hours === 0) {
    return `${minutes} min`;
  }

  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}

export function hasOverlaps(blocks: readonly ScheduleBlock[]): boolean {
  const sorted = [...blocks].sort(
    (a, b) => a.dayOfWeek - b.dayOfWeek || (toMinutes(a.startTime) ?? 0) - (toMinutes(b.startTime) ?? 0),
  );

  return sorted.some((current, index) => {
    const previous = sorted[index - 1];

    return (
      previous !== undefined &&
      previous.dayOfWeek === current.dayOfWeek &&
      (toMinutes(current.startTime) ?? 0) < (toMinutes(previous.endTime) ?? 0)
    );
  });
}

/** Problemas del horario, con el mismo criterio y casi las mismas palabras que la API. */
export function scheduleProblems(blocks: readonly ScheduleBlock[]): string[] {
  if (blocks.length === 0) {
    return ['Agrega al menos una franja de horario.'];
  }

  if (blocks.length > MAX_BLOCKS) {
    return [`El horario admite como máximo ${MAX_BLOCKS} franjas.`];
  }

  const problems: string[] = [];

  for (const block of blocks) {
    if (toMinutes(block.startTime) === null || toMinutes(block.endTime) === null) {
      problems.push('Completa la hora de inicio y de fin de cada franja.');
      break;
    }
  }

  if (problems.length > 0) {
    return problems;
  }

  for (const block of blocks) {
    if (blockMinutes(block) < MIN_BLOCK_MINUTES) {
      problems.push(
        `La franja de ${block.startTime} a ${block.endTime} debe durar al menos ${MIN_BLOCK_MINUTES} minutos y terminar después de empezar.`,
      );
    }
  }

  if (problems.length > 0) {
    return problems;
  }

  if (hasOverlaps(blocks)) {
    problems.push('Hay franjas del mismo día que se cruzan.');
  }

  const total = weeklyMinutes(blocks);

  if (total < MIN_WEEKLY_MINUTES || total > MAX_WEEKLY_MINUTES) {
    problems.push('El total semanal debe estar entre 30 minutos y 70 horas.');
  }

  return problems;
}
