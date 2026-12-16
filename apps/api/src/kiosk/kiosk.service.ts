import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/api-error';
import type { UserRole } from '../common/roles';
import { DatabaseService } from '../database/database.service';
import { QrTokenService } from '../qr/qr-token.service';
import type { QrBatch } from '../qr/qr-token.types';

export interface KioskInfo {
  id: string;
  code: string;
  name: string;
  location: string;
  active: boolean;
}

export interface KioskSessionInfo {
  id: string;
  status: 'ACTIVE' | 'CLOSED' | 'EXPIRED';
  openedAt: string;
  closedAt: string | null;
  kiosk: KioskInfo;
}

interface KioskRow {
  id: string;
  code: string;
  name: string;
  location: string;
  active: boolean;
}

interface KioskSessionRow {
  id: string;
  status: KioskSessionInfo['status'];
  opened_at: Date;
  closed_at: Date | null;
  kiosk_id: string;
  code: string;
  name: string;
  location: string;
  kiosk_active: boolean;
}

export interface KioskActor {
  userProfileId: string;
  role: UserRole;
  requestId: string;
}

const SESSION_SELECT = `
  select
    session.id, session.status, session.opened_at, session.closed_at,
    kiosk.id as kiosk_id, kiosk.code, kiosk.name, kiosk.location, kiosk.active as kiosk_active
  from kiosk_sessions session
  join kiosks kiosk on kiosk.id = session.kiosk_id`;

function mapSession(row: KioskSessionRow): KioskSessionInfo {
  return {
    id: row.id,
    status: row.status,
    openedAt: row.opened_at.toISOString(),
    closedAt: row.closed_at?.toISOString() ?? null,
    kiosk: { id: row.kiosk_id, code: row.code, name: row.name, location: row.location, active: row.kiosk_active },
  };
}

@Injectable()
export class KioskService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly qr: QrTokenService,
  ) {}

  async openSession(kioskCode: string, actor: KioskActor): Promise<{ session: KioskSessionInfo; reused: boolean }> {
    return this.db.withTransaction(async (client) => {
      const kiosk = await this.getActiveKioskForUpdate(client, kioskCode);
      const existing = await this.findActiveSession(client, kiosk.id);

      await client.query('update kiosks set last_seen_at = now() where id = $1', [kiosk.id]);

      if (existing) {
        await this.recordAudit(client, actor, 'KIOSK_SESSION_REUSED', existing);

        return { session: existing, reused: true };
      }

      const inserted = await client.query<{ id: string }>(
        `insert into kiosk_sessions (kiosk_id, opened_by_user_id, opened_at, status)
         values ($1, $2, now(), 'ACTIVE') returning id`,
        [kiosk.id, actor.userProfileId],
      );
      const session = await this.loadSession(client, inserted.rows[0]!.id);

      await this.recordAudit(client, actor, 'KIOSK_SESSION_OPENED', session);

      return { session, reused: false };
    });
  }

  async closeSession(kioskSessionId: string, actor: KioskActor): Promise<{ session: KioskSessionInfo }> {
    return this.db.withTransaction(async (client) => {
      const current = await client.query<KioskSessionRow>(`${SESSION_SELECT} where session.id = $1 for update of session`, [
        kioskSessionId,
      ]);
      const row = current.rows[0];

      if (!row) {
        throw new ApiError(404, 'KIOSK_SESSION_NOT_FOUND', 'La sesión de kiosko no existe.');
      }

      if (row.status === 'ACTIVE') {
        await client.query(`update kiosk_sessions set status = 'CLOSED', closed_at = now() where id = $1`, [row.id]);
      }

      const session = await this.loadSession(client, row.id);

      await this.recordAudit(client, actor, 'KIOSK_SESSION_CLOSED', session);

      return { session };
    });
  }

  async createQrBatch(kioskSessionId: string, requestedBatchSeconds?: number): Promise<QrBatch> {
    const result = await this.db.query<KioskSessionRow>(`${SESSION_SELECT} where session.id = $1 limit 1`, [
      kioskSessionId,
    ]);
    const row = result.rows[0];

    if (!row) {
      throw new ApiError(404, 'KIOSK_SESSION_NOT_FOUND', 'La sesión de kiosko no existe.');
    }

    if (!row.kiosk_active) {
      throw new ApiError(403, 'KIOSK_INACTIVE', 'El kiosko está desactivado.');
    }

    if (row.status !== 'ACTIVE') {
      throw new ApiError(400, 'KIOSK_SESSION_INACTIVE', 'La sesión de kiosko no está activa.');
    }

    await this.db.query('update kiosks set last_seen_at = now() where id = $1', [row.kiosk_id]);

    return this.qr.generateBatch({ kioskCode: row.code, kioskSessionId: row.id, requestedBatchSeconds });
  }

  private async getActiveKioskForUpdate(client: PoolClient, kioskCode: string): Promise<KioskRow> {
    const result = await client.query<KioskRow>(
      'select id, code, name, location, active from kiosks where code = $1 for update',
      [kioskCode],
    );
    const kiosk = result.rows[0];

    if (!kiosk) {
      throw new ApiError(404, 'KIOSK_NOT_FOUND', 'El kiosko solicitado no existe.');
    }

    if (!kiosk.active) {
      throw new ApiError(403, 'KIOSK_INACTIVE', 'El kiosko está desactivado.');
    }

    return kiosk;
  }

  private async findActiveSession(client: PoolClient, kioskId: string): Promise<KioskSessionInfo | null> {
    const result = await client.query<KioskSessionRow>(
      `${SESSION_SELECT} where session.kiosk_id = $1 and session.status = 'ACTIVE' order by session.opened_at desc limit 1`,
      [kioskId],
    );

    return result.rows[0] ? mapSession(result.rows[0]) : null;
  }

  private async loadSession(client: PoolClient, sessionId: string): Promise<KioskSessionInfo> {
    const result = await client.query<KioskSessionRow>(`${SESSION_SELECT} where session.id = $1`, [sessionId]);

    return mapSession(result.rows[0]!);
  }

  private recordAudit(client: PoolClient, actor: KioskActor, action: string, session: KioskSessionInfo): Promise<void> {
    return this.audit.record(client, {
      actorUserProfileId: actor.userProfileId,
      actorRole: actor.role,
      action,
      entityType: 'kiosk_sessions',
      entityId: session.id,
      newData: session,
      requestId: actor.requestId,
    });
  }
}
