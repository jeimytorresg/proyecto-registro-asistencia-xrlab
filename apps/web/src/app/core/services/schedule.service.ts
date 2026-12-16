import { inject, Injectable } from '@angular/core';
import type { ApiResponse } from '../models/auth.models';
import type {
  ScheduleBlock,
  SchedulePage,
  ScheduleStatusRow,
  StudentHomeInfo,
  StudentSchedule,
} from '../models/schedule.models';
import { ApiClientService } from './api-client.service';

/** Horario semanal del estudiante: lo declara él mismo una vez y después solo lo cambia el panel. */
@Injectable({
  providedIn: 'root',
})
export class ScheduleService {
  private readonly api = inject(ApiClientService);

  /** Pantalla del estudiante: período activo, su horario y si todavía debe declararlo. */
  async studentHome(): Promise<StudentHomeInfo> {
    return this.unwrap(await this.api.get<StudentHomeInfo>('/student/me'));
  }

  async declare(blocks: ScheduleBlock[]): Promise<StudentSchedule> {
    return this.unwrap(
      await this.api.post<StudentSchedule, { blocks: ScheduleBlock[] }>('/student/schedule', { blocks }),
    );
  }

  /** Panel: estado del horario de cada estudiante (`missingOnly` deja solo a quienes no lo tienen). */
  async status(params: { missingOnly?: boolean; limit?: number; offset?: number } = {}): Promise<
    SchedulePage<ScheduleStatusRow>
  > {
    const query = new URLSearchParams();

    if (params.missingOnly) {
      query.set('missingOnly', 'true');
    }

    query.set('limit', String(params.limit ?? 100));
    query.set('offset', String(params.offset ?? 0));

    return this.unwrap(await this.api.get<SchedulePage<ScheduleStatusRow>>(`/admin/schedules?${query.toString()}`));
  }

  async forStudent(studentId: string): Promise<StudentSchedule | null> {
    return this.unwrap(await this.api.get<StudentSchedule | null>(`/admin/students/${studentId}/schedule`));
  }

  /** Crea el horario del estudiante o lo cambia (consume el único cambio del ciclo). Exige un motivo. */
  async changeForStudent(studentId: string, blocks: ScheduleBlock[], reason: string): Promise<StudentSchedule> {
    return this.unwrap(
      await this.api.post<StudentSchedule, { blocks: ScheduleBlock[]; reason: string }>(
        `/admin/students/${studentId}/schedule`,
        { blocks, reason },
      ),
    );
  }

  private unwrap<T>(response: ApiResponse<T>): T {
    if (!response.ok) {
      throw new Error(response.error.message);
    }

    return response.data;
  }
}
