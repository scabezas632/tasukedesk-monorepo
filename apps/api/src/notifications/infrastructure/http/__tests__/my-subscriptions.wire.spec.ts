import { mySubscriptionListSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { problemRowFor } from '../../../../shared/infrastructure/http/domain-error-problems.js';
import { SubscriptionLimitReachedError, SubscriptionNotAllowedError, SubscriptionTargetNotFoundError } from '../../../domain/notification.errors.js';
import { mySubscriptionList, subscriptionTargetOf } from '../my-subscriptions.wire.js';

const CONTACT = '00000000-0000-7000-8000-00000000c001';

describe('the wire of my subscriptions (ADR-0140 §6)', () => {
  it('shows each subscription with its target, name, company and instant as text, and nothing else', () => {
    const view = mySubscriptionList([
      { target: 'CONTACT', targetId: CONTACT, name: 'Jane Roe', companyName: 'ACME Ltda.', createdAt: new Date('2026-12-03T10:00:00.000Z') },
      { target: 'COMPANY', targetId: '00000000-0000-7000-8000-00000000c101', name: null, companyName: null, createdAt: new Date('2026-12-03T09:00:00.000Z') },
    ]);
    expect(view).toEqual({
      items: [
        { target: 'CONTACT', targetId: CONTACT, name: 'Jane Roe', companyName: 'ACME Ltda.', createdAt: '2026-12-03T10:00:00.000Z' },
        { target: 'COMPANY', targetId: '00000000-0000-7000-8000-00000000c101', name: null, companyName: null, createdAt: '2026-12-03T09:00:00.000Z' },
      ],
    });
    expect(mySubscriptionListSchema.safeParse(view).success).toBe(true);
  });

  it('reads the target of a path: `contacts` is a contact and `companies` a company', () => {
    expect(subscriptionTargetOf('contacts')).toBe('CONTACT');
    expect(subscriptionTargetOf('companies')).toBe('COMPANY');
  });

  it.each([
    ['an agent without a role in any product', 403, new SubscriptionNotAllowedError()],
    ['a contact or company the agent cannot read', 404, new SubscriptionTargetNotFoundError()],
    ['the limit of 200', 422, new SubscriptionLimitReachedError(200)],
  ])('answers %s with %i', (_label, status, error) => {
    expect(problemRowFor(error)?.status).toBe(status);
  });
});
