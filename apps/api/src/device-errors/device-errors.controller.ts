import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { PageResult } from '../admin/admin.types';
import { Auth, CurrentUser } from '../auth/auth.decorators';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { RequestId } from '../common/request-id.decorator';
import { ZodBodyPipe } from '../common/zod-body.pipe';
import {
  type DeviceErrorDto,
  type DeviceErrorQueryDto,
  deviceErrorQuerySchema,
  deviceErrorSchema,
  type DeviceErrorSummaryQueryDto,
  deviceErrorSummaryQuerySchema,
} from './device-errors.schemas';
import { type DeviceErrorRow, DeviceErrorsService, type DeviceErrorSummaryRow } from './device-errors.service';

const REPORT_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

/** El navegador del estudiante reporta por qué no pudo abrir la cámara o leer el QR. */
@Controller('telemetry')
@Auth('STUDENT')
export class DeviceErrorsController {
  constructor(private readonly deviceErrors: DeviceErrorsService) {}

  @Post('device-errors')
  @HttpCode(202)
  @Throttle(REPORT_THROTTLE)
  report(
    @Body(new ZodBodyPipe(deviceErrorSchema)) body: DeviceErrorDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ): Promise<{ stored: boolean }> {
    return this.deviceErrors.record(user.profile.id, body, requestId);
  }
}

/** Vista del admin: errores de cámara agrupados por navegador y listado con filtros. */
@Controller('admin/device-errors')
@Auth('ADMIN')
export class DeviceErrorsAdminController {
  constructor(private readonly deviceErrors: DeviceErrorsService) {}

  @Get()
  list(@Query(new ZodBodyPipe(deviceErrorQuerySchema)) query: DeviceErrorQueryDto): Promise<PageResult<DeviceErrorRow>> {
    return this.deviceErrors.list(query);
  }

  @Get('summary')
  summary(
    @Query(new ZodBodyPipe(deviceErrorSummaryQuerySchema)) query: DeviceErrorSummaryQueryDto,
  ): Promise<DeviceErrorSummaryRow[]> {
    return this.deviceErrors.summary(query);
  }
}
