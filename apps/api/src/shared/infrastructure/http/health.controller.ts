import { Controller, Get } from '@nestjs/common';
import type { HealthStatus } from '@tasuke/contracts';
import { healthStatusSchema } from '@tasuke/contracts';
import { ApiOk } from './openapi/api-ok.decorator.js';
import { ApiProblems } from './openapi/api-problems.decorator.js';

/** Liveness only: it must not depend on Mongo or any other infrastructure. */
@Controller({ path: 'health', version: '1' })
export class HealthController {
  @Get()
  @ApiOk(healthStatusSchema, { description: 'The process is alive' })
  @ApiProblems(500)
  live(): HealthStatus {
    return { status: 'ok' };
  }
}
