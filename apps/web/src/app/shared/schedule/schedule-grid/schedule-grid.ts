import {
  ChangeDetectionStrategy,
  Component,
  computed,
  HostListener,
  input,
  output,
  signal,
} from '@angular/core';
import type { ScheduleBlock } from '../../../core/models/schedule.models';
import { cellKey, cellsToBlocks, blocksToCells, GRID_HOURS, hourText, paintCells, PALETTE_SIZE } from '../schedule-grid';
import { DAYS } from '../schedule-validation';

const SHORT_DAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

/**
 * Cuadrícula semanal de 09:00 a 20:00, una fila por hora. Cada bloque de horas seguidas tiene su color.
 * De solo lectura muestra un horario; con `editable` se pinta con clics o arrastrando.
 */
@Component({
  selector: 'app-schedule-grid',
  templateUrl: './schedule-grid.html',
  styleUrl: './schedule-grid.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScheduleGrid {
  readonly blocks = input<readonly ScheduleBlock[]>([]);
  readonly editable = input(false);
  readonly blocksChange = output<ScheduleBlock[]>();

  readonly days = DAYS.map((day, index) => ({ ...day, short: SHORT_DAYS[index] ?? day.label }));
  readonly hours = GRID_HOURS;
  readonly hourText = hourText;
  readonly cellKey = cellKey;

  /** Horas pintadas por la persona; mientras no toque nada se usan las de `blocks`. */
  private readonly edited = signal<Set<string> | null>(null);
  readonly cells = computed(() => this.edited() ?? blocksToCells(this.blocks()));
  readonly painted = computed(() => paintCells(this.cells()));

  private dragMode: boolean | null = null;

  colorClass(key: string): string {
    const cell = this.painted().get(key);

    return cell ? `on c${cell.block % PALETTE_SIZE}` : '';
  }

  /** Ratón, dedo o lápiz: el primer toque decide si se pinta o se borra mientras se arrastra. */
  start(event: PointerEvent, key: string): void {
    if (!this.editable()) {
      return;
    }

    event.preventDefault();
    this.dragMode = !this.cells().has(key);
    this.apply(key, this.dragMode);
  }

  enter(key: string): void {
    if (this.editable() && this.dragMode !== null) {
      this.apply(key, this.dragMode);
    }
  }

  /** Teclado (Enter o Espacio): un `click` sin puntero. */
  keyboard(event: MouseEvent, key: string): void {
    if (this.editable() && event.detail === 0) {
      this.apply(key, !this.cells().has(key));
    }
  }

  @HostListener('document:pointerup')
  @HostListener('document:pointercancel')
  stop(): void {
    this.dragMode = null;
  }

  private apply(key: string, on: boolean): void {
    const next = new Set(this.cells());

    if (on === next.has(key)) {
      return;
    }

    if (on) {
      next.add(key);
    } else {
      next.delete(key);
    }

    this.edited.set(next);
    this.blocksChange.emit(cellsToBlocks(next));
  }
}
