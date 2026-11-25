import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../kernel/domain-context.js';
import type { DomainContext } from '../../kernel/domain-context.js';
import { ConcurrencyError } from '../../kernel/domain-error.js';
import { Err, Ok } from '../../kernel/result.js';
import type { Result } from '../../kernel/result.js';
import { walkDeactivatedAgentWork } from '../deactivated-agent-work.js';
import type { DeactivatedAgentWalk } from '../deactivated-agent-work.js';

const AGENT = '00000000-0000-7000-8000-0000000000e1';
const EVENT = '00000000-0000-7000-8000-0000000000f1';

/**
 * ADR-0065 §3: the walk both contexts run over a deactivated agent's items: page after page up to a budget, each item in its own unit of work as the system,
 * loaded again when another write wins in between, and done only when nothing is left to read.
 */
describe('walkDeactivatedAgentWork (ADR-0065)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-17T12:00:00.000Z')), new FakeIdGenerator());
  const command = { tenantId: TEST_TENANT_ID, agentId: AGENT, causationId: EVENT, correlationId: 'corr-1' };
  const deps = (options: { pageSize?: number; maxPages?: number } = {}) => ({ unitOfWork: new InMemoryUnitOfWork(), contexts, ...options });

  /** Items 1..count in order; `step` does the work of the even ones and passes the odd ones by, unless `act` says otherwise. */
  const itemsUpTo = (count: number, act?: (item: number, ctx: DomainContext) => Result<boolean, ConcurrencyError>) => {
    const reads: { limit: number; after: number | undefined }[] = [];
    const steps: { item: number; ctx: DomainContext }[] = [];
    const walk: DeactivatedAgentWalk<number> = {
      page: (limit, after) => {
        reads.push({ limit, after });
        return Promise.resolve(Array.from({ length: count }, (_, index) => index + 1).filter((item) => after === undefined || item > after).slice(0, limit));
      },
      step: (item, ctx) => {
        steps.push({ item, ctx });
        return Promise.resolve(act === undefined ? Ok(item % 2 === 0) : act(item, ctx));
      },
    };
    return { walk, reads, steps };
  };

  it('walks every item page after page from the last position, counting what it did, and is done at a short page', async () => {
    const { walk, reads, steps } = itemsUpTo(5);
    expect(await walkDeactivatedAgentWork(deps({ pageSize: 2 }), command, walk)).toEqual({ done: 2, complete: true });
    expect(steps.map((step) => step.item)).toEqual([1, 2, 3, 4, 5]);
    expect(reads).toEqual([{ limit: 2, after: undefined }, { limit: 2, after: 2 }, { limit: 2, after: 4 }]);
  });

  it('reads one empty page more after a full one before saying it is done', async () => {
    const { walk, reads } = itemsUpTo(4);
    expect(await walkDeactivatedAgentWork(deps({ pageSize: 2 }), command, walk)).toEqual({ done: 2, complete: true });
    expect(reads.at(-1)).toEqual({ limit: 2, after: 4 });
  });

  it('stops at its page budget and probes one item more: not done while one is left, done when none is', async () => {
    const left = itemsUpTo(5);
    expect(await walkDeactivatedAgentWork(deps({ pageSize: 2, maxPages: 2 }), command, left.walk)).toEqual({ done: 2, complete: false });
    expect(left.steps.map((step) => step.item)).toEqual([1, 2, 3, 4]);
    expect(left.reads.at(-1)).toEqual({ limit: 1, after: 4 });

    const none = itemsUpTo(4);
    expect(await walkDeactivatedAgentWork(deps({ pageSize: 2, maxPages: 2 }), command, none.walk)).toEqual({ done: 2, complete: true });
    expect(none.reads.at(-1)).toEqual({ limit: 1, after: 4 });
  });

  it('runs each item as the system (reason agent-deactivated), caused by the deactivation and in its causal chain', async () => {
    const { walk, steps } = itemsUpTo(1);
    await walkDeactivatedAgentWork(deps(), command, walk);
    expect(steps[0]?.ctx).toMatchObject({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'agent-deactivated' }, tenantId: TEST_TENANT_ID, causationId: EVENT, correlationId: 'corr-1' });
  });

  it('runs each item with the reason of a downgrade when the work is scoped to one product (ADR-0121 §4)', async () => {
    const { walk, steps } = itemsUpTo(1);
    await walkDeactivatedAgentWork(deps(), { ...command, productId: '00000000-0000-7000-8000-0000000000aa' }, walk);
    expect(steps[0]?.ctx).toMatchObject({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'product-role-changed' }, causationId: EVENT });
  });

  it('runs an item again in a fresh unit of work when another write wins in between, and throws the conflict past its last attempt', async () => {
    let conflicts = 2;
    const retried = itemsUpTo(1, () => (conflicts-- > 0 ? Err(new ConcurrencyError('Item', '1')) : Ok(true)));
    expect(await walkDeactivatedAgentWork(deps(), command, retried.walk)).toEqual({ done: 1, complete: true });
    expect(retried.steps).toHaveLength(3);
    expect(new Set(retried.steps.map((step) => step.ctx)).size).toBe(3);

    const lost = itemsUpTo(2, () => Err(new ConcurrencyError('Item', '1')));
    await expect(walkDeactivatedAgentWork(deps(), command, lost.walk)).rejects.toBeInstanceOf(ConcurrencyError);
    expect(lost.steps.map((step) => step.item)).toEqual([1, 1, 1]);
  });
});
