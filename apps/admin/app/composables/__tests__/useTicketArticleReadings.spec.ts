// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import type { TicketArticleReading, TicketArticleReadingList } from '@tasuke/sdk';
import { useTicketArticleReadings } from '../useTicketArticleReadings';

/** ADR-0170 §4: the read of what the customer read before their ticket, shared by the ticket pane and «Insertar artículo». */
const reading = (articleId: string): TicketArticleReading => ({ articleId, title: articleId, place: 'REQUEST', readAt: '2026-12-24T12:00:00.000Z', resolved: null, published: true });
const address = (ticketId: string): string => `/api/knowledge/tickets/${ticketId}/readings`;

let answers: Record<string, () => Promise<TicketArticleReadingList>>;
const api = vi.fn((url: string) => answers[url]?.() ?? Promise.reject(new Error(`unexpected ${url}`)));
beforeEach(() => {
  answers = {};
  api.mockClear();
  Object.assign(globalThis, { useApi: () => api, $fetch: api });
});

const read = (ticketId?: string) => {
  let items!: ReturnType<typeof useTicketArticleReadings>;
  const wrapper = mount(
    defineComponent({
      props: { ticketId: { type: String, default: undefined } },
      setup(props) {
        items = useTicketArticleReadings(() => props.ticketId);
        return () => h('div');
      },
    }),
    { props: { ticketId } },
  );
  return { wrapper, ids: () => items.value.map((item) => item.articleId) };
};

describe('useTicketArticleReadings', () => {
  it('reads nothing until there is a ticket, then once for it', async () => {
    answers[address('t1')] = () => Promise.resolve({ items: [reading('a1')] });
    const { wrapper, ids } = read();
    expect(api).not.toHaveBeenCalled();
    await wrapper.setProps({ ticketId: 't1' });
    await flushPromises();
    expect(api).toHaveBeenCalledExactlyOnceWith(address('t1'));
    expect(ids()).toEqual(['a1']);
  });

  it('is empty while they cannot be read', async () => {
    answers[address('t1')] = () => Promise.reject(new Error('offline'));
    const { ids } = read('t1');
    await flushPromises();
    expect(ids()).toEqual([]);
  });

  it('empties at a new ticket, and never takes the answer of the one left, even when it arrives last', async () => {
    let release: (list: TicketArticleReadingList) => void = () => undefined;
    answers[address('t1')] = () => Promise.resolve({ items: [reading('a1')] });
    answers[address('t2')] = () => new Promise((resolve) => (release = resolve));
    answers[address('t3')] = () => Promise.resolve({ items: [reading('a3')] });
    const { wrapper, ids } = read('t1');
    await flushPromises();
    await wrapper.setProps({ ticketId: 't2' });
    expect(ids()).toEqual([]);
    await wrapper.setProps({ ticketId: 't3' });
    await flushPromises();
    release({ items: [reading('a2')] });
    await flushPromises();
    expect(ids()).toEqual(['a3']);
  });
});
