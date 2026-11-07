import { accountNoticeListSchema, unreadNotificationCountSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { MAX_UNREAD_ACCOUNT_NOTICES } from '../../../application/my-account-notices.js';
import { MAX_UNREAD_COUNTED } from '../../../application/my-notifications.js';

const descriptionOf = (schema: { meta(): { description?: string | undefined } | undefined }): string => schema.meta()?.description ?? '';

/** The OpenAPI document tells clients where the count stops: the wording comes from the contracts, the cap from the use cases, and both must say the same. */
describe('the cap of the unread counts, as the API documents it', () => {
  it('documents the cap the account notices are counted up to', () => {
    expect(descriptionOf(accountNoticeListSchema.shape.unreadCount)).toContain(`capped at ${MAX_UNREAD_ACCOUNT_NOTICES}:`);
  });

  it('documents the cap the ticket notices are counted up to, the same one', () => {
    expect(descriptionOf(unreadNotificationCountSchema.shape.unreadCount)).toContain(`capped at ${MAX_UNREAD_COUNTED}:`);
    expect(MAX_UNREAD_COUNTED).toBe(MAX_UNREAD_ACCOUNT_NOTICES);
  });
});
