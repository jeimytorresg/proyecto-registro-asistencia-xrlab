import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PoolClient } from 'pg';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { ApiError } from '../common/api-error';
import type { Env } from '../config/env.schema';
import { DatabaseService } from '../database/database.service';

/** Reglas de alcance compartidas por los servicios de admin: un docente solo ve y opera sobre sus estudiantes. */
@Injectable()
export class AdminAccessService {
  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  get timezone(): string {
    return this.config.get('APP_TIMEZONE', { infer: true });
  }

  /** Id del docente si el usuario es TEACHER; `null` para ADMIN (sin restricción). */
  async teacherIdFor(user: AuthenticatedUser): Promise<string | null> {
    if (user.role !== 'TEACHER') {
      return null;
    }

    const result = await this.db.query<{ id: string }>(
      'select id from teachers where user_profile_id = $1 and active = true limit 1',
      [user.profile.id],
    );
    const teacher = result.rows[0];

    if (!teacher) {
      throw new ApiError(403, 'ROLE_FORBIDDEN', 'El docente no tiene un perfil activo asociado.');
    }

    return teacher.id;
  }

  async assertTeacherCanAccessStudent(client: PoolClient, teacherId: string | null, studentId: string): Promise<void> {
    if (!teacherId) {
      return;
    }

    const result = await client.query<{ allowed: boolean }>(
      `select exists(
         select 1
         from teacher_student_assignments assignment
         join academic_periods period on period.id = assignment.academic_period_id
         where assignment.teacher_id = $1
           and assignment.student_id = $2
           and assignment.active = true
           and period.is_active = true
       ) as allowed`,
      [teacherId, studentId],
    );

    if (!result.rows[0]?.allowed) {
      throw new ApiError(403, 'ROLE_FORBIDDEN', 'El docente solo puede operar sobre estudiantes asignados.');
    }
  }
}
