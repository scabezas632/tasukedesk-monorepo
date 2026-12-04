import { describe, expect, it } from 'vitest';
import { isFollowing, subscriptionPath, targetSegment } from '../subscriptions';

const ID = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';

/** ADR-0140 §1: how the panel names a followed contact or company in an address and in a list. */
describe('the subscriptions of the agent', () => {
  it('names the API segment of a target', () => {
    expect(targetSegment('COMPANY')).toBe('companies');
    expect(targetSegment('CONTACT')).toBe('contacts');
  });

  it('links a subscription to the page of its target', () => {
    expect(subscriptionPath({ target: 'COMPANY', targetId: ID })).toBe(`/companies/${ID}`);
    expect(subscriptionPath({ target: 'CONTACT', targetId: ID })).toBe(`/contacts/${ID}`);
  });

  it('tells whether a target is followed, by its kind and its id whatever the case', () => {
    const items = [{ target: 'COMPANY' as const, targetId: ID.toUpperCase() }];
    expect(isFollowing(items, 'COMPANY', ID)).toBe(true);
    expect(isFollowing(items, 'CONTACT', ID)).toBe(false);
    expect(isFollowing([], 'COMPANY', ID)).toBe(false);
  });
});
