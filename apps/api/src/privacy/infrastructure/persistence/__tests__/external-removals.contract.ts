import { expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ExternalRemovals } from '../../../application/ports/external-removals.js';
import type { ExternalRemoval } from '../../../domain/external-removal.js';

const id = (n: number): string => `019a0000-0000-7000-8000-0000000003${String(n).padStart(2, '0')}`;
const [REQUEST, OTHER_REQUEST, TICKET, OTHER_TICKET] = [1, 2, 3, 4].map((n) => `019a0000-0000-7000-8000-0000000000a${n}`) as [string, string, string, string];
const removal = (n: number, over: Partial<ExternalRemoval> = {}): ExternalRemoval => ({
  id: id(n),
  requestId: REQUEST,
  destination: 'SLACK',
  ticketId: TICKET,
  ticketNumber: 'IBU-1',
  place: '#support',
  url: 'https://example.test/C1',
  trace: { channel: 'C1', dms: ['D1:1.1', 'D2:2.2'] },
  deleteIssue: false,
  state: 'PENDING',
  reason: null,
  round: 1,
  createdAt: new Date('2027-03-10T15:00:00.000Z'),
  ...over,
});
const stopped = (reason: NonNullable<ExternalRemoval['reason']>) => ({ state: 'STOPPED', reason }) as const;

export function externalRemovalsContract(make: () => Promise<ExternalRemovals>): void {
  it('keeps each one whole, and reads the ones of a request or of an expired ticket in order', async () => {
    const store = await make();
    const all = [removal(1), removal(2, { place: null, url: null, trace: {}, deleteIssue: true }), removal(3, { requestId: OTHER_REQUEST }), removal(4, { requestId: null }), removal(5, { requestId: null, ticketId: OTHER_TICKET })];
    await store.add(all);
    await store.add([]);
    expect((await store.findById(id(2))).unwrap()).toEqual(all[1]);
    expect((await store.findById(id(9))).isNone()).toBe(true);
    expect(await store.ofRequests([REQUEST])).toEqual([all[0], all[1]]);
    expect(await store.ofRequests([OTHER_REQUEST, REQUEST])).toHaveLength(3);
    expect(await store.ofRequests([])).toEqual([]);
    expect(await store.ofExpired(TICKET)).toEqual([all[3]]);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await store.findById(id(1))).isNone()).toBe(true);
      expect(await store.ofRequests([REQUEST])).toEqual([]);
      await store.forget([id(1)]);
    });
    await store.forget([id(1), id(9)]);
    await store.forget([]);
    expect((await store.ofRequests([REQUEST])).map((one) => one.id)).toEqual([id(2)]);
  });

  it('writes how one ended only while its round is under way', async () => {
    const store = await make();
    await store.add([removal(1), removal(2)]);
    await store.settle({ id: id(1), round: 2 }, { state: 'REMOVED' });
    expect((await store.findById(id(1))).unwrap().state).toBe('PENDING');
    await store.settle({ id: id(1), round: 1 }, stopped('FAILED'));
    await store.settle({ id: id(1), round: 1 }, { state: 'REMOVED' });
    await store.settle({ id: id(2), round: 1 }, { state: 'REMOVED' });
    expect((await store.ofRequests([REQUEST])).map(({ state, reason }) => [state, reason])).toEqual([['STOPPED', 'FAILED'], ['REMOVED', null]]);
  });

  it('starts a new round of what stopped in one place, a few at a time, except what nobody knows how to find', async () => {
    const store = await make();
    await store.add([
      removal(1, stopped('FAILED')), removal(2, stopped('DISCONNECTED')), removal(3), removal(4, { destination: 'GMAIL', ...stopped('FAILED') }), removal(5, stopped('NOT_KNOWN')), removal(6, { requestId: OTHER_REQUEST, ...stopped('FAILED') }),
      removal(7, { requestId: null, ...stopped('FAILED') }), removal(8, { requestId: null, ...stopped('NOT_KNOWN') }),
    ]);
    const first = await store.again({ requestId: REQUEST, destination: 'SLACK' }, 1);
    expect(first).toEqual([removal(1, { round: 2 })]);
    expect((await store.findById(id(1))).unwrap()).toEqual(first[0]);
    expect((await store.again({ requestId: REQUEST, destination: 'SLACK' }, 10)).map((one) => one.id)).toEqual([id(2)]);
    expect(await store.again({ requestId: REQUEST, destination: 'SLACK' }, 10)).toEqual([]);
    expect(await store.again({ requestId: null, destination: 'SLACK', reason: 'DISCONNECTED' }, 10)).toEqual([]);
    expect((await store.again({ requestId: null, destination: 'SLACK', reason: 'FAILED' }, 10)).map((one) => one.id)).toEqual([id(7)]);
    expect(await store.again({ requestId: null, destination: 'SLACK', reason: 'NOT_KNOWN' }, 10)).toEqual([]);
  });

  it('tells what stopped of expired tickets by destination and reason, and forgets a group of it', async () => {
    const store = await make();
    const expired = { requestId: null } as const;
    await store.add([
      removal(1, { ...expired, destination: 'GMAIL', ...stopped('DISCONNECTED') }), removal(2, { ...expired, ...stopped('NOT_KNOWN') }), removal(3, { ...expired, ...stopped('DISCONNECTED') }), removal(4, { ...expired, ...stopped('DISCONNECTED') }),
      removal(5, expired), removal(6, stopped('DISCONNECTED')),
    ]);
    const groups = (await store.stoppedOfExpired(1)).map(({ copies, ...group }) => [group, copies.map((one) => one.id)]);
    expect(groups).toEqual([
      [{ destination: 'SLACK', reason: 'DISCONNECTED', count: 2 }, [id(3)]],
      [{ destination: 'SLACK', reason: 'NOT_KNOWN', count: 1 }, [id(2)]],
      [{ destination: 'GMAIL', reason: 'DISCONNECTED', count: 1 }, [id(1)]],
    ]);
    const ids = [1, 2, 3, 5, 6].map(id); // only the third is of that group
    expect(await store.forgetExpired({ destination: 'SLACK', reason: 'DISCONNECTED', ids })).toBe(1);
    expect(await store.forgetExpired({ destination: 'SLACK', reason: 'DISCONNECTED', ids })).toBe(0);
    expect((await store.stoppedOfExpired(1)).map(({ count, copies }) => [count, copies.map((one) => one.id)])).toEqual([[1, [id(4)]], [1, [id(2)]], [1, [id(1)]]]);
    expect(await store.ofRequests([REQUEST])).toHaveLength(1);
  });
}
