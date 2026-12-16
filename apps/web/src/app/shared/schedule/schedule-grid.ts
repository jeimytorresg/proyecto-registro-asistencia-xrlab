import type { ScheduleBlock } from '../../core/models/schedule.models';

/** El laboratorio atiende de 09:00 a 20:00; la cuadrícula tiene una fila por hora. */
export const GRID_START_HOUR = 9;
export const GRID_END_HOUR = 20;
export const GRID_HOURS: readonly number[] = Array.from(
  { length: GRID_END_HOUR - GRID_START_HOUR },
  (_, index) => GRID_START_HOUR + index,
);

export const cellKey = (day: number, hour: number): string => `${day}-${hour}`;

export function hourText(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

function minutesOf(time: string): number {
  const [hours = '0', minutes = '0'] = time.split(':');

  return Number(hours) * 60 + Number(minutes);
}

/** Las horas de la cuadrícula que un bloque cubre completas (lo que queda fuera de la cuadrícula no se pinta). */
export function blocksToCells(blocks: readonly ScheduleBlock[]): Set<string> {
  const cells = new Set<string>();

  for (const block of blocks) {
    for (const hour of GRID_HOURS) {
      if (minutesOf(block.startTime) <= hour * 60 && minutesOf(block.endTime) >= (hour + 1) * 60) {
        cells.add(cellKey(block.dayOfWeek, hour));
      }
    }
  }

  return cells;
}

/** Une las horas seguidas de cada día en un solo bloque, ordenado por día y hora. */
export function cellsToBlocks(cells: ReadonlySet<string>): ScheduleBlock[] {
  const blocks: ScheduleBlock[] = [];

  for (let day = 1; day <= 7; day++) {
    let start: number | null = null;

    for (const hour of [...GRID_HOURS, GRID_END_HOUR]) {
      const on = hour < GRID_END_HOUR && cells.has(cellKey(day, hour));

      if (on && start === null) {
        start = hour;
      } else if (!on && start !== null) {
        blocks.push({ dayOfWeek: day, startTime: hourText(start), endTime: hourText(hour) });
        start = null;
      }
    }
  }

  return blocks;
}

export interface PaintedCell {
  /** Índice del bloque en la semana: define el color (se repite cada `PALETTE_SIZE`). */
  block: number;
  /** Primera hora del bloque: lleva el rótulo con el rango. */
  first: boolean;
  label: string;
}

export const PALETTE_SIZE = 6;

/** Qué bloque pinta cada hora encendida, para dar un color por bloque. */
export function paintCells(cells: ReadonlySet<string>): Map<string, PaintedCell> {
  const painted = new Map<string, PaintedCell>();

  cellsToBlocks(cells).forEach((block, index) => {
    const startHour = minutesOf(block.startTime) / 60;
    const endHour = minutesOf(block.endTime) / 60;

    for (let hour = startHour; hour < endHour; hour++) {
      painted.set(cellKey(block.dayOfWeek, hour), {
        block: index,
        first: hour === startHour,
        label: `${startHour}–${endHour}`,
      });
    }
  });

  return painted;
}
