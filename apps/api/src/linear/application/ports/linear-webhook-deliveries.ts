import type { Option } from '../../../shared/kernel/result.js';
import type { LinearWebhookEvent } from '../linear-webhook-events.js';

/** How long a delivery is remembered: Linear retries after 1 minute, 1 hour and 6 hours, so a week covers every retry with room to spare. */
export const LINEAR_WEBHOOK_DELIVERY_RETENTION_SECONDS = 7 * 24 * 60 * 60;

/** A delivery Tasuke took in. `event` is dropped once it was processed, so the text of a comment is kept no longer than its work needs. */
export interface LinearWebhookDeliveryRecord {
  readonly deliveryId: string;
  readonly workspaceId: string;
  readonly receivedAt: Date;
  /** `null` once processed. */
  readonly event: LinearWebhookEvent | null;
}

/**
 * ADR-0124 §7, the inbox of Linear's webhooks: one record per (organization, `Linear-Delivery`), kept `LINEAR_WEBHOOK_DELIVERY_RETENTION_SECONDS`. Always in
 * the organization of the context. Every `deliveryId` is the canonical lower-case id (`LinearWebhookDelivery.deliveryId`); stores compare it as given.
 */
export interface LinearWebhookDeliveries {
  find(deliveryId: string): Promise<Option<LinearWebhookDeliveryRecord>>;
  /**
   * Records a new delivery, joining the unit of work it is called in. A delivery already recorded is refused by the store (a unique index), which throws:
   * the caller looks it up first, so only two copies of one delivery racing each other get there, and the loser's request fails for Linear to retry.
   */
  record(delivery: { readonly deliveryId: string; readonly workspaceId: string; readonly receivedAt: Date; readonly event: LinearWebhookEvent }): Promise<void>;
  /** The delivery was processed: its event is dropped and the record stays, so a retry of Linear is still known. Unknown deliveries change nothing. */
  markProcessed(deliveryId: string, at: Date): Promise<void>;
}
