import { Controller, Get } from '@nestjs/common';

/** Liveness only: it must not depend on Mongo or any other infrastructure. */
@Controller({ path: 'health', version: '1' })
export class HealthController {
  @Get()
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
