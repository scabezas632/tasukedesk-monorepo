import { Controller, Inject, NotFoundException, Optional, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { DomainProblemException } from '../../../shared/infrastructure/http/problem-exceptions.js';
import { NestAppLogger } from '../../../shared/infrastructure/nest-app-logger.js';
import { LinearWebhookRejectedError, LinearWebhookTooLargeError } from '../../domain/linear.errors.js';
import { LINEAR_WEBHOOK_GATE, LINEAR_WEBHOOKS_LOGGER } from '../../linear.tokens.js';
import type { LinearWebhookDecision, LinearWebhookGate } from '../webhooks/linear-webhook-gate.js';
import { linearDeliveryIdSchema } from '../webhooks/linear-webhook.schemas.js';
import type { RequestWithLinearRawBody } from '../webhooks/linear-webhook-raw-body.js';

/** The part of the response the controller writes on success. */
interface EmptyReply {
  status(code: number): { end(): void };
}

const header = (request: RequestWithLinearRawBody, name: string): string | undefined => {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
};

/**
 * ADR-0124 §7: `POST /v1/integrations/linear/webhooks`, where Linear delivers the webhooks of the installation's OAuth app. Public (no guard: the signature
 * is the authentication), it reads its body raw (`useLinearRawBodies`, 1 MiB) and only translates: `LinearWebhookGate` decides. Every verified delivery is
 * answered 200 with no body; without a signing secret the route answers the 404 of a route that does not exist; a refusal is a Problem that says nothing
 * more (401, 413). A fault is a 500, so Linear retries. Not in the OpenAPI document: only Linear calls it.
 */
@ApiExcludeController()
@Controller({ path: 'integrations/linear/webhooks', version: '1' })
export class LinearWebhooksController {
  private readonly logger: AppLogger;

  constructor(
    @Inject(LINEAR_WEBHOOK_GATE) private readonly gate: Pick<LinearWebhookGate, 'admit'>,
    /** Not provided in the app (Nest's logger then); a test passes its fake. */
    @Optional() @Inject(LINEAR_WEBHOOKS_LOGGER) logger?: AppLogger,
  ) {
    this.logger = logger ?? new NestAppLogger('LinearWebhooks');
  }

  @Post()
  async receive(@Req() request: RequestWithLinearRawBody, @Res() response: EmptyReply): Promise<void> {
    const deliveryId = header(request, 'linear-delivery');
    const decision = await this.gate.admit({ rawBody: request.linearRawBody, signature: header(request, 'linear-signature'), deliveryId }).catch((error: unknown) => {
      // The delivery id ties the 500 to the delivery Linear will retry; only a valid one is logged, never other text of the header.
      const valid = linearDeliveryIdSchema.safeParse(deliveryId);
      this.logger.error('linear_webhook_failed', { errorName: error instanceof Error ? error.name : 'Unknown', ...(valid.success ? { deliveryId: valid.data } : {}) });
      throw error;
    });
    switch (decision.kind) {
      case 'closed':
        throw new NotFoundException();
      case 'rejected':
        throw new DomainProblemException(new LinearWebhookRejectedError());
      case 'tooLarge':
        throw new DomainProblemException(new LinearWebhookTooLargeError());
      case 'answered':
        response.status(200).end();
        return;
      default:
        // A new kind of decision must be answered here: with `@Res()` a case that falls through would leave Linear's request hanging.
        return unanswered(decision);
    }
  }
}

function unanswered(decision: never): never {
  throw new Error(`Unanswered Linear webhook decision ${(decision as LinearWebhookDecision).kind}`);
}
