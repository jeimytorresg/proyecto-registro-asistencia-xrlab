import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Auth, CurrentUser } from '../auth/auth.decorators';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { MessagedResponse } from '../common/messaged-response';
import { RequestId } from '../common/request-id.decorator';
import { ZodBodyPipe } from '../common/zod-body.pipe';
import {
  type AttendanceExitDto,
  attendanceExitSchema,
  type AttendanceObservationDto,
  attendanceObservationSchema,
  type AttendanceScanDto,
  attendanceScanSchema,
} from './attendance.schemas';
import { AttendanceObservationService, type SubmitObservationResult } from './attendance-observation.service';
import { type AttendanceExitResult, type AttendanceScanResult, AttendanceService } from './attendance.service';

const OBSERVATION_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@Controller('attendance')
@Auth('STUDENT')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly observations: AttendanceObservationService,
  ) {}

  @Post('scan')
  @HttpCode(200)
  async scan(
    @Body(new ZodBodyPipe(attendanceScanSchema)) body: AttendanceScanDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ): Promise<MessagedResponse<AttendanceScanResult>> {
    const result = await this.attendance.scan(body.qrToken, {
      userProfileId: user.profile.id,
      requestId,
      clientInfo: body.clientInfo,
    });

    return new MessagedResponse(result, result.message);
  }

  @Post('exit')
  @HttpCode(200)
  async exit(
    @Body(new ZodBodyPipe(attendanceExitSchema)) body: AttendanceExitDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ): Promise<MessagedResponse<AttendanceExitResult>> {
    const result = await this.attendance.completeExit(body, {
      userProfileId: user.profile.id,
      requestId,
      clientInfo: body.clientInfo,
    });

    return new MessagedResponse(result, result.message);
  }

  @Post(':id/observation')
  @HttpCode(200)
  @Throttle(OBSERVATION_THROTTLE)
  submitObservation(
    @Param('id', new ParseUUIDPipe()) attendanceSessionId: string,
    @Body(new ZodBodyPipe(attendanceObservationSchema)) body: AttendanceObservationDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ): Promise<SubmitObservationResult> {
    return this.observations.submit(user.profile.id, attendanceSessionId, body.observation, requestId);
  }
}
