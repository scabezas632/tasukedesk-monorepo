import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LINEAR_WEBHOOK_WINDOW_MS, verifyLinearSignature, withinLinearWebhookWindow } from '../linear-signature.js';

const SECRET = 'lin_wh_8f742231b10e8888abcd99yyyzzz85a5';
const BODY = Buffer.from('{"action":"create","type":"Comment","organizationId":"8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f","webhookTimestamp":1764158400000}');

/** How Linear signs (linear.app/developers/webhooks, «Securing webhooks»): the hex HMAC-SHA256 of the raw body, keyed with the webhook's signing secret. */
const sign = (body: Buffer, secret = SECRET): string => createHmac('sha256', secret).update(body).digest('hex');

/** ADR-0124 §7: the `Linear-Signature` of a delivery is checked on the raw bytes, in constant time, before anything parses them. */
describe('verifyLinearSignature', () => {
  const verify = (over: { body?: Buffer; signature?: string | undefined; secret?: string }) => {
    const body = over.body ?? BODY;
    const signature = 'signature' in over ? over.signature : sign(body);
    return verifyLinearSignature({ signingSecret: over.secret ?? SECRET, signature, rawBody: body });
  };

  it('accepts a delivery signed with the signing secret over the raw body', () => {
    expect(verify({})).toBe(true);
  });

  it('accepts the hexadecimal signature in upper case too', () => {
    expect(verify({ signature: sign(BODY).toUpperCase() })).toBe(true);
  });

  it('refuses a body that changed after it was signed, even by one byte', () => {
    const tampered = Buffer.from(BODY);
    tampered[2] = (tampered[2] ?? 0) ^ 0x01;
    expect(verify({ signature: sign(BODY), body: tampered })).toBe(false);
  });

  it('refuses a signature made with another secret', () => {
    expect(verify({ signature: sign(BODY, 'another-secret') })).toBe(false);
  });

  it.each([
    ['no header', undefined],
    ['an empty header', ''],
    ['a value that is not hexadecimal', 'z'.repeat(64)],
    ['a hexadecimal value of the wrong length', sign(BODY).slice(0, 62)],
    ['a value with a prefix', `sha256=${sign(BODY)}`],
  ])('refuses %s without throwing', (_, signature) => {
    expect(verify({ signature })).toBe(false);
  });
});

/** linear.app/developers/webhooks: «verify it's within a minute of the time your system sees it to guard against replay attacks». */
describe('withinLinearWebhookWindow', () => {
  const NOW = 1_764_158_400_000;

  it('is a minute either way', () => {
    expect(LINEAR_WEBHOOK_WINDOW_MS).toBe(60_000);
  });

  it.each([
    ['now', NOW, true],
    ['a minute ago', NOW - 60_000, true],
    ['a minute ahead', NOW + 60_000, true],
    ['just over a minute ago', NOW - 60_001, false],
    ['just over a minute ahead', NOW + 60_001, false],
    ['a timestamp in seconds', NOW / 1000, false],
    ['no number', Number.NaN, false],
  ])('%s → %s', (_, timestamp, expected) => {
    expect(withinLinearWebhookWindow(timestamp, NOW)).toBe(expected);
  });
});
