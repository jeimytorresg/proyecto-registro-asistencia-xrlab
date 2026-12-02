import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { EmailOutboxProcessor } from './email-outbox.processor';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  imports: [AuthModule, MailModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, EmailOutboxProcessor],
  exports: [NotificationsService, EmailOutboxProcessor],
})
export class NotificationsModule {}
