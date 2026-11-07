import { createHmac, timingSafeEqual } from 'node:crypto';

/** ADR-0077 §5 step 1: a request whose timestamp is more than 5 minutes away from now, either way, is refused; it bounds the reuse of a captured request. */
export const SLACK_SIGNATURE_WINDOW_SECONDS = 300;

/** Slack's `X-Slack-Request-Timestamp`: whole seconds since the epoch, digits only. */
const TIMESTAMP = /^\d{1,12}$/;
/** Slack's `X-Slack-Signature`: version `v0`, then the HMAC-SHA256 in lowercase hexadecimal. */
const SIGNATURE = /^v0=[0-9a-f]{64}$/;

export interface SlackSignatureInput {
  readonly signingSecret: string;
  readonly timestamp: string | undefined;
  readonly signature: string | undefined;
  /** The body exactly as it arrived, before any parsing: one changed byte changes the signature. */
  readonly rawBody: Buffer;
  readonly nowMs: number;
}

/**
 * ADR-0077 §5 step 1 (https://docs.slack.dev/authentication/verifying-requests-from-slack): `X-Slack-Signature` must be `v0=` plus the HMAC-SHA256 of
 * `v0:<X-Slack-Request-Timestamp>:<raw body>` keyed with the app's signing secret, compared in constant time, with the timestamp within
 * `SLACK_SIGNATURE_WINDOW_SECONDS` of now. Anything missing or malformed is a refusal, never an exception. Nothing here logs: the secret and the signature
 * never reach a log.
 */
export function verifySlackSignature(input: SlackSignatureInput): boolean {
  const { timestamp, signature } = input;
  if (timestamp === undefined || signature === undefined || !TIMESTAMP.test(timestamp) || !SIGNATURE.test(signature)) return false;
  if (Math.abs(input.nowMs / 1000 - Number(timestamp)) > SLACK_SIGNATURE_WINDOW_SECONDS) return false;
  const expected = createHmac('sha256', input.signingSecret).update(`v0:${timestamp}:`).update(input.rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(3), 'hex'));
}
