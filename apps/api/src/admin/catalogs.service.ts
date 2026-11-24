import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { DatabaseService } from '../database/database.service';
import { AdminAccessService } from './admin-access.service';
import type { AdminCatalogs, CatalogItem } from './admin.types';

export type NamedCatalogTable = 'careers' | 'practice_types';

interface PeriodRow {
  id: string;
  name: string;
  start_date: Date;
  end_date: Date;
  is_active: boolean;
}
interface KioskRow {
  id: string;
  code: string;
  name: string;
  location: string;
  active: boolean;
  last_seen_at: Date | null;
}
interface TeacherRow {
  id: string;
  institutional_email: string;
  first_name: string;
  last_name: string;
  active: boolean;
}
interface StudentRow {
  id: string;
  university_code: string;
  email: string;
  first_name: string;
  last_name: string;
  career_id: string | null;
  practice_type_id: string | null;
  active: boolean;
}

const STUDENT_COLUMNS = `student.id, student.university_code, student.email::text as email, student.first_name,
  student.last_name, student.career_id, student.practice_type_id, student.active`;

export const toDateOnly = (date: Date): string => date.toISOString().slice(0, 10);

@Injectable()
export class CatalogsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: AdminAccessService,
  ) {}

  async list(user: AuthenticatedUser): Promise<AdminCatalogs> {
    const teacherId = await this.access.teacherIdFor(user);

    const [careers, practiceTypes, periods, kiosks, teachers, students] = await Promise.all([
      this.db.query<CatalogItem>('select id, name, active from careers order by name'),
      this.db.query<CatalogItem>('select id, name, active from practice_types order by name'),
      this.db.query<PeriodRow>(
        'select id, name, start_date, end_date, is_active from academic_periods order by start_date desc',
      ),
      this.db.query<KioskRow>('select id, code, name, location, active, last_seen_at from kiosks order by code'),
      this.queryTeachers(teacherId),
      this.queryStudents(teacherId),
    ]);

    return {
      careers: careers.rows,
      practiceTypes: practiceTypes.rows,
      teachers: teachers.rows.map((row) => ({
        id: row.id,
        institutionalEmail: row.institutional_email,
        firstName: row.first_name,
        lastName: row.last_name,
        active: row.active,
      })),
      students: students.rows.map((row) => ({
        id: row.id,
        universityCode: row.university_code,
        email: row.email,
        firstName: row.first_name,
        lastName: row.last_name,
        careerId: row.career_id,
        practiceTypeId: row.practice_type_id,
        active: row.active,
      })),
      periods: periods.rows.map((row) => ({
        id: row.id,
        name: row.name,
        startDate: toDateOnly(row.start_date),
        endDate: toDateOnly(row.end_date),
        isActive: row.is_active,
      })),
      kiosks: kiosks.rows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        location: row.location,
        active: row.active,
        lastSeenAt: row.last_seen_at?.toISOString() ?? null,
      })),
    };
  }

  /** Solo un ADMIN puede reactivar un elemento que ya existía desactivado. */
  async saveItem(table: NamedCatalogTable, name: string, canReactivate: boolean): Promise<CatalogItem> {
    // `table` es un literal del tipo NamedCatalogTable (nunca viene del usuario), por eso se puede interpolar.
    const result = await this.db.query<CatalogItem>(
      `insert into ${table} (name, active) values ($1, true)
       on conflict (name) do update set active = ${table}.active or $2, updated_at = now()
       returning id, name, active`,
      [name, canReactivate],
    );

    return result.rows[0]!;
  }

  private queryTeachers(teacherId: string | null): Promise<{ rows: TeacherRow[] }> {
    const columns = 'id, institutional_email::text, first_name, last_name, active';

    return teacherId
      ? this.db.query<TeacherRow>(
          `select ${columns} from teachers where id = $1 order by institutional_email`,
          [teacherId],
        )
      : this.db.query<TeacherRow>(`select ${columns} from teachers order by institutional_email`);
  }

  private queryStudents(teacherId: string | null): Promise<{ rows: StudentRow[] }> {
    return teacherId
      ? this.db.query<StudentRow>(
          `select distinct ${STUDENT_COLUMNS}
           from students student
           join teacher_student_assignments assignment on assignment.student_id = student.id
           join academic_periods period on period.id = assignment.academic_period_id
           where assignment.teacher_id = $1 and assignment.active = true and period.is_active = true
           order by email`,
          [teacherId],
        )
      : this.db.query<StudentRow>(`select ${STUDENT_COLUMNS} from students student order by email`);
  }
}
