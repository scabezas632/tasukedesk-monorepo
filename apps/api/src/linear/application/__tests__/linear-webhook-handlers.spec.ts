import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryLinearConnectionRepository } from '../../../../test/fakes/in-memory-linear.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { LINEAR_CONNECTED, LINEAR_CONNECTION_REVOKED, LinearConnection } from '../../domain/linear-connection.js';
import { LinearAppRevokedHandler, LinearCommentChangeHandler, LinearIssueChangeHandler } from '../linear-webhook-handlers.js';
import type { LinearWebhookContext } from '../linear-webhook-router.js';

const ctx: LinearWebhookContext = { tenantId: TEST_TENANT_ID, deliveryId: '3f1e4d2c-6b7a-4c8d-9e0f-1a2b3c4d5e6f', workspaceId: 'org-1', receivedAt: new Date('2026-11-27T12:00:00.000Z') };
const system = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } as const;

/** ADR-0124 §7: what an accepted delivery does. T5 acts on the app's revocation only; the issue and comment handlers are seams for T7 and T6. */
describe('the handlers of Linear webhooks', () => {
  let clock: FakeClock;
  let connections: InMemoryLinearConnectionRepository;
  let logger: FakeAppLogger;
  let contexts: DefaultDomainContextFactory;

  const connect = async (workspaceId = 'org-1'): Promise<void> => {
    const connection = expectOk(
      LinearConnection.connect(
        { workspace: { id: workspaceId, name: 'Acme', urlKey: 'acme' }, appActorId: 'app-user-1', tokens: { accessToken: 'a' as SealedSecret, refreshToken: 'r' as SealedSecret, accessExpiresAt: new Date('2026-11-28T12:00:00.000Z') } },
        contexts.create({ actor: system }),
      ),
    );
    expectOk(await connections.save(connection));
  };

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
    connections = new InMemoryLinearConnectionRepository();
    logger = new FakeAppLogger();
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  });

  describe('LinearAppRevokedHandler', () => {
    const handler = () => new LinearAppRevokedHandler({ connections, contexts, unitOfWork: new InMemoryUnitOfWork(), logger });

    it("marks the organization's connection REVOKED with its event, as the system", async () => {
      await connect();

      expect(await handler().handle({ kind: 'APP_REVOKED' }, ctx)).toEqual({ kind: 'DONE' });

      expect(connections.stored()).toMatchObject({ status: 'REVOKED', revokedAt: clock.now() });
      expect(connections.outbox.map((event) => [event.type, event.actor])).toEqual([
        [LINEAR_CONNECTED, { type: 'SYSTEM', id: 'test' }],
        [LINEAR_CONNECTION_REVOKED, { type: 'SYSTEM', id: 'linear-app-revoked' }],
      ]);
      expect(logger.warnings).toEqual([{ event: 'linear_connection_revoked', fields: { connectionId: connections.stored()?.id ?? '', source: 'WEBHOOK' } }]);
    });

    it('changes nothing for a connection already REVOKED (a second delivery, or a refresh that found it first)', async () => {
      await connect();
      await handler().handle({ kind: 'APP_REVOKED' }, ctx);

      expect(await handler().handle({ kind: 'APP_REVOKED' }, ctx)).toEqual({ kind: 'DONE' });
      expect(connections.outbox.filter((event) => event.type === LINEAR_CONNECTION_REVOKED)).toHaveLength(1);
    });

    it.each([
      ['no connection', () => Promise.resolve()],
      ['a connection of another workspace (replaced since the delivery)', () => connect('org-9')],
    ])('does nothing with %s', async (_, arrange) => {
      await arrange();

      expect(await handler().handle({ kind: 'APP_REVOKED' }, ctx)).toEqual({ kind: 'DONE' });
      expect(connections.outbox.filter((event) => event.type === LINEAR_CONNECTION_REVOKED)).toEqual([]);
    });

    it('retries when the connection changed meanwhile (a refresh rotated it), with an info line and no warning', async () => {
      await connect();
      connections.beforeNextWrite = () => {
        const current = connections.stored();
        if (current !== undefined) connections.overwrite({ ...current, version: current.version + 1 });
      };

      expect(await handler().handle({ kind: 'APP_REVOKED' }, ctx)).toEqual({ kind: 'RETRY' });
      expect(connections.stored()?.status).toBe('CONNECTED');
      expect(logger.infos).toEqual([{ event: 'linear_revocation_conflict', fields: { connectionId: connections.stored()?.id ?? '', deliveryId: ctx.deliveryId } }]);
      expect(logger.warnings).toEqual([]);
    });

    it('logs any other failure of the save with its ids at warn level, and lets it through for the scheduler to retry within its bound', async () => {
      await connect();
      connections.save = () => Promise.reject(new TypeError('connection refused'));

      await expect(handler().handle({ kind: 'APP_REVOKED' }, ctx)).rejects.toThrow(TypeError);

      expect(logger.warnings).toEqual([{ event: 'linear_revocation_failed', fields: { connectionId: connections.stored()?.id ?? '', deliveryId: ctx.deliveryId, errorName: 'TypeError' } }]);
    });

    it('leaves alone a connection made after the delivery was received (the workspace was connected again since): the revocation was of an older grant', async () => {
      clock.advance({ minutes: 30 });
      await connect(); // the same workspace, connected again after the delivery

      expect(await handler().handle({ kind: 'APP_REVOKED' }, ctx)).toEqual({ kind: 'DONE' });

      expect(connections.stored()?.status).toBe('CONNECTED');
      expect(connections.outbox.filter((event) => event.type === LINEAR_CONNECTION_REVOKED)).toEqual([]);
      expect(logger.infos).toEqual([{ event: 'linear_revocation_stale', fields: { connectionId: connections.stored()?.id ?? '', deliveryId: ctx.deliveryId } }]);
    });

    it('still revokes a connection made before the delivery was received', async () => {
      clock.advance({ minutes: -30 });
      await connect();
      clock.advance({ minutes: 30 });

      expect(await handler().handle({ kind: 'APP_REVOKED' }, ctx)).toEqual({ kind: 'DONE' });
      expect(connections.stored()?.status).toBe('REVOKED');
    });
  });

  describe('the seams of the issue and comment syncs', () => {
    it('take an issue change and a comment, do nothing yet, and say so at debug level with ids only', async () => {
      const lines: Array<{ event: string; fields: object }> = [];
      const debug = (event: string, fields: Readonly<Record<string, string>>) => void lines.push({ event, fields });

      expect(await new LinearIssueChangeHandler({ debug }).handle({ kind: 'ISSUE', action: 'update', issueId: 'i1', teamId: 't1', stateId: 's1', stateType: 'started' }, ctx)).toEqual({ kind: 'DONE' });
      expect(
        await new LinearCommentChangeHandler({ debug }).handle({ kind: 'COMMENT', action: 'create', commentId: 'c1', issueId: 'i1', body: 'Secret comment body', userId: 'u1', userEmail: 'grace@example.com' }, ctx),
      ).toEqual({ kind: 'DONE' });

      expect(lines).toEqual([
        { event: 'linear_issue_change_received', fields: { deliveryId: ctx.deliveryId, issueId: 'i1', action: 'update' } },
        { event: 'linear_comment_received', fields: { deliveryId: ctx.deliveryId, commentId: 'c1', action: 'create' } },
      ]);
    });
  });
});
