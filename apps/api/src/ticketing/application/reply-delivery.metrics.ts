import { counter, histogram } from '../../shared/application/metrics.js';
import { REPLY_FAILURE_REASONS } from '../domain/message.js';

/** Where a reply left: by e-mail, or in the app where the customer wrote (widget, API: delivered as soon as it is claimed, ADR-0034). */
export const REPLY_CHANNELS = ['EMAIL', 'IN_APP'] as const;
const CHANNEL = { channel: { oneOf: REPLY_CHANNELS } } as const;

export const REPLIES_SENT = counter('tasuke_replies_sent_total', 'Agent replies delivered to the customer, by channel.', CHANNEL);
export const REPLIES_FAILED = counter('tasuke_replies_failed_total', 'Agent replies that ended FAILED, by reason (the panel offers a resend).', {
  reason: { oneOf: REPLY_FAILURE_REASONS },
});
export const REPLY_TRANSIENT_FAILURES = counter('tasuke_reply_transient_failures_total', 'Delivery attempts the channel failed for now; the reply is retried.', {});
export const REPLY_WAITS_FOR_CHANNEL = counter(
  'tasuke_reply_channel_waits_total',
  'Delivery runs that found the channel unavailable (no mailbox, or a disconnected one) and paused without spending an attempt.',
  {},
);
/** From when the reply was due (its undo window over) to when it left: the delay the scheduler, the scanner and the channel added. */
export const REPLY_DELIVERY_DELAY = histogram('tasuke_reply_delivery_delay_seconds', 'Seconds from when a reply was due to when it was delivered, by channel.', CHANNEL, [
  1, 5, 15, 30, 60, 120, 300, 900, 1800, 3600, 7200,
]);
