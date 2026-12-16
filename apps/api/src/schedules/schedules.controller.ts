import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { PageResult } from '../admin/admin.types';
import { Auth, CurrentUser } from '../auth/auth.decorators';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { RequestId } from '../common/request-id.decorator';
import { ZodBodyPipe } from '../common/zod-body.pipe';
import {
  type ChangeScheduleDto,
  changeScheduleSchema,
  type DeclareScheduleDto,
  declareScheduleSchema,
  type ScheduleListQuery,
  scheduleListQuerySchema,
} from './schedules.schemas';
import { SchedulesService } from './schedules.service';
import type { ScheduleStatusRow, StudentHome, StudentSchedule } from './schedules.types';

const DECLARE_THROTTLE = { default: { limit: 5, ttl: 60_000 } };

@Controller('student')
@Auth('STUDENT')
export class StudentScheduleController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser): Promise<StudentHome> {
    return this.schedules.home(user.profile.id);
  }

  @Post('schedule')
  @Throttle(DECLARE_THROTTLE)
  declare(
    @Body(new ZodBodyPipe(declareScheduleSchema)) body: DeclareScheduleDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ): Promise<StudentSchedule> {
    return this.schedules.declareOwn(user.profile.id, body, requestId);
  }
}

@Controller('admin')
@Auth('ADMIN', 'TEACHER')
export class SchedulesAdminController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get('schedules')
  list(
    @Query(new ZodBodyPipe(scheduleListQuerySchema)) query: ScheduleListQuery,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PageResult<ScheduleStatusRow>> {
    return this.schedules.listStatus(user, query);
  }

  @Get('students/:id/schedule')
  get(
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<StudentSchedule | null> {
    return this.schedules.getForStudent(user, studentId);
  }

  @Post('students/:id/schedule')
  change(
    @Param('id', new ParseUUIDPipe()) studentId: string,
    @Body(new ZodBodyPipe(changeScheduleSchema)) body: ChangeScheduleDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ): Promise<StudentSchedule> {
    return this.schedules.changeByStaff({ user, requestId }, studentId, body);
  }
}
