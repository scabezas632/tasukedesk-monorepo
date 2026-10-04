import { Module } from '@nestjs/common';
import { HealthController } from './shared/infrastructure/http/health.controller.js';

@Module({
  controllers: [HealthController],
})
export class AppModule {}
