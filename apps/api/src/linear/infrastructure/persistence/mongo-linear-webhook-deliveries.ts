import { Schema } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { LinearWebhookEvent } from '../../application/linear-webhook-events.js';
import { LINEAR_WEBHOOK_DELIVERY_RETENTION_SECONDS } from '../../application/ports/linear-webhook-deliveries.js';
import type { LinearWebhookDeliveries, LinearWebhookDeliveryRecord } from '../../application/ports/linear-webhook-deliveries.js';
import { linearWebhookEventSchema } from '../webhooks/linear-webhook.schemas.js';

export const LINEAR_WEBHOOK_DELIVERIES_COLLECTION = 'linear_webhook_deliveries';
/** The Mongoose model name of the collection, one spelling for its registration and its lookup. */
export const LINEAR_WEBHOOK_DELIVERY_MODEL = 'LinearWebhookDelivery';

/** One delivery of a Linear webhook (ADR-0124 §7): its ids, and its event until it is processed (`$unset` then). Never the raw body or its signature. */
export interface LinearWebhookDeliveryDoc {
  tenantId: Binary;
  deliveryId: string;
  workspaceId: string;
  receivedAt: Date;
  event?: LinearWebhookEvent;
  processedAt?: Date;
}

export const LinearWebhookDeliverySchema = new Schema<LinearWebhookDeliveryDoc>(
  {
    tenantId: { type: Schema.Types.UUID, required: true },
    deliveryId: { type: String, required: true },
    workspaceId: { type: String, required: true },
    receivedAt: { type: Date, required: true },
    event: { type: Schema.Types.Mixed, required: false },
    processedAt: { type: Date, required: false },
  },
  { collection: LINEAR_WEBHOOK_DELIVERIES_COLLECTION, versionKey: false, timestamps: false, minimize: false },
);
// The unique key is what makes a delivery Linear sends again (its retries) a no-op.
LinearWebhookDeliverySchema.index({ tenantId: 1, deliveryId: 1 }, { unique: true, name: 'linear_webhook_deliveries_one_per_delivery' });
LinearWebhookDeliverySchema.index({ receivedAt: 1 }, { expireAfterSeconds: LINEAR_WEBHOOK_DELIVERY_RETENTION_SECONDS });

/** The delivery id as stored: the header's UUID in lower case, so a retry spelled in another case is the same delivery. */
const keyOf = (deliveryId: string): string => deliveryId.toLowerCase();

/** `LinearWebhookDeliveries` behind the tenant chokepoint. */
export class MongoLinearWebhookDeliveries implements LinearWebhookDeliveries {
  constructor(private readonly deliveries: TenantScopedCollection<LinearWebhookDeliveryDoc>) {}

  async find(deliveryId: string): Promise<Option<LinearWebhookDeliveryRecord>> {
    const doc = await this.deliveries.findOne({ deliveryId: keyOf(deliveryId) });
    if (doc === null) return None;
    let event: LinearWebhookEvent | null = null;
    if (doc.event !== undefined && doc.event !== null) {
      const parsed = linearWebhookEventSchema.safeParse(doc.event);
      if (!parsed.success) throw new Error('A stored Linear webhook delivery is corrupt'); // never its content
      event = parsed.data;
    }
    return Some({ deliveryId: doc.deliveryId, workspaceId: doc.workspaceId, receivedAt: doc.receivedAt, event });
  }

  async record(delivery: { readonly deliveryId: string; readonly workspaceId: string; readonly receivedAt: Date; readonly event: LinearWebhookEvent }): Promise<void> {
    await this.deliveries.create([{ deliveryId: keyOf(delivery.deliveryId), workspaceId: delivery.workspaceId, receivedAt: delivery.receivedAt, event: delivery.event }]);
  }

  async markProcessed(deliveryId: string, at: Date): Promise<void> {
    await this.deliveries.updateOne({ deliveryId: keyOf(deliveryId) }, { $set: { processedAt: at }, $unset: { event: '' } });
  }
}
