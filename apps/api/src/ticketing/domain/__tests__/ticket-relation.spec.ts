import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { TICKETS_RELATED, TICKETS_UNRELATED, TicketRelation } from '../ticket-relation.js';
import { TicketNotRelatableError } from '../ticketing.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const AGENT = '00000000-0000-7000-8000-00000000a001';
const LOW = '00000000-0000-7000-8000-0000000000c1';
const HIGH = '00000000-0000-7000-8000-0000000000c2';

describe('TicketRelation (ADR-0076 §1)', () => {
  const clock = new FakeClock(new Date('2026-10-21T12:00:00.000Z'));
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] },
    });
  });

  it('keeps the pair ordered, so relating A with B is the same relation as B with A', () => {
    const fromHigh = expectOk(TicketRelation.relate({ ticketId: HIGH, relatedTicketId: LOW, productId: PRODUCT }, ctx));
    const fromLow = expectOk(TicketRelation.relate({ ticketId: LOW, relatedTicketId: HIGH, productId: PRODUCT }, ctx));
    expect(fromHigh.pair).toEqual([LOW, HIGH]);
    expect(fromLow.pair).toEqual([LOW, HIGH]);
    expect(TicketRelation.pairOf(HIGH, LOW)).toEqual([LOW, HIGH]);
  });

  it('keeps who related the tickets, when, the product and the tenant, unversioned', () => {
    const relation = expectOk(TicketRelation.relate({ ticketId: HIGH, relatedTicketId: LOW, productId: PRODUCT }, ctx));
    expect(relation.toSnapshot()).toEqual({
      id: relation.id,
      version: 0,
      tenantId: TEST_TENANT_ID,
      productId: PRODUCT,
      a: LOW,
      b: HIGH,
      relatedBy: { type: 'AGENT', id: AGENT },
      relatedAt: new Date('2026-10-21T12:00:00.000Z'),
    });
  });

  it('keeps only the kind and id of who related, even when the agent acted through an AI assistant (ADR-0156 §11)', () => {
    const via = new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [], viaMcpClient: 'claude' },
    });
    const relation = expectOk(TicketRelation.relate({ ticketId: HIGH, relatedTicketId: LOW, productId: PRODUCT }, via));
    expect(relation.toSnapshot().relatedBy).toStrictEqual({ type: 'AGENT', id: AGENT });
  });

  it('records one event with the ids, the ticket it was related from first', () => {
    const relation = expectOk(TicketRelation.relate({ ticketId: HIGH, relatedTicketId: LOW, productId: PRODUCT }, ctx));
    expect(relation.peekEvents().map((e) => [e.type, e.payload, e.productId, e.aggregateType, e.aggregateId])).toEqual([
      [TICKETS_RELATED, { ticketId: HIGH, relatedTicketId: LOW, productId: PRODUCT }, PRODUCT, 'TicketRelation', relation.id],
    ]);
  });

  it('refuses to relate a ticket with itself, and records nothing', () => {
    const refused = TicketRelation.relate({ ticketId: LOW, relatedTicketId: LOW, productId: PRODUCT }, ctx);
    expect(expectErr(refused, TicketNotRelatableError).reason).toBe('SAME_TICKET');
  });

  it('records the unrelate from the ticket it was taken from, by whoever took it', () => {
    const relation = expectOk(TicketRelation.relate({ ticketId: HIGH, relatedTicketId: LOW, productId: PRODUCT }, ctx));
    relation.acknowledgeEvents(relation.peekEvents());
    relation.unrelate(LOW, ctx);
    expect(relation.peekEvents().map((e) => [e.type, e.payload])).toEqual([[TICKETS_UNRELATED, { ticketId: LOW, relatedTicketId: HIGH, productId: PRODUCT }]]);
  });

  it('names the other ticket of the pair', () => {
    const relation = expectOk(TicketRelation.relate({ ticketId: HIGH, relatedTicketId: LOW, productId: PRODUCT }, ctx));
    expect(relation.otherThan(LOW)).toBe(HIGH);
    expect(relation.otherThan(HIGH)).toBe(LOW);
  });

  it('rebuilds from a snapshot', () => {
    const relation = expectOk(TicketRelation.relate({ ticketId: HIGH, relatedTicketId: LOW, productId: PRODUCT }, ctx));
    const again = TicketRelation.fromSnapshot({ ...relation.toSnapshot(), version: 1 });
    expect(again.toSnapshot()).toEqual({ ...relation.toSnapshot(), version: 1 });
    expect(again.peekEvents()).toEqual([]);
  });
});
