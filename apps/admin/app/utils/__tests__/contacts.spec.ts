import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentMe } from '@tasuke/sdk';
import { CONTACT_PAGE_SIZE, cleanSearch, contactsRequest, createDebounce, historyQuery, memberProducts } from '../contacts';

describe('the text of a contact search', () => {
  it('is trimmed and in NFC, as the API compares it', () => {
    expect(cleanSearch('  José ')).toBe('José');
  });

  it('is no search at all when only spaces were typed', () => {
    expect(cleanSearch('')).toBeUndefined();
    expect(cleanSearch('   ')).toBeUndefined();
  });
});

describe('the request for a page of contacts', () => {
  it('reads the list with GET and only ids and paging in the query when there is no text', () => {
    expect(contactsRequest({ q: '' })).toEqual({ url: '/api/contacts', options: { query: { limit: CONTACT_PAGE_SIZE } } });
    expect(contactsRequest({ q: '  ', productId: 'p1', companyId: 'c1' }, 'next')).toEqual({
      url: '/api/contacts',
      options: { query: { limit: CONTACT_PAGE_SIZE, productId: 'p1', companyId: 'c1', cursor: 'next' } },
    });
  });

  // ADR-0057 and docs/04: no personal data travels in a URL, so the text goes in the body of a POST, never in a query string.
  it('sends the text in the body of a POST, never in the query', () => {
    const request = contactsRequest({ q: ' jane@acme.test ', productId: 'p1' }, 'next');
    expect(request).toEqual({
      url: '/api/contacts/search',
      options: { method: 'POST', body: { q: 'jane@acme.test', limit: CONTACT_PAGE_SIZE, productId: 'p1', cursor: 'next' } },
    });
    expect(JSON.stringify(request.url)).not.toContain('jane');
    expect('query' in request.options).toBe(false);
  });
});

describe('the history of a contact', () => {
  it('is the ticket list filtered by the contact, newest first, a page at a time, in every product of the agent', () => {
    expect(historyQuery('ct1')).toEqual({ contactId: 'ct1', sort: 'newest', limit: 30 });
    expect(historyQuery('ct1', 'c2')).toEqual({ contactId: 'ct1', sort: 'newest', limit: 30, cursor: 'c2' });
  });
});

describe('the products a contact filter offers', () => {
  const me = (memberships: AgentMe['memberships']): Pick<AgentMe, 'memberships'> => ({ memberships });
  const products = [
    { id: 'p1', name: 'Uno' },
    { id: 'p2', name: 'Dos' },
    { id: 'p3', name: 'Tres' },
  ];

  it('are the ones the agent has a role in, in the order given: the platform mark alone shows no contact (ADR-0057 §2)', () => {
    expect(memberProducts(me([{ productId: 'p3', role: 'AGENT' }, { productId: 'p1', role: 'SUPERVISOR' }]), products).map((product) => product.id)).toEqual(['p1', 'p3']);
    expect(memberProducts(me([]), products)).toEqual([]);
  });
});

describe('a debounced call', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs once, with the last value, after the wait has passed without a new one', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const debounced = createDebounce(run, 300);
    debounced.call('j');
    vi.advanceTimersByTime(200);
    debounced.call('ja');
    vi.advanceTimersByTime(299);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith('ja');
  });

  it('runs nothing once cancelled', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const debounced = createDebounce(run, 300);
    debounced.call('j');
    debounced.cancel();
    vi.advanceTimersByTime(1000);
    expect(run).not.toHaveBeenCalled();
  });
});
