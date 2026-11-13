import { describe, expect, it } from 'vitest';
import type { TicketDependencyFact, TicketDependencyTransition } from '../ports/ticket-dependency-fact.store.js';
import { computeInternalRequestMetrics, openIntervalsOf } from '../internal-request-metrics.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const TI = '00000000-0000-7000-8000-0000000000b1';
const BILLING = '00000000-0000-7000-8000-0000000000b2';
const ticket = (n: number): string => `00000000-0000-7000-8000-0000000000c${n}`;
const FROM = new Date('2026-10-01T00:00:00.000Z');
const TO = new Date('2026-10-02T00:00:00.000Z');
const NOW = new Date('2026-10-05T00:00:00.000Z');
const at = (hours: number): Date => new Date(FROM.getTime() + hours * 3_600_000);
const HOUR = 3600;

let dependencies = 0;
const fact = (originTicket: number, dependentProductId: string, transitions: readonly TicketDependencyTransition[]): TicketDependencyFact => {
  dependencies += 1;
  return {
    dependencyId: `00000000-0000-7000-8000-0000000001${dependencies.toString(16).padStart(2, '0')}`,
    originTicketId: ticket(originTicket),
    originProductId: PRODUCT,
    dependentTicketId: `00000000-0000-7000-8000-0000000002${dependencies.toString(16).padStart(2, '0')}`,
    dependentProductId,
    transitions,
  };
};
const opened = (hours: number, version = 1): TicketDependencyTransition => ({ kind: 'OPENED', at: at(hours), version });
const resolved = (hours: number, version: number): TicketDependencyTransition => ({ kind: 'RESOLVED', at: at(hours), version });
const reopened = (hours: number, version: number): TicketDependencyTransition => ({ kind: 'REOPENED', at: at(hours), version });

const compute = (facts: readonly TicketDependencyFact[], now = NOW) => computeInternalRequestMetrics(facts, PRODUCT, FROM, TO, now);

describe('openIntervalsOf (ADR-0110 §3: open while the dependent ticket is not resolved)', () => {
  it('opens on the request, closes on a resolution and opens again on a reopening, by version whatever order they arrive in', () => {
    expect(openIntervalsOf([reopened(5, 3), opened(1), resolved(3, 2), resolved(8, 4)])).toEqual([
      { start: at(1), end: at(3) },
      { start: at(5), end: at(8) },
    ]);
  });

  it('keeps the last interval open while no resolution followed it, and ignores a resolution that has no opening yet', () => {
    expect(openIntervalsOf([opened(1)])).toEqual([{ start: at(1), end: null }]);
    expect(openIntervalsOf([resolved(3, 2)])).toEqual([]);
  });
});

describe('computeInternalRequestMetrics (ADR-0110 §6)', () => {
  it('answers zero and no destinations without dependencies', () => {
    expect(compute([])).toEqual({ ticketCount: 0, waitingSeconds: 0, byProduct: [] });
  });

  it('counts each origin ticket once and the time with at least one open dependency, clipped to the period', () => {
    const view = compute([
      fact(1, TI, [opened(-2), resolved(3, 2)]), // 3 h inside the period
      fact(1, TI, [opened(2), resolved(6, 2)]), // overlaps the first one: the ticket waited from 0 h to 6 h
      fact(2, TI, [opened(20)]), // still open: until the end of the period
    ]);
    expect(view).toEqual({ ticketCount: 2, waitingSeconds: 10 * HOUR, byProduct: [{ productId: TI, ticketCount: 2, waitingSeconds: 10 * HOUR }] });
  });

  it('counts an overlap in every destination, so the sum by product may exceed the total', () => {
    const view = compute([fact(1, TI, [opened(1), resolved(5, 2)]), fact(1, BILLING, [opened(3), resolved(7, 2)])]);
    expect(view.ticketCount).toBe(1);
    expect(view.waitingSeconds).toBe(6 * HOUR);
    // A tie keeps a stable order, by product id.
    expect(view.byProduct).toEqual([
      { productId: TI, ticketCount: 1, waitingSeconds: 4 * HOUR },
      { productId: BILLING, ticketCount: 1, waitingSeconds: 4 * HOUR },
    ]);
  });

  it('adds the time of every open interval of a reopened dependency, never the time it was resolved', () => {
    expect(compute([fact(1, TI, [opened(1), resolved(2, 2), reopened(4, 3), resolved(5, 4)])]).waitingSeconds).toBe(2 * HOUR);
  });

  it('measures an open dependency until now when the period has not ended yet', () => {
    expect(compute([fact(1, TI, [opened(10)])], at(12)).waitingSeconds).toBe(2 * HOUR);
  });

  it('leaves out a dependency that was open only outside the period, another product and an origin ticket without an opening', () => {
    const view = compute([
      fact(1, TI, [opened(-5), resolved(-1, 2)]),
      fact(2, TI, [opened(30)]),
      { ...fact(3, TI, [opened(1)]), originProductId: BILLING },
      fact(4, TI, [resolved(3, 2)]),
    ]);
    expect(view).toEqual({ ticketCount: 0, waitingSeconds: 0, byProduct: [] });
  });

  it('counts a ticket whose dependency opened and resolved at the same instant inside the period, with no waiting time', () => {
    expect(compute([fact(1, TI, [opened(4), resolved(4, 2)])])).toEqual({ ticketCount: 1, waitingSeconds: 0, byProduct: [{ productId: TI, ticketCount: 1, waitingSeconds: 0 }] });
  });

  it('orders the destinations by waiting time, then by tickets', () => {
    const view = compute([fact(1, TI, [opened(1), resolved(2, 2)]), fact(2, BILLING, [opened(1), resolved(4, 2)]), fact(3, TI, [opened(1), resolved(2, 2)])]);
    expect(view.byProduct.map((row) => row.productId)).toEqual([BILLING, TI]);
  });
});
