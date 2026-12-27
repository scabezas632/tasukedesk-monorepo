import type { ActorRef } from '../../../shared/kernel/actor-ref.js';

/** What ticketing asks of the bulletins of Shirase (ADR-0173 §4, §5). The bulletins context implements it. An unknown id, or a value that is not one, is neither. */
export interface BulletinDirectory {
  /** A published bulletin of the organization, open or closed: one a ticket may be linked to. */
  isPublished(bulletinId: string): Promise<boolean>;
  /** Whether the widget of this customer shows it to them now, as `GET /v1/me/bulletins` would. False too when that cannot be read: a bulletin keeps nobody from writing (§4). */
  isShownTo(customer: Extract<ActorRef, { type: 'CONTACT' }>, bulletinId: string): Promise<boolean>;
}
