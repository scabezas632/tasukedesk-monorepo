import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SLACK_SIGNATURE_WINDOW_SECONDS, verifySlackSignature } from '../slack-signature.js';

const SECRET = '8f742231b10e8888abcd99yyyzzz85a5';
const NOW = 1_762_531_200_000; // epoch ms
const BODY = Buffer.from('{"jsonrpc":"2.0","id":1,"method":"tools/list"}');

/** How Slack signs (https://docs.slack.dev/authentication/verifying-requests-from-slack). */
const sign = (body: Buffer, timestamp: string, secret = SECRET): string => `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:`).update(body).digest('hex')}`;
const at = (seconds: number): string => String(Math.floor(NOW / 1000) + seconds);

/** ADR-0077 §5 step 1: HMAC-SHA256 over `v0:<timestamp>:<raw body>`, constant-time comparison, a timestamp more than 5 minutes away is refused. */
describe('verifySlackSignature', () => {
  const verify = (over: { body?: Buffer; timestamp?: string | undefined; signature?: string | undefined; secret?: string }) => {
    const timestamp = 'timestamp' in over ? over.timestamp : at(0);
    const body = over.body ?? BODY;
    const signature = 'signature' in over ? over.signature : sign(body, timestamp ?? '');
    return verifySlackSignature({ signingSecret: over.secret ?? SECRET, timestamp, signature, rawBody: body, nowMs: NOW });
  };

  it('accepts a request signed with the signing secret over the raw body', () => {
    expect(verify({})).toBe(true);
  });

  it('refuses a signature made with another secret', () => {
    expect(verify({ signature: sign(BODY, at(0), 'another-secret') })).toBe(false);
  });

  it('refuses a body that changed after it was signed, even by one byte', () => {
    expect(verify({ signature: sign(BODY, at(0)), body: Buffer.from(BODY.toString().replace('list', 'lisT')) })).toBe(false);
  });

  it('refuses a stale or a future timestamp, and accepts one inside the window', () => {
    const window = SLACK_SIGNATURE_WINDOW_SECONDS;
    expect(window).toBe(300);
    expect(verify({ timestamp: at(-window - 1) })).toBe(false);
    expect(verify({ timestamp: at(window + 1) })).toBe(false);
    expect(verify({ timestamp: at(-window) })).toBe(true);
  });

  it('refuses missing or malformed headers without throwing', () => {
    expect(verify({ signature: undefined })).toBe(false);
    expect(verify({ timestamp: undefined, signature: sign(BODY, '') })).toBe(false);
    expect(verify({ timestamp: '12a', signature: sign(BODY, '12a') })).toBe(false);
    expect(verify({ signature: 'v0=abc' })).toBe(false);
    expect(verify({ signature: sign(BODY, at(0)).replace('v0=', 'v1=') })).toBe(false);
  });
});
