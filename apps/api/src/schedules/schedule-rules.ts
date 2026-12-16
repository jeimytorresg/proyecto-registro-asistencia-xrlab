export const SCHEDULE_TOLERANCE_MINUTES = 30;
export const MIN_BLOCK_MINUTES = 30;
export const MIN_WEEKLY_MINUTES = 30;
export const MAX_WEEKLY_MINUTES = 70 * 60;
export const MAX_BLOCKS = 21;

export interface ScheduleBlock {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

export interface LocalParts {
  isoDow: number;
  minutesOfDay: number;
  localDate: string;
}

export interface EntryEvaluation {
  withinSchedule: boolean;
  matchedBlock: ScheduleBlock | null;
  nearestBlockToday: ScheduleBlock | null;
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ISO_DOW: Readonly<Record<string, number>> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function isValidTime(value: string): boolean {
  return TIME.test(value);
}

export function toMinutes(time: string): number {
  const match = TIME.exec(time);

  if (!match) {
    throw new Error(`Hora inválida: ${time}`);
  }

  return Number(match[1]) * 60 + Number(match[2]);
}

export function blockMinutes(block: ScheduleBlock): number {
  return toMinutes(block.endTime) - toMinutes(block.startTime);
}

export function weeklyMinutes(blocks: readonly ScheduleBlock[]): number {
  return blocks.reduce((total, block) => total + blockMinutes(block), 0);
}

export function findOverlaps(blocks: readonly ScheduleBlock[]): Array<[ScheduleBlock, ScheduleBlock]> {
  const sorted = [...blocks].sort(
    (a, b) => a.dayOfWeek - b.dayOfWeek || toMinutes(a.startTime) - toMinutes(b.startTime),
  );
  const overlaps: Array<[ScheduleBlock, ScheduleBlock]> = [];

  for (let index = 1; index < sorted.length; index++) {
    const previous = sorted[index - 1]!;
    const current = sorted[index]!;

    if (previous.dayOfWeek === current.dayOfWeek && toMinutes(current.startTime) < toMinutes(previous.endTime)) {
      overlaps.push([previous, current]);
    }
  }

  return overlaps;
}

export function scheduleProblems(blocks: readonly ScheduleBlock[]): string[] {
  if (blocks.length === 0) {
    return ['Agrega al menos un bloque de horario.'];
  }

  if (blocks.length > MAX_BLOCKS) {
    return [`El horario admite como máximo ${MAX_BLOCKS} bloques.`];
  }

  const problems: string[] = [];

  for (const block of blocks) {
    if (!isValidTime(block.startTime) || !isValidTime(block.endTime)) {
      problems.push('Las horas deben tener el formato HH:MM.');
      continue;
    }

    if (blockMinutes(block) < MIN_BLOCK_MINUTES) {
      problems.push(
        `El bloque de ${block.startTime} a ${block.endTime} debe durar al menos ${MIN_BLOCK_MINUTES} minutos ` +
          'y terminar después de empezar.',
      );
    }
  }

  if (problems.length > 0) {
    return problems;
  }

  if (findOverlaps(blocks).length > 0) {
    problems.push('Hay bloques del mismo día que se cruzan.');
  }

  const total = weeklyMinutes(blocks);

  if (total < MIN_WEEKLY_MINUTES || total > MAX_WEEKLY_MINUTES) {
    problems.push('El total semanal debe estar entre 30 minutos y 70 horas.');
  }

  return problems;
}

export function toLocalParts(date: Date, timeZone: string): LocalParts {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );

  return {
    isoDow: ISO_DOW[parts['weekday'] ?? ''] ?? 1,
    minutesOfDay: Number(parts['hour']) * 60 + Number(parts['minute']),
    localDate: `${parts['year']}-${parts['month']}-${parts['day']}`,
  };
}

export function evaluateEntry(
  blocks: readonly ScheduleBlock[],
  entryAt: Date,
  timeZone: string,
  toleranceMinutes = SCHEDULE_TOLERANCE_MINUTES,
): EntryEvaluation {
  const local = toLocalParts(entryAt, timeZone);
  const today = blocks.filter((block) => block.dayOfWeek === local.isoDow);
  const matchedBlock =
    today.find(
      (block) =>
        local.minutesOfDay >= toMinutes(block.startTime) - toleranceMinutes &&
        local.minutesOfDay < toMinutes(block.endTime),
    ) ?? null;

  return { withinSchedule: matchedBlock !== null, matchedBlock, nearestBlockToday: nearest(today, local.minutesOfDay) };
}

function nearest(blocks: readonly ScheduleBlock[], minutesOfDay: number): ScheduleBlock | null {
  let best: ScheduleBlock | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const block of blocks) {
    const start = toMinutes(block.startTime);
    const end = toMinutes(block.endTime);
    const distance = minutesOfDay < start ? start - minutesOfDay : minutesOfDay >= end ? minutesOfDay - end : 0;

    if (distance < bestDistance) {
      best = block;
      bestDistance = distance;
    }
  }

  return best;
}
