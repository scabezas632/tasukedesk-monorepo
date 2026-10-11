import type { AgentTicketView } from '@tasuke/sdk';

type Message = AgentTicketView['messages'][number];

/** A reply is on its way while it is scheduled (inside its undo window) or being sent: the panel keeps reading the ticket until it left, failed or was undone. */
export const awaitsDelivery = (messages: readonly Message[]): boolean => messages.some((message) => message.reply?.status === 'SCHEDULED' || message.reply?.status === 'SENDING');

/** The whole seconds left until `sendAt` (rounded up, never below zero): what the countdown of the undo window shows. */
export const secondsUntil = (sendAt: string, now: number): number => Math.max(0, Math.ceil((Date.parse(sendAt) - now) / 1000));
