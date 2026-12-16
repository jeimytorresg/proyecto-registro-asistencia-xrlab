import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeviceErrorsAdminController, DeviceErrorsController } from './device-errors.controller';
import { DeviceErrorsService } from './device-errors.service';

@Module({
  imports: [AuthModule],
  controllers: [DeviceErrorsController, DeviceErrorsAdminController],
  providers: [DeviceErrorsService],
  exports: [DeviceErrorsService],
})
export class DeviceErrorsModule {}
