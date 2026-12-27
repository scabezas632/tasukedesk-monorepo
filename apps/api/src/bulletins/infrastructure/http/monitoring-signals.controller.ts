import { Controller, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import type { MonitoringActorRef } from '../../application/authenticate-monitoring-key.js';
import { ReceiveMonitoringSignal } from '../../application/receive-monitoring-signal.js';
import { MonitoringSignalTooLargeError } from '../../domain/monitoring.errors.js';
import { CurrentMonitoring, MonitoringKeyGuard } from './monitoring-key.guard.js';
import type { RequestWithMonitoringRawBody } from './monitoring-signal-body.js';

/**
 * `POST /v1/monitoring/signals` (ADR-0173 §6): where a monitoring tool sends its signals, with the key of its connection. The 202 has no body and says only that the signal arrived;
 * what it did, or why it was ignored, is shown in the panel to who can fix it. A 429 or a fault makes the tool try again. Not in the OpenAPI document: no client of the API calls it,
 * and its format is in docs/06-integraciones.md.
 */
@ApiExcludeController()
@Controller({ path: 'monitoring/signals', version: '1' })
@UseGuards(MonitoringKeyGuard)
export class MonitoringSignalsController {
  constructor(private readonly receiveSignal: ReceiveMonitoringSignal) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  async receive(@Req() { monitoringRawBody: body }: RequestWithMonitoringRawBody, @CurrentMonitoring() actor: MonitoringActorRef): Promise<void> {
    if (body === undefined) throw new Error('The route of the signals was mounted without its raw body reader (useMonitoringRawBody)');
    if (body.bytes === undefined) throw new DomainProblemException(new MonitoringSignalTooLargeError());
    const received = await this.receiveSignal.execute({ actor, message: body.bytes });
    if (received.isOk()) return;
    const refusal = received.unwrapErr();
    throw new DomainProblemException(refusal, { 'Retry-After': String(refusal.retryAfterSeconds) });
  }
}
