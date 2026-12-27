import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import { useTicketBulletin } from '../useTicketBulletin';

/** ADR-0173 §5: the bulletin of the open ticket, for its tag and for the common reply to the ones linked to it. */
let answers: Record<string, Promise<unknown>>;
const api = vi.fn((url: string) => answers[url] ?? Promise.reject(new Error(`unexpected ${url}`)));
const settle = async (): Promise<void> => {
  await nextTick();
  await new Promise((done) => setTimeout(done));
};

beforeEach(() => {
  answers = { '/api/bulletins/b1': Promise.resolve({ id: 'b1' }), '/api/bulletins/b2': Promise.resolve({ id: 'b2' }) };
  api.mockClear();
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => vi.unstubAllGlobals());

describe('the bulletin of a ticket', () => {
  const open = (id?: string, bulletinId: string | null = null) => {
    const ticket = ref(id === undefined ? undefined : { id, bulletinId });
    return { ticket, bulletin: effectScope().run(() => useTicketBulletin(() => ticket.value))! };
  };

  it('is read by its id, and nothing is asked for a ticket with none', async () => {
    const { ticket, bulletin } = open();
    ticket.value = { id: 't1', bulletinId: null };
    await settle();
    expect(api).not.toHaveBeenCalled();
    ticket.value = { id: 't1', bulletinId: 'b1' };
    await settle();
    expect(bulletin.value).toEqual({ id: 'b1' });
    ticket.value = { id: 't1', bulletinId: null };
    await nextTick();
    expect(bulletin.value).toBeUndefined();
  });

  it('is read again with each ticket of the same one, since more are linked meanwhile, and not each time the ticket is', async () => {
    const { ticket, bulletin } = open('t1', 'b1');
    await settle();
    ticket.value = { id: 't1', bulletinId: 'b1' };
    await settle();
    expect(api).toHaveBeenCalledTimes(1);
    answers['/api/bulletins/b1'] = Promise.resolve({ id: 'b1', linkedTicketCount: 2 });
    ticket.value = { id: 't2', bulletinId: 'b1' };
    await settle();
    expect(bulletin.value).toEqual({ id: 'b1', linkedTicketCount: 2 });
  });

  it('is never the one before, whatever answers last', async () => {
    let answer: (read: unknown) => void = () => undefined;
    answers['/api/bulletins/b1'] = new Promise((resolve) => (answer = resolve));
    const { ticket, bulletin } = open('t1', 'b1');
    ticket.value = { id: 't2', bulletinId: 'b2' };
    await settle();
    answer({ id: 'b1' });
    await settle();
    expect(bulletin.value).toEqual({ id: 'b2' });
  });

  it('is unknown when it cannot be read', async () => {
    const { bulletin } = open('t1', 'b9');
    await settle();
    expect(bulletin.value).toBeUndefined();
  });
});
