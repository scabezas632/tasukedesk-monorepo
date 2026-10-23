// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CannedResponse, CannedResponseHistory } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import QuickReplies from '../QuickReplies.vue';
import QuickReplyHistory from '../QuickReplyHistory.vue';

const copy = es.config.quickReplies;
const fill = (template: string, values: Record<string, string | number>): string => template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));
const HISTORY: CannedResponseHistory = {
  items: [
    { change: 'UPDATED', actor: { type: 'AGENT', id: 'a1' }, occurredAt: '2026-10-22T13:00:00.000Z' },
    { change: 'CREATED', actor: { type: 'AGENT', id: 'gone' }, occurredAt: '2026-10-22T12:00:00.000Z' },
  ],
};
const AGENTS = [{ id: 'a1', displayName: 'Ada Lovelace', active: true }];
const reply = (overrides: Partial<CannedResponse> = {}): CannedResponse => ({
  id: 'r1', productId: 'p1', scope: 'TEAM', teamId: 't1', usage: 'ANY', effectiveUsage: 'ANY', title: 'Reembolso', shortcut: null, topicIds: [], text: 'Hola', status: 'ACTIVE',
  attachmentCount: 0, attachments: [], createdAt: '2026-10-22T12:00:00.000Z', updatedAt: '2026-10-22T12:00:00.000Z', ...overrides,
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the history of a product or team quick reply (ADR-0078 §10)', () => {
  it('says each change, newest first, with who made it and never the text', async () => {
    const load = vi.fn(() => Promise.resolve(HISTORY));
    const wrapper = mount(QuickReplyHistory, { props: { replyId: 'r1', agents: AGENTS, load } });
    await flushPromises();
    expect(load).toHaveBeenCalledWith('r1');
    const rows = wrapper.findAll('[data-part="quick-reply-history-entry"]');
    expect(rows.map((row) => row.attributes('data-change'))).toEqual(['UPDATED', 'CREATED']);
    expect(rows[0]?.text()).toContain(copy.history.change.UPDATED);
    expect(rows[0]?.text()).toContain('Ada Lovelace');
    expect(rows[1]?.text()).toContain(copy.history.unknownActor);
  });

  it('says there is nothing yet, and a reading that failed with a way to try again', async () => {
    const load = vi.fn().mockRejectedValueOnce(Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } })).mockResolvedValueOnce({ items: [] });
    const wrapper = mount(QuickReplyHistory, { props: { replyId: 'r1', agents: AGENTS, load } });
    await flushPromises();
    expect(wrapper.find('[data-part="quick-reply-history-error"]').exists()).toBe(true);
    await wrapper.get('[data-part="quick-reply-history-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain(copy.history.none);
  });

  it('is offered from the list for product and team replies only, when the page has it', async () => {
    const actions = { save: vi.fn(), archive: vi.fn(), restore: vi.fn(), remove: vi.fn(), upload: vi.fn(), removeFile: vi.fn(), history: vi.fn(() => Promise.resolve(HISTORY)) };
    const props = { replies: [reply()], scope: 'TEAM' as const, forcedInternal: false, topics: [], productName: 'Acme', agentName: 'Ada', history: true, agents: AGENTS, actions };
    const wrapper = mount(QuickReplies, { props, attachTo: document.body });
    await wrapper.get(`button[aria-label="${fill(copy.historyOf, { title: 'Reembolso' })}"]`).trigger('click');
    await flushPromises();
    expect(actions.history).toHaveBeenCalledWith('r1');
    expect(document.body.querySelectorAll('[data-part="quick-reply-history-entry"]')).toHaveLength(2);
    const personal = mount(QuickReplies, { props: { ...props, scope: 'PERSONAL', history: false, replies: [reply({ scope: 'PERSONAL', teamId: null })] } });
    expect(personal.find(`button[aria-label="${fill(copy.historyOf, { title: 'Reembolso' })}"]`).exists()).toBe(false);
  });
});
