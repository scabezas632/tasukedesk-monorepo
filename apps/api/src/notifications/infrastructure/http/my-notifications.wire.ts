import type { AgentNotification } from '@tasuke/contracts';
import type { MyNotificationRow } from '../../application/my-notifications.js';

/**
 * One notice of the bell as the wire shows it: instants as text, `automation` only on an `AUTOMATION_NOTICE` (ADR-0085 §3) and `subscription` (what a
 * `SUBSCRIPTION_TICKET` follows, with the reader's current name, ADR-0140 §2) only on that kind; every other notice keeps the shape it had.
 */
export function myNotificationView({ automation, subscription, ...row }: MyNotificationRow & { readonly automation: NonNullable<AgentNotification['automation']> | null }): AgentNotification {
  return {
    ...row,
    ...(automation === null ? {} : { automation }),
    ...(subscription === undefined ? {} : { subscription }),
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt === null ? null : row.readAt.toISOString(),
  };
}
