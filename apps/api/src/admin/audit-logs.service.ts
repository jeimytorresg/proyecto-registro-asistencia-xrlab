import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { containsPattern } from '../common/sql-like';
import { DatabaseService } from '../database/database.service';
import { AdminAccessService } from './admin-access.service';
import type { AdminActor, AuditLogFilters, AuditLogRow, PageResult } from './admin.types';

const MAX_LIMIT = 100;

interface AuditQueryRow {
  id: string;
  actor_email: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  source: string;
  reason: string | null;
  created_at: Date;
  request_id: string | null;
}

/** Consulta de auditoría (un docente solo ve lo suyo y lo de sus estudiantes) y job de sesiones abiertas. */
@Injectable()
export class AuditLogsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly access: AdminAccessService,
  ) {}

  async list(user: AuthenticatedUser, filters: AuditLogFilters): Promise<PageResult<AuditLogRow>> {
    const teacherId = await this.access.teacherIdFor(user);
    const values: unknown[] = [];
    const where: string[] = [];
    const add = (value: unknown): string => `$${values.push(value)}`;
    let tzRef: string | undefined;
    const tz = (): string => (tzRef ??= add(this.access.timezone));

    if (teacherId) {
      const teacherRef = add(teacherId);
      const profileRef = add(user.profile.id);

      where.push(`(
        audit.actor_user_id = ${profileRef}
        or exists (
          select 1 from attendance_sessions attendance
          where audit.entity_type = 'attendance_sessions'
            and audit.entity_id = attendance.id
            and attendance.teacher_id = ${teacherRef}
        )
      )`);
    }

    if (filters.actor) {
      where.push(`coalesce(actor.email::text, '') ilike ${add(containsPattern(filters.actor))}`);
    }

    if (filters.action) {
      where.push(`audit.action ilike ${add(containsPattern(filters.action))}`);
    }

    if (filters.entityType) {
      where.push(`audit.entity_type ilike ${add(containsPattern(filters.entityType))}`);
    }

    if (filters.source) {
      where.push(`audit.source ilike ${add(containsPattern(filters.source))}`);
    }

    if (filters.dateFrom) {
      where.push(`(audit.created_at at time zone ${tz()})::date >= ${add(filters.dateFrom)}::date`);
    }

    if (filters.dateTo) {
      where.push(`(audit.created_at at time zone ${tz()})::date <= ${add(filters.dateTo)}::date`);
    }

    const limit = Math.min(Math.max(filters.limit, 1), MAX_LIMIT);
    const offset = Math.max(filters.offset, 0);
    const whereSql = where.length ? `where ${where.join(' and ')}` : '';
    const fromSql = `from audit_logs audit left join users_profiles actor on actor.id = audit.actor_user_id`;

    const count = await this.db.query<{ total: string }>(`select count(*)::text as total ${fromSql} ${whereSql}`, values);
    const pagedValues = [...values, limit, offset];
    const rows = await this.db.query<AuditQueryRow>(
      `select audit.id, actor.email::text as actor_email, audit.actor_role::text as actor_role, audit.action,
              audit.entity_type, audit.entity_id, audit.source, audit.reason, audit.created_at, audit.request_id
       ${fromSql} ${whereSql}
       order by audit.created_at desc
       limit $${pagedValues.length - 1} offset $${pagedValues.length}`,
      pagedValues,
    );

    return {
      rows: rows.rows.map((row) => ({
        id: row.id,
        actorEmail: row.actor_email,
        actorRole: row.actor_role,
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id,
        source: row.source,
        reason: row.reason,
        createdAt: row.created_at.toISOString(),
        requestId: row.request_id,
      })),
      total: Number(count.rows[0]?.total ?? 0),
      limit,
      offset,
    };
  }

  /** Anula las entradas abiertas de días anteriores (nadie confirmó la salida). Solo ADMIN. */
  async voidIncompleteSessions(actor: AdminActor): Promise<{ voided: number; ids: string[] }> {
    return this.db.withTransaction(async (client) => {
      const voided = await client.query<{ id: string; student_id: string; entry_at: Date }>(
        `update attendance_sessions
         set status = 'INCOMPLETE_AUTO_VOIDED', duration_minutes = 0, updated_at = now()
         where status = 'OPEN'
           and (entry_at at time zone $1)::date < (now() at time zone $1)::date
         returning id, student_id, entry_at`,
        [this.access.timezone],
      );

      for (const row of voided.rows) {
        await this.audit.record(client, {
          actorUserProfileId: actor.userProfileId,
          actorRole: actor.role,
          action: 'ATTENDANCE_INCOMPLETE_AUTO_VOIDED',
          entityType: 'attendance_sessions',
          entityId: row.id,
          newData: {
            id: row.id,
            studentId: row.student_id,
            entryAt: row.entry_at.toISOString(),
            status: 'INCOMPLETE_AUTO_VOIDED',
          },
          source: 'SYSTEM_JOB',
          requestId: actor.requestId,
        });
      }

      return { voided: voided.rowCount ?? 0, ids: voided.rows.map((row) => row.id) };
    });
  }
}
