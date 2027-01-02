import { describe, expect, it } from 'vitest';
import { asksDependencyConfirmation, canOpenInternalRequest, dependencyStateKey, isOpenDependency, openDependencyLines, targetTopicChoices } from '../internal-requests';

const open = { resolvedAt: null, discarded: false, statusCategory: 'OPEN' as const };

describe('who may open a request to another product (ADR-0110 §2)', () => {
  it.each([
    ['an open ticket', { statusCategory: 'OPEN' as const, discard: null }, true],
    ['a solved ticket', { statusCategory: 'SOLVED' as const, discard: null }, true],
    ['a closed ticket', { statusCategory: 'CLOSED' as const, discard: null }, false],
    ['a discarded ticket', { statusCategory: 'NEW' as const, discard: { reason: 'SPAM' as const, discardedAt: '2026-11-12T10:00:00.000Z' } }, false],
    // ADR-0121 §3: a viewer opens no request, whatever the state of the ticket.
    ['an open ticket read by a viewer', { statusCategory: 'OPEN' as const, discard: null, readOnlyAccess: true as const }, false],
    ['a ticket whose personal data was erased (ADR-0191 §4)', { statusCategory: 'SOLVED' as const, discard: null, erasedAt: '2026-10-08T08:00:00.000Z' }, false],
    ['a ticket whose data are frozen (ADR-0191 §5)', { statusCategory: 'OPEN' as const, discard: null, frozenAt: '2026-10-08T08:00:00.000Z' }, false],
  ])('%s → %s', (_, ticket, expected) => {
    expect(canOpenInternalRequest(ticket)).toBe(expected);
  });
});

describe('an open dependency (ADR-0110 §3)', () => {
  it('is one whose ticket is not resolved yet, even when the agent cannot read its state', () => {
    expect(isOpenDependency(open)).toBe(true);
    expect(isOpenDependency({ ...open, statusCategory: null })).toBe(true);
  });

  it('is not one that was resolved, solved, closed or discarded', () => {
    expect(isOpenDependency({ ...open, resolvedAt: '2026-11-12T10:00:00.000Z', statusCategory: 'SOLVED' })).toBe(false);
    expect(isOpenDependency({ ...open, statusCategory: 'CLOSED' })).toBe(false);
    expect(isOpenDependency({ ...open, discarded: true })).toBe(false);
  });
});

describe('the words of a dependency state (ADR-0110 §5)', () => {
  it.each([
    ['waits on the requester', { discarded: false, statusCategory: 'WAITING_CUSTOMER' as const }, 'internalRequests.state.WAITING_REQUESTER'],
    ['is open', { discarded: false, statusCategory: 'OPEN' as const }, 'tickets.category.OPEN'],
    ['is solved', { discarded: false, statusCategory: 'SOLVED' as const }, 'tickets.category.SOLVED'],
    ['was discarded', { discarded: true, statusCategory: 'NEW' as const }, 'internalRequests.state.DISCARDED'],
    ['cannot be read', { discarded: false, statusCategory: null }, undefined],
  ])('a dependency that %s', (_, dependency, key) => {
    expect(dependencyStateKey(dependency)).toBe(key);
  });
});

describe('the topics a request may take', () => {
  it('lists the active topics of the target in the order of their tree, by their path', () => {
    const target = {
      id: 'ti',
      name: 'TI',
      topics: [
        { id: 'vpn', name: 'VPN', parentTopicId: 'net', depth: 2 },
        { id: 'net', name: 'Redes', parentTopicId: null, depth: 1 },
        { id: 'acc', name: 'Accesos', parentTopicId: null, depth: 1 },
      ],
    };
    expect(targetTopicChoices(target, ' › ')).toEqual([
      { value: 'acc', label: 'Accesos' },
      { value: 'net', label: 'Redes' },
      { value: 'vpn', label: 'Redes › VPN' },
    ]);
  });
});

// ADR-0110 §3: the confirmation is asked on entering SOLVED, or CLOSED from an open category; what is solved closes without it.
describe('a change of status that asks to confirm the open dependencies', () => {
  it.each([
    ['OPEN', 'SOLVED', true],
    ['WAITING_CUSTOMER', 'CLOSED', true],
    ['NEW', 'CLOSED', true],
    ['SOLVED', 'CLOSED', false],
    ['SOLVED', 'SOLVED', false],
    ['OPEN', 'ON_HOLD', false],
    ['SOLVED', 'OPEN', false],
  ] as const)('from %s to %s → %s', (from, to, expected) => {
    expect(asksDependencyConfirmation(from, to)).toBe(expected);
  });
});

describe('the lines of the warning', () => {
  it('names each open dependency the API listed, with its product when the panel knows it', () => {
    const known = [{ ticketId: 'd1', number: 'TI-4', productName: 'TI' }];
    expect(openDependencyLines([{ ticketId: 'd1', number: 'TI-4', productId: 'ti' }, { ticketId: 'd2', number: 'FAC-2', productId: 'fac' }], known)).toEqual([
      { ticketId: 'd1', number: 'TI-4', productName: 'TI' },
      { ticketId: 'd2', number: 'FAC-2' },
    ]);
  });
});
