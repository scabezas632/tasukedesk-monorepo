// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CannedResponse } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { QuickReplyActions } from '../../../composables/useQuickReplies';
import { contentOfPlainText } from '../../../utils/rich-text';
import RichTextEditor from '../../editor/RichTextEditor.vue';
import QuickReplies from '../QuickReplies.vue';

const copy = es.config.quickReplies;
const fill = (template: string, values: Record<string, string | number>): string => template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));
const reply = (overrides: Partial<CannedResponse>): CannedResponse => ({
  id: 'r1',
  productId: 'p1',
  scope: 'PRODUCT',
  teamId: null,
  usage: 'ANY',
  effectiveUsage: 'ANY',
  title: 'Reembolso',
  shortcut: 'reembolso',
  topicIds: [],
  text: 'Hola',
  status: 'ACTIVE',
  attachmentCount: 0,
  attachments: [],
  createdAt: '2026-10-22T12:00:00.000Z',
  updatedAt: '2026-10-22T12:00:00.000Z',
  ...overrides,
});
const ACTIVE = reply({ id: 'r1', title: 'Reembolso', attachmentCount: 2, effectiveUsage: 'INTERNAL_ONLY' });
const ARCHIVED = reply({ id: 'r2', title: 'Antiguo', shortcut: null, status: 'ARCHIVED' });

