import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { fmt } from '../../../shared/format';
import { Alert } from '../../../shared/ui';
import {
  isObservationValid,
  OBSERVATION_MAX_LENGTH,
  OBSERVATION_MIN_LENGTH,
} from '../../observation/observation-rules';

@Component({
  selector: 'app-observation-form',
  imports: [ReactiveFormsModule, Alert],
  templateUrl: './observation-form.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ObservationForm {
  readonly entryAt = input.required<string>();
  readonly busy = input(false);
  readonly error = input<string | null>(null);
  readonly submitted = output<string>();
  readonly postponed = output<void>();

  readonly fmt = fmt;
  readonly minLength = OBSERVATION_MIN_LENGTH;
  readonly maxLength = OBSERVATION_MAX_LENGTH;
  readonly invalid = signal(false);
  readonly form = inject(FormBuilder).nonNullable.group({ observation: [''] });

  constructor() {
    this.form.controls.observation.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.invalid.set(false));
  }

  submit(): void {
    const observation = this.form.controls.observation.value.trim();

    if (!isObservationValid(observation)) {
      this.invalid.set(true);
      return;
    }

    this.submitted.emit(observation);
  }
}
