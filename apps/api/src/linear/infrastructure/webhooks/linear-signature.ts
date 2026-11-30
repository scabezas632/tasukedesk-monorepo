import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * linear.app/developers/webhooks («Securing webhooks»): a delivery whose `webhookTimestamp` is more than a minute away from now, either way, is refused; it
 * bounds the reuse of a captured delivery (ADR-0124 §7).
 */
export const LINEAR_WEBHOOK_WINDOW_MS = 60_000;

/** `Linear-Signature`: the HMAC-SHA256 of the raw body, hexadecimal (64 digits). */
const SIGNATURE = /^[0-9a-f]{64}$/i;

export interface LinearSignatureInput {
  /** `LINEAR_WEBHOOK_SECRET`: the signing secret of the installation's OAuth app webhook. */
  readonly signingSecret: string;
  readonly signature: string | undefined;
  /** The body exactly as it arrived, before any parsing: one changed byte changes the signature. */
  readonly rawBody: Buffer;
}

/**
 * ADR-0124 §7 (linear.app/developers/webhooks): `Linear-Signature` must be the hex HMAC-SHA256 of the raw body keyed with the signing secret, compared in
 * constant time. A missing or malformed header is a refusal, never an exception. Nothing here logs: the secret and the signature never reach a log.
 */
export function verifyLinearSignature(input: LinearSignatureInput): boolean {
  const { signature } = input;
  if (signature === undefined || !SIGNATURE.test(signature)) return false;
  const expected = createHmac('sha256', input.signingSecret).update(input.rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

/** Whether `webhookTimestamp` (Unix milliseconds, from the signed body) is within `LINEAR_WEBHOOK_WINDOW_MS` of `nowMs`. Anything that is no number is outside. */
export function withinLinearWebhookWindow(webhookTimestamp: number, nowMs: number): boolean {
  return Number.isFinite(webhookTimestamp) && Math.abs(nowMs - webhookTimestamp) <= LINEAR_WEBHOOK_WINDOW_MS;
}
