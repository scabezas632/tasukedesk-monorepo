import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { RawBody } from '../../../mcp/infrastructure/http/mcp-raw-body.js';
import type { AcceptLinearWebhook, LinearWebhookAcceptance } from '../../application/accept-linear-webhook.js';
import type { LinearWorkspaceTenants } from '../../application/ports/linear-workspace-tenants.js';
import { verifyLinearSignature, withinLinearWebhookWindow } from './linear-signature.js';
import { linearDeliveryIdSchema, linearWebhookDeliveryOf } from './linear-webhook.schemas.js';

/** Why a delivery was rejected (401), for the log only: the answer names none. */
type RejectedReason = 'BAD_SIGNATURE' | 'NO_DELIVERY_ID' | 'STALE';

/**
 * What the route answers: `closed` (404, no signing secret), `rejected` (401, nothing said why), `tooLarge` (413), or `answered` (200) with what became of
 * a verified delivery. Every verified delivery is answered 200, also one Tasuke does not take, so Linear neither retries it nor disables the webhook.
 */
export type LinearWebhookDecision =
  | { readonly kind: 'closed' }
  | { readonly kind: 'rejected' }
  | { readonly kind: 'tooLarge' }
  | { readonly kind: 'answered'; readonly outcome: LinearWebhookAcceptance | 'UNKNOWN_WORKSPACE' | 'UNHANDLED' | 'UNREADABLE' };

export interface LinearWebhookGateDeps {
  /** `LINEAR_WEBHOOK_SECRET`; `undefined` closes the gate. */
  readonly secret: string | undefined;
  readonly clock: Clock;
  readonly workspaces: Pick<LinearWorkspaceTenants, 'tenantOf'>;
  /** Stamps the organization the workspace resolved to on the request (the `TenantContext`), before anything of it is read. */
  readonly enter: (tenantId: TenantId) => void;
  readonly accept: Pick<AcceptLinearWebhook, 'execute'>;
  readonly logger: AppLogger;
}

export interface LinearWebhookRequest {
  readonly rawBody: RawBody | undefined;
  /** `Linear-Signature`. */
  readonly signature: string | undefined;
  /** `Linear-Delivery`. */
  readonly deliveryId: string | undefined;
}

/**
 * ADR-0124 §7, Linear's webhooks before the inbox, in this order: the raw bytes (over the size limit: 413); `Linear-Signature` over them, in constant time
 * (missing or wrong: 401); `Linear-Delivery` must be a UUID v4 (else 401); the JSON and its envelope; `webhookTimestamp` within a minute of now (a replay:
 * 401); the organization of Linear's `organizationId` (`LinearWorkspaceTenants`; unknown: answered and dropped); then `AcceptLinearWebhook` in that
 * organization, the actor being the system (golden rule 3: Linear's users are mapped by the work that needs them, T6). The work itself runs after the
 * answer, so Linear gets it well within its 5 seconds. Logs carry closed codes and Linear's ids only: never the body, the signature, the secret or an
 * e-mail.
 */
export class LinearWebhookGate {
  private warnedClosed = false;

  constructor(private readonly deps: LinearWebhookGateDeps) {}

  async admit(request: LinearWebhookRequest): Promise<LinearWebhookDecision> {
    const { secret, logger } = this.deps;
    if (secret === undefined) {
      if (!this.warnedClosed) logger.warn('linear_webhook_not_configured');
      this.warnedClosed = true;
      return { kind: 'closed' };
    }
    const raw = request.rawBody;
    if (raw === undefined) throw new Error('The Linear webhook body was not read raw: useLinearRawBodies is not mounted');
    if (raw.tooLarge || raw.bytes === undefined) {
      logger.warn('linear_webhook_too_large');
      return { kind: 'tooLarge' };
    }
    if (!verifyLinearSignature({ signingSecret: secret, signature: request.signature, rawBody: raw.bytes })) return this.rejected('BAD_SIGNATURE');
    const deliveryId = linearDeliveryIdSchema.safeParse(request.deliveryId);
    if (!deliveryId.success) return this.rejected('NO_DELIVERY_ID');

    const reading = linearWebhookDeliveryOf(this.json(raw.bytes), deliveryId.data);
    if (reading.kind === 'UNREADABLE') {
      logger.warn('linear_webhook_unreadable');
      return { kind: 'answered', outcome: 'UNREADABLE' };
    }
    if (!withinLinearWebhookWindow(reading.webhookTimestamp, this.deps.clock.now().getTime())) return this.rejected('STALE');
    if (reading.kind === 'UNHANDLED') {
      logger.info('linear_webhook_unhandled', { type: reading.type });
      return { kind: 'answered', outcome: 'UNHANDLED' };
    }

    const { delivery } = reading;
    const tenant = await this.deps.workspaces.tenantOf(delivery.workspaceId);
    if (tenant.isNone()) {
      logger.info('linear_webhook_unknown_workspace', { workspaceId: delivery.workspaceId });
      return { kind: 'answered', outcome: 'UNKNOWN_WORKSPACE' };
    }
    const tenantId = tenant.unwrap();
    this.deps.enter(tenantId);
    const outcome = await this.deps.accept.execute({ actor: { type: 'SYSTEM', tenantId, reason: 'linear-webhook' }, delivery });
    return { kind: 'answered', outcome };
  }

  private rejected(reason: RejectedReason): LinearWebhookDecision {
    this.deps.logger.warn('linear_webhook_rejected', { reason });
    return { kind: 'rejected' };
  }

  /** The verified bytes as JSON; `undefined` when they are none (then the envelope does not parse). */
  private json(bytes: Buffer): unknown {
    try {
      return JSON.parse(bytes.toString('utf8')) as unknown;
    } catch {
      return undefined;
    }
  }
}
