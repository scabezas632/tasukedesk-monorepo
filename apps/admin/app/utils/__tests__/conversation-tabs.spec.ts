import { describe, expect, it } from 'vitest';
import { dependency } from '../../components/internal-requests/__tests__/fixtures';
import { CUSTOMER_TAB, hashOfTab, noticeRequest, requestHash, tabOfHash, waitsOnThisSide } from '../conversation-tabs';

const waiting = dependency({ ticketId: 'dep1' });
const open = dependency({ ticketId: 'dep2', number: 'TI-5', statusCategory: 'OPEN', messages: [] });
const answered = dependency({
  ticketId: 'dep3',
  number: 'FAC-31',
  statusCategory: 'OPEN',
  messages: [{ id: 'm9', author: { kind: 'PRODUCT', agentId: null, displayName: 'FAC' }, body: 'Listo', bodyFormat: 'PLAIN', createdAt: '2026-10-09T09:00:00.000Z', attachments: [] }],
});

describe('a request that waits on this side (ADR-0110 §5)', () => {
  it('is one whose ticket waits on the requester and was not discarded', () => {
    expect(waitsOnThisSide(waiting)).toBe(true);
    expect(waitsOnThisSide({ ...waiting, discarded: true })).toBe(false);
    expect(waitsOnThisSide(open)).toBe(false);
    expect(waitsOnThisSide({ ...waiting, statusCategory: null })).toBe(false);
  });
});

describe('the conversation tab an address selects', () => {
  it('is the customer by default, and on any other hash', () => {
    expect(tabOfHash('', [waiting])).toBe(CUSTOMER_TAB);
    expect(tabOfHash('#escalations', [waiting])).toBe(CUSTOMER_TAB);
  });

  it('is the request its hash names, while the ticket still has it', () => {
    expect(tabOfHash(requestHash('dep2'), [waiting, open])).toBe('dep2');
    expect(tabOfHash(requestHash('gone'), [waiting, open])).toBe(CUSTOMER_TAB);
    expect(tabOfHash('#internal-request-%E0%A4%A', [waiting])).toBe(CUSTOMER_TAB);
  });

  it('keeps the old hash of a notice working: the request that waits on this side, else the latest to move', () => {
    expect(tabOfHash('#internal-requests', [open, waiting])).toBe('dep1');
    expect(tabOfHash('#internal-requests', [open, answered])).toBe('dep3');
    expect(tabOfHash('#internal-requests', [])).toBe(CUSTOMER_TAB);
  });

  it('counts a resolution as a move', () => {
    const resolved = dependency({ ticketId: 'dep4', statusCategory: 'SOLVED', resolvedAt: '2026-10-10T00:00:00.000Z' });
    expect(noticeRequest([answered, resolved])).toBe('dep4');
  });
});

describe('the hash a selected tab writes', () => {
  it('names the request, and the customer tab clears only a conversation hash', () => {
    expect(hashOfTab('dep1', '')).toBe('#internal-request-dep1');
    expect(hashOfTab(CUSTOMER_TAB, '#internal-request-dep1')).toBe('');
    expect(hashOfTab(CUSTOMER_TAB, '#internal-requests')).toBe('');
    expect(hashOfTab(CUSTOMER_TAB, '#escalations')).toBe('#escalations');
  });
});
