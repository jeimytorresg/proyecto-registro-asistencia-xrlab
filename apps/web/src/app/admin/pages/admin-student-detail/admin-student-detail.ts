import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import type { CatalogStudent } from '../../../core/models/admin-pc4.models';
import type { StudentSchedule } from '../../../core/models/schedule.models';
import { AdminPc4Service } from '../../../core/services/admin-pc4.service';
import { ScheduleService } from '../../../core/services/schedule.service';
import { ScheduleForm, type ScheduleSubmission } from '../../../shared/schedule/schedule-form/schedule-form';
import { ScheduleSummary } from '../../../shared/schedule/schedule-summary';
import { fmt } from '../../../shared/format';
import { Alert, Badge } from '../../../shared/ui';

/** Detalle de un estudiante en el panel: hoy, su horario semanal (ver, crear o cambiar con motivo). */
@Component({
  selector: 'app-admin-student-detail',
  imports: [RouterLink, Alert, Badge, ScheduleForm, ScheduleSummary],
  templateUrl: './admin-student-detail.html',
  styles: `
    .section > .btn {
      justify-self: start;
    }

    .back {
      text-decoration: none;

      &:hover {
        text-decoration: underline;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminStudentDetail {
  private readonly schedules = inject(ScheduleService);
  private readonly catalogs = inject(AdminPc4Service);

  readonly fmt = fmt;
  private readonly studentId = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('id') ?? '')),
    { initialValue: '' },
  );

  readonly student = signal<CatalogStudent | null>(null);
  readonly schedule = signal<StudentSchedule | null>(null);
  readonly loaded = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly saveError = signal<string | null>(null);
  readonly message = signal<string | null>(null);

  /** Sin horario siempre se puede cargar; con horario solo mientras quede el cambio del ciclo. */
  readonly canEdit = computed(() => {
    const current = this.schedule();

    return current === null || current.changesRemaining > 0;
  });

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loadError.set(null);

    try {
      const id = this.studentId();
      const [catalogs, schedule] = await Promise.all([this.catalogs.catalogs(), this.schedules.forStudent(id)]);

      this.student.set(catalogs.students.find((candidate) => candidate.id === id) ?? null);
      this.schedule.set(schedule);
    } catch (error) {
      this.loadError.set(error instanceof Error ? error.message : 'No se pudo cargar el estudiante.');
    } finally {
      this.loaded.set(true);
    }
  }

  startEditing(): void {
    this.saveError.set(null);
    this.message.set(null);
    this.editing.set(true);
  }

  async save(submission: ScheduleSubmission): Promise<void> {
    if (this.saving() || !submission.reason) {
      return;
    }

    this.saving.set(true);
    this.saveError.set(null);

    try {
      const created = this.schedule() === null;

      this.schedule.set(await this.schedules.changeForStudent(this.studentId(), submission.blocks, submission.reason));
      this.editing.set(false);
      this.message.set(
        created ? 'Horario guardado. Se avisó al estudiante.' : 'Horario cambiado. Se avisó al estudiante.',
      );
    } catch (error) {
      this.saveError.set(error instanceof Error ? error.message : 'No se pudo guardar el horario.');
    } finally {
      this.saving.set(false);
    }
  }
}
