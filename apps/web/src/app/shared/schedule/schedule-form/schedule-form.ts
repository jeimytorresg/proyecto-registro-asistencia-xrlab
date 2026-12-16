import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import type { ScheduleBlock } from '../../../core/models/schedule.models';
import { Alert } from '../../ui';
import { ScheduleGrid } from '../schedule-grid/schedule-grid';
import { formatMinutes, scheduleProblems, weeklyMinutes } from '../schedule-validation';

export interface ScheduleSubmission {
  blocks: ScheduleBlock[];
  /** Solo en modo `change`. */
  reason: string | null;
}

const MIN_REASON = 5;

/**
 * Formulario del horario semanal: se pintan en la cuadrícula las horas (09:00 a 20:00) en que se va al
 * laboratorio. Lo usan el estudiante (declara su horario) y el panel (crea o cambia el de un estudiante, con motivo).
 */
@Component({
  selector: 'app-schedule-form',
  imports: [Alert, ScheduleGrid],
  templateUrl: './schedule-form.html',
  styleUrl: './schedule-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScheduleForm {
  readonly mode = input<'declare' | 'change'>('declare');
  readonly initialBlocks = input<readonly ScheduleBlock[]>([]);
  readonly busy = input(false);
  readonly submitLabel = input('Guardar horario');
  readonly error = input<string | null>(null);

  readonly submitted = output<ScheduleSubmission>();
  readonly cancelled = output<void>();

  /** Lo pintado hasta ahora; null mientras no se haya tocado la cuadrícula (vale `initialBlocks`). */
  private readonly painted = signal<ScheduleBlock[] | null>(null);
  readonly reason = signal('');
  readonly attempted = signal(false);

  private readonly blocks = computed(() => this.painted() ?? this.initialBlocks());

  readonly total = computed(() => formatMinutes(weeklyMinutes(this.blocks())));
  readonly problems = computed(() => scheduleProblems(this.blocks()));
  readonly reasonProblem = computed(() =>
    this.mode() === 'change' && this.reason().trim().length < MIN_REASON
      ? `Escribe el motivo (al menos ${MIN_REASON} caracteres).`
      : null,
  );

  /** Lo que se muestra tras intentar guardar: nada antes, para no regañar mientras se pinta. */
  readonly visibleProblems = computed(() => {
    if (!this.attempted()) {
      return [];
    }

    const reasonProblem = this.reasonProblem();

    return [...this.problems(), ...(reasonProblem ? [reasonProblem] : [])];
  });

  onPainted(blocks: ScheduleBlock[]): void {
    this.painted.set(blocks);
  }

  setReason(event: Event): void {
    this.reason.set((event.target as HTMLTextAreaElement).value);
  }

  submit(event: Event): void {
    event.preventDefault();

    if (this.busy()) {
      return;
    }

    this.attempted.set(true);

    if (this.problems().length > 0 || this.reasonProblem()) {
      return;
    }

    this.submitted.emit({
      blocks: this.blocks() as ScheduleBlock[],
      reason: this.mode() === 'change' ? this.reason().trim() : null,
    });
  }
}
