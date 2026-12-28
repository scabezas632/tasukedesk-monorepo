import { describe, expect, it, vi } from 'vitest';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { ProductGroupDeletedHandler } from '../product-group-deleted.handler.js';

const GROUP = '00000000-0000-7000-8000-0000000000ba';
const envelope = (payload: object) => ({ type: 'products.product-group-deleted', payload }) as unknown as EventEnvelope;

/** ADR-0176 §1: a portal is of a product or of a group that exists. */
describe('a deleted group', () => {
  it('takes its portal with it', async () => {
    const forget = vi.fn(() => Promise.resolve());
    await new ProductGroupDeletedHandler({ forget }).handle(envelope({ groupId: GROUP }));
    expect(forget.mock.calls).toEqual([[{ groupId: GROUP }]]);
  });

  it('is a permanent failure when its event breaks its contract', async () => {
    const forget = vi.fn(() => Promise.resolve());
    await expect(new ProductGroupDeletedHandler({ forget }).handle(envelope({ groupId: 'nada' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(forget).not.toHaveBeenCalled();
  });
});
