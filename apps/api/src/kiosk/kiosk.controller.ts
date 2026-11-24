import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Auth, CurrentUser } from '../auth/auth.decorators';
import type { AuthenticatedUser } from '../auth/jwt-auth.guard';
import { MessagedResponse } from '../common/messaged-response';
import { RequestId } from '../common/request-id.decorator';
import { ResponseMessage } from '../common/response-message.decorator';
import { ZodBodyPipe } from '../common/zod-body.pipe';
import type { QrBatch } from '../qr/qr-token.types';
import {
  type CloseSessionDto,
  closeSessionSchema,
  type OpenSessionDto,
  openSessionSchema,
  type QrBatchDto,
  qrBatchSchema,
} from './kiosk.schemas';
import { type KioskActor, type KioskSessionInfo, KioskService } from './kiosk.service';

const toActor = (user: AuthenticatedUser, requestId: string): KioskActor => ({
  userProfileId: user.profile.id,
  role: user.role,
  requestId,
});

@Controller('kiosk')
@Auth('ADMIN', 'TEACHER')
export class KioskController {
  constructor(private readonly kiosk: KioskService) {}

  @Post('sessions/open')
  @HttpCode(200)
  async open(
    @Body(new ZodBodyPipe(openSessionSchema)) body: OpenSessionDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ): Promise<MessagedResponse<{ session: KioskSessionInfo; reused: boolean }>> {
    const result = await this.kiosk.openSession(body.kioskCode, toActor(user, requestId));

    return new MessagedResponse(result, result.reused ? 'Sesión de kiosko reutilizada.' : 'Sesión de kiosko abierta.');
  }

  @Post('sessions/close')
  @HttpCode(200)
  @ResponseMessage('Sesión de kiosko cerrada.')
  close(
    @Body(new ZodBodyPipe(closeSessionSchema)) body: CloseSessionDto,
    @CurrentUser() user: AuthenticatedUser,
    @RequestId() requestId: string,
  ): Promise<{ session: KioskSessionInfo }> {
    return this.kiosk.closeSession(body.kioskSessionId, toActor(user, requestId));
  }

  @Post('qr/batch')
  @HttpCode(200)
  @ResponseMessage('Lote QR generado.')
  qrBatch(@Body(new ZodBodyPipe(qrBatchSchema)) body: QrBatchDto): Promise<QrBatch> {
    return this.kiosk.createQrBatch(body.kioskSessionId, body.batchSeconds);
  }
}
