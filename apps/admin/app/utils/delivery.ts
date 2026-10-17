import type { AgentTicketView } from '@tasuke/sdk';

type Message = AgentTicketView['messages'][number];

/** A reply is on its way while it is scheduled (inside its undo window) or being sent: the panel keeps reading the ticket until it left, failed or was undone. */
export const awaitsDelivery = (messages: readonly Message[]): boolean => messages.some((message) => message.reply?.status === 'SCHEDULED' || message.reply?.status === 'SENDING');

/** The whole seconds left until `sendAt` (rounded up, never below zero): what the countdown of the undo window shows. */
export const secondsUntil = (sendAt: string, now: number): number => Math.max(0, Math.ceil((Date.parse(sendAt) - now) / 1000));

/** The bounce codes the panel words (ADR-0061 §6, `tickets.delivery.bounce.<CODE>`); a code it does not know yet (clients tolerate new values) is left unworded. */
const BOUNCE_CODES: ReadonlySet<string> = new Set(['UNKNOWN_RECIPIENT', 'MAILBOX_FULL', 'MAILBOX_UNAVAILABLE', 'REJECTED', 'OTHER']);
export const bounceReasonKey = (code: string | null | undefined): string | undefined => (code != null && BOUNCE_CODES.has(code) ? `tickets.delivery.bounce.${code}` : undefined);
