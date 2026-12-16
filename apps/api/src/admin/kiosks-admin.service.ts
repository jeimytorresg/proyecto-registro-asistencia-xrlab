import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/api-error';
import { DatabaseService } from '../database/database.service';
import type { SaveKioskDto } from './admin.schemas';
import type { CatalogKiosk } from './admin.types';

interface KioskRow {
  id: string;
  code: string;
  name: string;
  location: string;
  active: boolean;
  last_seen_at: Date | null;
}

const KIOSK_RETURNING = 'id, code, name, location, active, last_seen_at';

const toCatalogKiosk = (row: KioskRow): CatalogKiosk => ({
  id: row.id,
  code: row.code,
  name: row.name,
  location: row.location,
  active: row.active,
  lastSeenAt: row.last_seen_at?.toISOString() ?? null,
});

/** Alta, edición y baja de kioskos físicos. Solo ADMIN (lo exige `@Auth('ADMIN')`). */
@Injectable()
export class KiosksAdminService {
  constructor(private readonly db: DatabaseService) {}

  async save(input: SaveKioskDto): Promise<CatalogKiosk> {
    const result = input.id
      ? await this.db.query<KioskRow>(
          `update kiosks set code = $2, name = $3, location = $4, active = $5, updated_at = now()
           where id = $1 returning ${KIOSK_RETURNING}`,
          [input.id, input.code, input.name, input.location, input.active ?? true],
        )
      : await this.db.query<KioskRow>(
          `insert into kiosks (code, name, location, active) values ($1, $2, $3, $4)
           on conflict (code) do update set
             name = excluded.name, location = excluded.location, active = excluded.active, updated_at = now()
           returning ${KIOSK_RETURNING}`,
          [input.code, input.name, input.location, input.active ?? true],
        );
    const row = result.rows[0];

    if (!row) {
      throw new ApiError(404, 'KIOSK_NOT_FOUND', 'El kiosko no existe.');
    }

    return toCatalogKiosk(row);
  }

  async deactivate(id: string): Promise<{ id: string; active: boolean }> {
    const result = await this.db.query<{ id: string; active: boolean }>(
      'update kiosks set active = false where id = $1 returning id, active',
      [id],
    );
    const row = result.rows[0];

    if (!row) {
      throw new ApiError(404, 'KIOSK_NOT_FOUND', 'El kiosko no existe.');
    }

    return row;
  }
}
