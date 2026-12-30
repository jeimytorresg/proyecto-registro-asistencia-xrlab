import type { PoolClient } from 'pg';
import { ApiError } from '../common/api-error';

export interface StudentRow {
  id: string;
  active: boolean;
  first_name: string;
  last_name: string;
}

export async function loadActiveStudent(client: PoolClient, userProfileId: string): Promise<StudentRow> {
  const result = await client.query<StudentRow>(
    'select id, active, first_name, last_name from students where user_profile_id = $1 for update',
    [userProfileId],
  );
  const student = result.rows[0];

  if (!student?.active) {
    throw new ApiError(403, 'STUDENT_INACTIVE', 'El estudiante no existe o está inactivo.');
  }

  return student;
}