function actions(outcome: { ok: true } | { ok: false; code: string } = { ok: true }): QuickReplyActions {
  return {
    save: vi.fn(() => Promise.resolve({ ok: true as const })),
    archive: vi.fn(() => Promise.resolve(outcome)),
    restore: vi.fn(() => Promise.resolve(outcome)),
    remove: vi.fn(() => Promise.resolve(outcome)),
    upload: vi.fn(),
    removeFile: vi.fn(),
    history: vi.fn(() => Promise.resolve({ items: [] })),
  };
}
function make(options: { replies?: CannedResponse[]; scope?: 'PRODUCT' | 'TEAM' | 'PERSONAL'; outcome?: { ok: true } | { ok: false; code: string } } = {}) {
  const calls = actions(options.outcome);
  const wrapper = mount(QuickReplies, {
    props: { replies: options.replies ?? [ACTIVE, ARCHIVED], scope: options.scope ?? 'PRODUCT', forcedInternal: false, topics: [], productName: 'Acme', agentName: 'Ada', history: false, agents: [], actions: calls },
    attachTo: document.body,
  });
  return { wrapper, calls };
}
type W = ReturnType<typeof make>['wrapper'];
const rows = (wrapper: W) => wrapper.findAll('[data-part="quick-reply"]');
const row = (wrapper: W, id: string) => wrapper.get(`[data-part="quick-reply"][data-reply-id="${id}"]`);
const button = (wrapper: W, label: string) => wrapper.get(`button[aria-label="${label}"]`);
const showArchived = async (wrapper: W): Promise<void> => {
  await wrapper.get('[data-part="quick-replies-archived"] input').setValue(true);
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the quick replies of one owner (ADR-0080 §6, §8, §9)', () => {
  it('lists the active replies with their shortcut, usage and files, and counts them against the limit', () => {
    const { wrapper } = make();
    expect(rows(wrapper).map((element) => element.attributes('data-reply-id'))).toEqual(['r1']);
    expect(row(wrapper, 'r1').text()).toContain('/reembolso');
    expect(row(wrapper, 'r1').text()).toContain(copy.internalOnly);
    expect(row(wrapper, 'r1').text()).toContain(fill(copy.fileCount.split(' | ')[1] ?? '', { n: 2 }));
    expect(wrapper.get('[data-part="quick-replies-count"]').text()).toBe(fill(copy.count, { count: 2, max: 500 }));
  });

  it('shows the archived ones on request, said in words, with restore and delete', async () => {
    const { wrapper, calls } = make();
    await showArchived(wrapper);
    expect(rows(wrapper).map((element) => element.attributes('data-reply-id'))).toEqual(['r1', 'r2']);
    expect(row(wrapper, 'r2').text()).toContain(copy.archivedTag);
    await button(wrapper, fill(copy.restoreOf, { title: 'Antiguo' })).trigger('click');
    await flushPromises();
    expect(calls.restore).toHaveBeenCalledWith('r2');
  });

  it('finds a reply by its title, shortcut or text', async () => {
    const { wrapper } = make({ replies: [ACTIVE, reply({ id: 'r3', title: 'Saludo', shortcut: 'hola', text: 'Buenos días' })] });
    await wrapper.get('[data-part="quick-replies-search"] input').setValue('DIAS');
    expect(rows(wrapper).map((element) => element.attributes('data-reply-id'))).toEqual(['r3']);
    await wrapper.get('[data-part="quick-replies-search"] input').setValue('nada');
    expect(wrapper.text()).toContain(copy.noMatch);
  });

  // ADR-0087 §6: the text is markdown of the subset; the list reads it as its words, never its marks.
  it('shows the text of each reply as its words, without the marks of its formatting', () => {
    const { wrapper } = make({ replies: [{ ...ACTIVE, text: '**Hola** {{contact.firstName}}, [aquí](https://e.com)' }] });
    expect(wrapper.get('.qr__text').text()).toBe('Hola {{contact.firstName}}, aquí');
  });

  it('says the owner has none yet', () => {
    const { wrapper } = make({ replies: [] });
    expect(wrapper.text()).toContain(copy.empty.title);
  });

  it('archives an active product reply, and deletes it only once archived, after asking', async () => {
    const { wrapper, calls } = make();
    expect(wrapper.find(`button[aria-label="${fill(copy.removeOf, { title: 'Reembolso' })}"]`).exists()).toBe(false);
    await button(wrapper, fill(copy.archiveOf, { title: 'Reembolso' })).trigger('click');
    await flushPromises();
    expect(calls.archive).toHaveBeenCalledWith('r1');
    await showArchived(wrapper);
    await button(wrapper, fill(copy.removeOf, { title: 'Antiguo' })).trigger('click');
    expect(document.body.textContent).toContain(copy.delete.text);
    document.querySelector<HTMLFormElement>('[data-part="quick-reply-delete-dialog"]')?.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(calls.remove).toHaveBeenCalledWith('r2');
  });

  it('deletes a personal reply directly, after asking', async () => {
    const { wrapper, calls } = make({ scope: 'PERSONAL', replies: [reply({ id: 'r5', scope: 'PERSONAL', title: 'Mía' })] });
    await button(wrapper, fill(copy.removeOf, { title: 'Mía' })).trigger('click');
    expect(document.body.textContent).toContain(copy.delete.textPersonal);
    document.querySelector<HTMLFormElement>('[data-part="quick-reply-delete-dialog"]')?.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(calls.remove).toHaveBeenCalledWith('r5');
  });

  it('says a refusal of an action taken from the list next to it', async () => {
    const { wrapper } = make({ outcome: { ok: false, code: 'CANNED_RESPONSE_NAME_TAKEN' } });
    await showArchived(wrapper);
    await button(wrapper, fill(copy.restoreOf, { title: 'Antiguo' })).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="quick-replies-error"]').text()).toBe(es.errors.CANNED_RESPONSE_NAME_TAKEN);
  });

  it('opens the form for a new reply and for an active one, in place of the list', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="quick-reply-add"]').trigger('click');
    expect(wrapper.find('[data-part="quick-reply-form"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="quick-reply-list"]').exists()).toBe(false);
    await wrapper.get('[data-part="quick-reply-cancel"]').trigger('click');
    await button(wrapper, fill(copy.editOf, { title: 'Reembolso' })).trigger('click');
    expect((wrapper.get('[data-part="quick-reply-title"] input').element as HTMLInputElement).value).toBe('Reembolso');
  });

  it('keeps the form open on the reply just created, so its files can be added', async () => {
    const { wrapper, calls } = make();
    (calls.save as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, id: 'r1' });
    await wrapper.get('[data-part="quick-reply-add"]').trigger('click');
    await wrapper.get('[data-part="quick-reply-title"] input').setValue('Nueva');
    // The text is written in the visual editor (ADR-0087 §4).
    (wrapper.findComponent(RichTextEditor).vm as unknown as { editor: Editor }).editor.commands.setContent(contentOfPlainText('Hola'), { emitUpdate: true });
    await wrapper.get('form[data-part="quick-reply-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.find('[data-part="quick-reply-files"]').exists()).toBe(true);
  });

  it('blocks a new reply once the owner keeps the most of its scope', () => {
    const { wrapper } = make({ scope: 'PERSONAL', replies: Array.from({ length: 100 }, (_, index) => reply({ id: `r${index}`, scope: 'PERSONAL', title: `R${index}` })) });
    expect(wrapper.get('[data-part="quick-reply-add"]').attributes('aria-disabled')).toBe('true');
  });
});
