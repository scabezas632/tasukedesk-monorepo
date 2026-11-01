import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { searchTextOf } from '../../../shared/kernel/message-body.js';
import { Message } from '../message.js';

vi.mock('../../../shared/kernel/message-body.js', async (original) => {
  const actual = await original<typeof import('../../../shared/kernel/message-body.js')>();
  return { ...actual, searchTextOf: vi.fn(actual.searchTextOf) };
});

const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const reply = () =>
  expectOk(
    Message.scheduleReply(
      {
        ticketId: '00000000-0000-7000-8000-0000000000a1',
        productId: '00000000-0000-7000-8000-0000000000aa',
        agentId: '00000000-0000-7000-8000-0000000000e1',
        body: '**Ya** salió',
        bodyFormat: 'MARKDOWN',
        signature: null,
        senderName: 'Ana',
        sendAt: new Date('2026-06-01T12:00:30.000Z'),
      },
      ctx(),
    ),
  );

/** ADR-0087 §9: a body is never edited, so its search form is derived once, whatever the transitions saved after it. */
describe('the search form of a message', () => {
  beforeEach(() => {
    vi.mocked(searchTextOf).mockClear();
  });

  it('is derived once for a message, however many transitions save it', () => {
    const message = reply();
    expect(message.searchText()).toBe('Ya salió');
    expectOk(message.startSending());
    expect(message.searchText()).toBe('Ya salió');

    expect(searchTextOf).toHaveBeenCalledTimes(1);
  });

  it('is not derived for a stored message that brings it, and reads as it was stored', () => {
    const stored = Message.fromSnapshot(reply().toSnapshot(), { searchText: 'Ya salió' });

    expect(stored.searchText()).toBe('Ya salió');
    expect(searchTextOf).not.toHaveBeenCalled();
  });

  it('is derived for a stored message that does not bring it', () => {
    expect(Message.fromSnapshot(reply().toSnapshot()).searchText()).toBe('Ya salió');
    expect(searchTextOf).toHaveBeenCalledTimes(1);
  });
});
