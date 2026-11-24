import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { UserRole } from '../common/roles';

export interface AuditEntry {
  actorUserProfileId: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  oldData?: unknown;
  newData?: unknown;
  requestId: string;
  /** Origen del cambio; por defecto `API`. El flujo de asistencia por QR usa `STUDENT_QR`. */
  source?: string;
  /** Motivo declarado por quien hizo el cambio (p. ej. correcciones manuales). */
  reason?: string | null;
}

const toJson = (value: unknown): string | null => (value === undefined || value === null ? null : JSON.stringify(value));

/** Escribe en `audit_logs` dentro de la transacción del llamador, para que la auditoría y el cambio sean atómicos. */
@Injectable()
export class AuditService {
  async record(client: PoolClient, entry: AuditEntry): Promise<void> {
    await client.query(
      `insert into audit_logs (
         actor_user_id, actor_role, action, entity_type, entity_id, old_data, new_data, source, reason, request_id
       )
       values ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10)`,
      [
        entry.actorUserProfileId,
        entry.actorRole,
        entry.action,
        entry.entityType,
        entry.entityId,
        toJson(entry.oldData),
        toJson(entry.newData),
        entry.source ?? 'API',
        entry.reason ?? null,
        entry.requestId,
      ],
    );
  }
}
