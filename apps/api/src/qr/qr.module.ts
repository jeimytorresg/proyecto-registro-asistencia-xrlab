import { Module } from '@nestjs/common';
import { QrTokenService } from './qr-token.service';

@Module({
  providers: [QrTokenService],
  exports: [QrTokenService],
})
export class QrModule {}
