import { Controller, Get, Inject, Logger, ServiceUnavailableException } from '@nestjs/common';
import { readinessStatusSchema } from '@tasuke/contracts';
import type { ReadinessStatus } from '@tasuke/contracts';
import type { ReadinessProbe } from '../../application/readiness-probe.js';
import { READINESS_PROBE } from '../persistence/persistence.tokens.js';
import { describeError } from '../safe-error-code.js';
import { ApiOk } from './openapi/api-ok.decorator.js';
import { ApiProblems } from './openapi/api-problems.decorator.js';

/**
 * Readiness: the process can serve traffic only when its dependencies answer. It lives apart from the
 * liveness endpoint, which must keep answering 200 while a dependency is down (an orchestrator restarts a
 * process that is not alive, but only stops routing to one that is not ready).
 */
@Controller({ path: 'health/ready', version: '1' })
export class ReadinessController {
  private readonly logger = new Logger(ReadinessController.name);

  constructor(@Inject(READINESS_PROBE) private readonly probe: ReadinessProbe) {}

  @Get()
  @ApiOk(readinessStatusSchema, { description: 'The process and its dependencies are ready' })
  @ApiProblems(500, 503)
  async ready(): Promise<ReadinessStatus> {
    try {
      await this.probe.check();
    } catch (error) {
      // The filter answers a generic 503 problem: driver messages can echo the URI or credentials. Operators get
      // the classification (name and code) in the log; `warn` because a probe fails repeatedly while a dependency is down.
      this.logger.warn(`readiness_check_failed ${describeError(error)}`);
      throw new ServiceUnavailableException();
    }
    return { status: 'ready' };
  }
}
