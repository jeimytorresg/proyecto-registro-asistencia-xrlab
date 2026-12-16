import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { ScheduleBlock } from '../../core/models/schedule.models';
import { ScheduleGrid } from './schedule-grid/schedule-grid';
import { DAYS, formatMinutes, toMinutes, weeklyMinutes } from './schedule-validation';

/** Horario en solo lectura: la cuadrícula coloreada y, debajo, los rangos exactos por día. */
@Component({
  selector: 'app-schedule-summary',
  imports: [ScheduleGrid],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-schedule-grid [blocks]="blocks()" />
    <ul class="ranges">
      @for (day of days(); track day.number) {
        <li>
          <strong>{{ day.label }}</strong> {{ day.slots.join(' · ') }}
        </li>
      }
    </ul>
    <p class="total">Total semanal: <strong>{{ total() }}</strong></p>
  `,
  styles: `
    .ranges {
      margin: var(--s-4) 0 0;
      padding: 0;
      color: var(--ink-2);
      font-size: var(--fs-label);
      list-style: none;
    }

    .ranges strong {
      display: inline-block;
      min-width: 6rem;
      color: var(--ink);
    }

    .total {
      margin: var(--s-3) 0 0;
      color: var(--ink-2);
    }
  `,
})
export class ScheduleSummary {
  readonly blocks = input.required<readonly ScheduleBlock[]>();

  /** Solo los días con franjas; los rangos son los reales, aunque salgan de la cuadrícula de 09 a 20. */
  readonly days = computed(() =>
    DAYS.map((day) => ({
      ...day,
      slots: this.blocks()
        .filter((block) => block.dayOfWeek === day.number)
        .sort((a, b) => (toMinutes(a.startTime) ?? 0) - (toMinutes(b.startTime) ?? 0))
        .map((block) => `${block.startTime} – ${block.endTime}`),
    })).filter((day) => day.slots.length > 0),
  );

  readonly total = computed(() => formatMinutes(weeklyMinutes(this.blocks())));
}
