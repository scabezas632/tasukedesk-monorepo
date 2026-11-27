import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemoryLinearWorkspaceTenants } from '../../../../../test/fakes/in-memory-linear.js';
import { OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import type { LinearWebhookAcceptance } from '../../../application/accept-linear-webhook.js';
import type { LinearWebhookDelivery } from '../../../application/linear-webhook-events.js';
import { LinearWebhookGate } from '../linear-webhook-gate.js';

const SECRET = 'lin_wh_gate-secret';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const DELIVERY = '3f1e4d2c-6b7a-4c8d-9e0f-1a2b3c4d5e6f';
const NOW = new Date('2026-11-27T12:00:00.000Z');

const comment = (over: Record<string, unknown> = {}) => ({
  action: 'create',
  type: 'Comment',
  actor: { id: 'grace', type: 'user', name: 'Grace', email: 'grace@example.com' },
  data: { id: 'c1', body: 'Secret comment body', issueId: 'i1', userId: 'grace', user: { id: 'grace', email: 'grace@example.com' } },
  organizationId: WORKSPACE,
  webhookTimestamp: NOW.getTime() - 2_000,
  ...over,
});
const bytesOf = (body: unknown): Buffer => Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
const sign = (bytes: Buffer, secret = SECRET): string => createHmac('sha256', secret).update(bytes).digest('hex');

/** ADR-0124 §7, the order of the checks: raw bytes, signature, parse, replay window, organization, then the inbox; Linear always gets an answer at once. */
describe('LinearWebhookGate', () => {
  let logger: FakeAppLogger;
  let workspaces: InMemoryLinearWorkspaceTenants;
  let entered: TenantId[];
  let accepted: LinearWebhookDelivery[];
  let acceptance: LinearWebhookAcceptance;
  let secret: string | undefined;

  const gate = () =>
    new LinearWebhookGate({
      secret,
      clock: new FakeClock(NOW),
      workspaces,
      enter: (tenantId) => void entered.push(tenantId),
      accept: {
        execute: ({ delivery }) => {
          accepted.push(delivery);
          return Promise.resolve(acceptance);
        },
      },
      logger,
    });
  const admit = (body: unknown, over: { signature?: string | undefined; deliveryId?: string | undefined; tooLarge?: boolean } = {}) => {
    const bytes = bytesOf(body);
    return gate().admit({
      rawBody: over.tooLarge === true ? { bytes: undefined, tooLarge: true } : { bytes, tooLarge: false },
      signature: 'signature' in over ? over.signature : sign(bytes),
      deliveryId: 'deliveryId' in over ? over.deliveryId : DELIVERY,
    });
  };

  beforeEach(() => {
    logger = new FakeAppLogger();
    workspaces = new InMemoryLinearWorkspaceTenants();
    workspaces.owners.set(WORKSPACE, OTHER_TENANT_ID);
    entered = [];
    accepted = [];
    acceptance = 'ACCEPTED';
    secret = SECRET;
  });

  it('enters the organization of the workspace and hands the delivery to the inbox', async () => {
    expect(await admit(comment())).toEqual({ kind: 'answered', outcome: 'ACCEPTED' });

    expect(entered).toEqual([OTHER_TENANT_ID]);
    expect(accepted).toEqual([expect.objectContaining({ deliveryId: DELIVERY, workspaceId: WORKSPACE, actorId: 'grace', event: expect.objectContaining({ kind: 'COMMENT', commentId: 'c1' }) as unknown })]);
  });

  it('hands the delivery id on in lower case, however Linear spelled it, so the inbox and its task share one key', async () => {
    expect(await admit(comment(), { deliveryId: '3F1E4D2C-6b7a-4C8D-9e0f-1A2B3C4D5E6F' })).toEqual({ kind: 'answered', outcome: 'ACCEPTED' });

    expect(accepted.map((delivery) => delivery.deliveryId)).toEqual([DELIVERY]);
  });

  it('fails loud when the body was not read raw (the raw-body middleware is not mounted): a 500 for Linear to retry, never a guess', async () => {
    await expect(gate().admit({ rawBody: undefined, signature: 'x', deliveryId: DELIVERY })).rejects.toThrow(/useLinearRawBodies/);
    expect(accepted).toEqual([]);
  });

  it.each(['DUPLICATE', 'IGNORED'] as const)('answers what the inbox decided (%s)', async (outcome) => {
    acceptance = outcome;
    expect(await admit(comment())).toEqual({ kind: 'answered', outcome });
  });

  it('is closed without a signing secret, and says so in the log once', async () => {
    secret = undefined;
    const closed = gate();
    const input = { rawBody: { bytes: bytesOf(comment()), tooLarge: false }, signature: sign(bytesOf(comment())), deliveryId: DELIVERY };

    expect(await closed.admit(input)).toEqual({ kind: 'closed' });
    expect(await closed.admit(input)).toEqual({ kind: 'closed' });
    expect(logger.warnings).toEqual([{ event: 'linear_webhook_not_configured', fields: {} }]);
    expect(accepted).toEqual([]);
  });

  it.each([
    ['no signature', { signature: undefined }, 'BAD_SIGNATURE'],
    ['a signature of another secret', { signature: sign(bytesOf(comment()), 'another-secret') }, 'BAD_SIGNATURE'],
    ['a signature of other bytes', { signature: sign(bytesOf({ ...comment(), action: 'remove' })) }, 'BAD_SIGNATURE'],
    ['no Linear-Delivery', { deliveryId: undefined }, 'NO_DELIVERY_ID'],
    ['a Linear-Delivery that is no UUID v4', { deliveryId: 'delivery-1' }, 'NO_DELIVERY_ID'],
  ])('rejects %s, reading nothing further', async (_, over, reason) => {
    expect(await admit(comment(), over)).toEqual({ kind: 'rejected' });

    expect(entered).toEqual([]);
    expect(logger.warnings).toEqual([{ event: 'linear_webhook_rejected', fields: { reason } }]);
  });

  it.each([
    ['older than a minute', NOW.getTime() - 60_001],
    ['more than a minute ahead', NOW.getTime() + 60_001],
  ])('rejects a delivery signed %s (a replay)', async (_, webhookTimestamp) => {
    expect(await admit(comment({ webhookTimestamp }))).toEqual({ kind: 'rejected' });
    expect(logger.warnings).toEqual([{ event: 'linear_webhook_rejected', fields: { reason: 'STALE' } }]);
    expect(accepted).toEqual([]);
  });

  it('refuses a body over the size limit before anything else', async () => {
    expect(await admit(comment(), { tooLarge: true, signature: undefined })).toEqual({ kind: 'tooLarge' });
    expect(logger.warnings).toEqual([{ event: 'linear_webhook_too_large', fields: {} }]);
  });

  it('answers a workspace no organization connected, so Linear neither retries nor disables the webhook', async () => {
    workspaces.owners.clear();

    expect(await admit(comment())).toEqual({ kind: 'answered', outcome: 'UNKNOWN_WORKSPACE' });
    expect(entered).toEqual([]);
    expect(logger.infos).toEqual([{ event: 'linear_webhook_unknown_workspace', fields: { workspaceId: WORKSPACE } }]);
  });

  it('answers a signed delivery of a kind it does not take, with its type only in the log', async () => {
    expect(await admit(comment({ type: 'Project', data: { id: 'p1' } }))).toEqual({ kind: 'answered', outcome: 'UNHANDLED' });
    expect(logger.infos).toEqual([{ event: 'linear_webhook_unhandled', fields: { type: 'Project' } }]);
    expect(entered).toEqual([]);
  });

  it('answers a signed delivery it cannot read, without echoing it', async () => {
    const text = '{"not":"linear", "secret": "Secret comment body"';
    expect(await admit(text)).toEqual({ kind: 'answered', outcome: 'UNREADABLE' });
    expect(await admit({ hello: 'Secret comment body' })).toEqual({ kind: 'answered', outcome: 'UNREADABLE' });
    expect(logger.warnings).toEqual([
      { event: 'linear_webhook_unreadable', fields: {} },
      { event: 'linear_webhook_unreadable', fields: {} },
    ]);
  });

  it('never logs the body, the signature, the secret or an e-mail', async () => {
    const bytes = bytesOf(comment());
    await admit(comment());
    await admit(comment(), { signature: sign(bytes, 'x') });
    await admit(comment({ webhookTimestamp: 0 }));

    expect(JSON.stringify([logger.infos, logger.warnings, logger.errors])).not.toMatch(new RegExp(`Secret comment body|grace@example.com|${SECRET}|${sign(bytes)}`));
  });
});
