import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { LinearWebhookEvent } from '../linear-webhook-events.js';
import { LinearWebhookRouter } from '../linear-webhook-router.js';
import type { LinearWebhookContext, LinearWebhookDispatcher, LinearWebhookKindHandler } from '../linear-webhook-router.js';

const ctx: LinearWebhookContext = { tenantId: TEST_TENANT_ID, deliveryId: '3f1e4d2c-6b7a-4c8d-9e0f-1a2b3c4d5e6f', workspaceId: 'org-1', receivedAt: new Date('2026-11-27T12:00:00.000Z') };
const ISSUE: LinearWebhookEvent = { kind: 'ISSUE', action: 'update', issueId: 'i1', teamId: 't1', stateId: 's1', stateType: 'started', previousStateId: null, updatedAt: null, changedAt: null, actor: { kind: 'NONE' } };

/** A handler that records what it was handed. */
function recording<K extends LinearWebhookEvent['kind']>(kind: K): LinearWebhookKindHandler<K> & { readonly seen: unknown[] } {
  const seen: unknown[] = [];
  return {
    kind,
    seen,
    handle: (event, context) => {
      seen.push({ event, context });
      return Promise.resolve({ kind: 'DONE' });
    },
  };
}

/** ADR-0124 §7: each accepted delivery goes to the one handler of its kind; T6 and T7 fill in the comment and issue handlers. */
describe('LinearWebhookRouter', () => {
  it('hands each event to the handler of its kind, with the delivery it came in', async () => {
    const issues = recording('ISSUE');
    const comments = recording('COMMENT');
    const router: LinearWebhookDispatcher = new LinearWebhookRouter([issues, comments]);

    expect(await router.route(ISSUE, ctx)).toEqual({ kind: 'DONE' });

    expect(issues.seen).toEqual([{ event: ISSUE, context: ctx }]);
    expect(comments.seen).toEqual([]);
  });

  it('answers DONE for a kind no handler takes: nothing to do', async () => {
    const router = new LinearWebhookRouter([recording('COMMENT')]);

    expect(await router.route({ kind: 'APP_REVOKED' }, ctx)).toEqual({ kind: 'DONE' });
  });

  it('answers what the handler answers, a retry too', async () => {
    const at = new Date('2026-11-27T13:00:00.000Z');
    const router = new LinearWebhookRouter([{ kind: 'ISSUE', handle: () => Promise.resolve({ kind: 'RETRY', at }) }]);

    expect(await router.route(ISSUE, ctx)).toEqual({ kind: 'RETRY', at });
  });

  it('refuses two handlers of one kind: which one runs would be an accident', () => {
    expect(() => new LinearWebhookRouter([recording('ISSUE'), recording('ISSUE')])).toThrow(/ISSUE/);
  });
});
