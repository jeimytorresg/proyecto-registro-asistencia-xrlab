import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/api-error';
import { DatabaseService } from '../database/database.service';
import type { SavePeriodDto } from './admin.schemas';
import type { AdminActor, CatalogPeriod } from './admin.types';
import { toDateOnly } from './catalogs.service';

interface PeriodRow {
  id: string;
  name: string;
  start_date: Date;
  end_date: Date;
  is_active: boolean;
}

const PERIOD_RETURNING = 'id, name, start_date, end_date, is_active';

const toCatalogPeriod = (row: PeriodRow): CatalogPeriod => ({
  id: row.id,
  name: row.name,
  startDate: toDateOnly(row.start_date),
  endDate: toDateOnly(row.end_date),
  isActive: row.is_active,
});

/** Periodos académicos. Solo ADMIN (lo exige `@Auth('ADMIN')` en las rutas). */
@Injectable()
export class PeriodsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async save(input: SavePeriodDto, actor: AdminActor): Promise<CatalogPeriod> {
    if (input.endDate < input.startDate) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'La fecha de fin no puede ser anterior a la de inicio.');
    }

    const result = input.id
      ? await this.db.query<PeriodRow>(
          `update academic_periods
           set name = $2, start_date = $3::date, end_date = $4::date, updated_at = now()
           where id = $1
           returning ${PERIOD_RETURNING}`,
          [input.id, input.name, input.startDate, input.endDate],
        )
      : await this.db.query<PeriodRow>(
          `insert into academic_periods (name, start_date, end_date, is_active, created_by_user_id)
           values ($1, $2::date, $3::date, false, $4)
           returning ${PERIOD_RETURNING}`,
          [input.name, input.startDate, input.endDate, actor.userProfileId],
        );
    const row = result.rows[0];

    if (!row) {
      throw new ApiError(404, 'PERIOD_NOT_FOUND', 'El periodo no existe.');
    }

    return toCatalogPeriod(row);
  }

  async activate(id: string, actor: AdminActor): Promise<CatalogPeriod> {
    return this.db.withTransaction(async (client) => {
      await client.query('update academic_periods set is_active = false where is_active = true');

      const result = await client.query<PeriodRow>(
        `update academic_periods set is_active = true, updated_at = now() where id = $1 returning ${PERIOD_RETURNING}`,
        [id],
      );
      const row = result.rows[0];

      if (!row) {
        throw new ApiError(404, 'PERIOD_NOT_FOUND', 'El periodo no existe.');
      }

      await this.audit.record(client, {
        actorUserProfileId: actor.userProfileId,
        actorRole: actor.role,
        action: 'ACADEMIC_PERIOD_ACTIVATED',
        entityType: 'academic_periods',
        entityId: row.id,
        newData: row,
        requestId: actor.requestId,
      });

      return toCatalogPeriod(row);
    });
  }

  async close(id: string): Promise<{ id: string; isActive: boolean }> {
    const result = await this.db.query<{ id: string; is_active: boolean }>(
      'update academic_periods set is_active = false where id = $1 returning id, is_active',
      [id],
    );
    const row = result.rows[0];

    if (!row) {
      throw new ApiError(404, 'PERIOD_NOT_FOUND', 'El periodo no existe.');
    }

    return { id: row.id, isActive: row.is_active };
  }
}
