import { describe, expect, it } from 'vitest';
import { isSubscriptionTarget, MAX_SUBSCRIPTIONS_PER_AGENT, SUBSCRIPTION_TARGETS } from '../customer-subscription.js';

describe('CustomerSubscription (ADR-0140 §1)', () => {
  it('follows a contact or a company, nothing else', () => {
    expect([...SUBSCRIPTION_TARGETS]).toEqual(['CONTACT', 'COMPANY']);
    expect(isSubscriptionTarget('COMPANY')).toBe(true);
    expect(isSubscriptionTarget('TICKET')).toBe(false);
  });

  it('holds up to 200 per agent', () => {
    expect(MAX_SUBSCRIPTIONS_PER_AGENT).toBe(200);
  });
});
