import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PageResult } from '../admin/admin.types';
import { containsPattern } from '../common/sql-like';
import type { Env } from '../config/env.schema';
import { DatabaseService } from '../database/database.service';
import { browserFamily } from './browser-family';
import type { DeviceErrorDto, DeviceErrorQueryDto, DeviceErrorSummaryQueryDto } from './device-errors.schemas';

/** Tope de reportes por usuario y hora: un celular que falla en bucle no llena la tabla. */
export const DEVICE_ERRORS_PER_HOUR = 30;
export const DEVICE_ERRORS_RETENTION_DAYS = 90;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export interface DeviceErrorRow {
  id: string;
  studentEmail: string | null;
  studentName: string | null;
  context: string;
  errorName: string;
  errorMessage: string | null;
  browserFamily: string;
  userAgent: string | null;
  platform: string | null;
  details: Record<string, unknown>;
  occurredAt: string;
  createdAt: string;
}

export interface DeviceErrorSummaryRow {
  errorName: string;
  context: string;
  browserFamily: string;
  count: number;
  lastAt: string;
}

interface ListQueryRow {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  context: string;
  error_name: string;
  error_message: string | null;
  browser_family: string;
  user_agent: string | null;
  platform: string | null;
  details: Record<string, unknown> | null;
  occurred_at: Date;
  created_at: Date;
}

interface SummaryQueryRow {
  error_name: string;
  context: string;
  browser_family: string;
  count: string;
  last_at: Date;
}

interface WhereBuilder {
  where: string[];
  values: unknown[];
  add: (value: unknown) => string;
}

@Injectable()
export class DeviceErrorsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Guarda el error si el usuario no superó el tope por hora. Nunca falla por el tope: es telemetría. */
  async record(userProfileId: string, dto: DeviceErrorDto, requestId: string): Promise<{ stored: boolean }> {
    const recent = await this.db.query<{ total: string }>(
      `select count(*)::text as total from client_device_errors
       where user_profile_id = $1 and created_at >= now() - interval '1 hour'`,
      [userProfileId],
    );

    if (Number(recent.rows[0]?.total ?? 0) >= DEVICE_ERRORS_PER_HOUR) {
      return { stored: false };
    }

    const { userAgent, platform, ...details } = dto.client;

    await this.db.query(
      `insert into client_device_errors (
         user_profile_id, student_id, context, error_name, error_message, browser_family,
         user_agent, platform, details, occurred_at, request_id
       )
       values ($1, (select id from students where user_profile_id = $1), $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)`,
      [
        userProfileId,
        dto.context,
        dto.errorName,
        dto.errorMessage || null,
        browserFamily(userAgent),
        userAgent || null,
        platform || null,
        JSON.stringify(details),
        dto.occurredAt,
        requestId,
      ],
    );

    return { stored: true };
  }

  async list(filters: DeviceErrorQueryDto): Promise<PageResult<DeviceErrorRow>> {
    const builder = this.whereBuilder(filters);

    if (filters.errorName) {
      builder.where.push(`e.error_name ilike ${builder.add(containsPattern(filters.errorName))}`);
    }

    if (filters.context) {
      builder.where.push(`e.context = ${builder.add(filters.context)}`);
    }

    if (filters.browserFamily) {
      builder.where.push(`e.browser_family ilike ${builder.add(containsPattern(filters.browserFamily))}`);
    }

    if (filters.studentEmail) {
      builder.where.push(`coalesce(u.email::text, '') ilike ${builder.add(containsPattern(filters.studentEmail))}`);
    }

    const limit = Math.min(Math.max(filters.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const offset = Math.max(filters.offset ?? 0, 0);
    const whereSql = builder.where.length ? `where ${builder.where.join(' and ')}` : '';
    const fromSql = `from client_device_errors e
       left join users_profiles u on u.id = e.user_profile_id`;
    const count = await this.db.query<{ total: string }>(
      `select count(*)::text as total ${fromSql} ${whereSql}`,
      builder.values,
    );
    const paged = [...builder.values, limit, offset];
    const rows = await this.db.query<ListQueryRow>(
      `select e.id, u.email::text as email, u.first_name, u.last_name, e.context, e.error_name, e.error_message,
              e.browser_family, e.user_agent, e.platform, e.details, e.occurred_at, e.created_at
       ${fromSql} ${whereSql}
       order by e.created_at desc
       limit $${paged.length - 1} offset $${paged.length}`,
      paged,
    );

    return {
      rows: rows.rows.map(toDeviceErrorRow),
      total: Number(count.rows[0]?.total ?? 0),
      limit,
      offset,
    };
  }

  /** Cuántas veces ocurrió cada error por navegador: lo primero que hay que mirar para priorizar el arreglo. */
  async summary(filters: DeviceErrorSummaryQueryDto): Promise<DeviceErrorSummaryRow[]> {
    const builder = this.whereBuilder(filters);
    const whereSql = builder.where.length ? `where ${builder.where.join(' and ')}` : '';
    const rows = await this.db.query<SummaryQueryRow>(
      `select e.error_name, e.context, e.browser_family, count(*)::text as count, max(e.created_at) as last_at
       from client_device_errors e ${whereSql}
       group by e.error_name, e.context, e.browser_family
       order by count(*) desc, max(e.created_at) desc
       limit 200`,
      builder.values,
    );

    return rows.rows.map((row) => ({
      errorName: row.error_name,
      context: row.context,
      browserFamily: row.browser_family,
      count: Number(row.count),
      lastAt: row.last_at.toISOString(),
    }));
  }

  /** Quita los reportes viejos (lo llama el job diario). */
  async purgeOlderThan(days = DEVICE_ERRORS_RETENTION_DAYS): Promise<number> {
    const result = await this.db.query(
      `delete from client_device_errors where created_at < now() - make_interval(days => $1)`,
      [days],
    );

    return result.rowCount ?? 0;
  }

  /** Filtros de fecha comunes, en la zona horaria de la app. */
  private whereBuilder(filters: { dateFrom?: string; dateTo?: string }): WhereBuilder {
    const values: unknown[] = [];
    const where: string[] = [];
    const add = (value: unknown): string => `$${values.push(value)}`;

    if (filters.dateFrom || filters.dateTo) {
      const tz = add(this.config.get('APP_TIMEZONE', { infer: true }));

      if (filters.dateFrom) {
        where.push(`(e.created_at at time zone ${tz})::date >= ${add(filters.dateFrom)}::date`);
      }

      if (filters.dateTo) {
        where.push(`(e.created_at at time zone ${tz})::date <= ${add(filters.dateTo)}::date`);
      }
    }

    return { where, values, add };
  }
}

function toDeviceErrorRow(row: ListQueryRow): DeviceErrorRow {
  const name = [row.first_name, row.last_name].filter(Boolean).join(' ');

  return {
    id: row.id,
    studentEmail: row.email,
    studentName: name || null,
    context: row.context,
    errorName: row.error_name,
    errorMessage: row.error_message,
    browserFamily: row.browser_family,
    userAgent: row.user_agent,
    platform: row.platform,
    details: row.details ?? {},
    occurredAt: row.occurred_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  };
}
