// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import EscalationActionDialog from '../EscalationActionDialog.vue';

const offered = { id: 'r1', scope: 'PERSONAL', teamId: null, teamName: null, title: 'Avance', shortcut: 'avance', text: '', topicIds: [], usage: 'INTERNAL_ONLY', attachmentCount: 1, matchesTicketTopic: false };
const rendered = { cannedResponseId: 'r1', text: 'Seguimos revisando.', attachments: [], skipped: [{ fileName: 'log.txt', reason: 'COMPOSER_WITHOUT_FILES' }] };
const make = (props: { kind: 'note' | 'resolve'; escalationId?: string }) => mount(EscalationActionDialog, { props, attachTo: document.body });
const field = () => document.querySelector('textarea') as HTMLTextAreaElement;

describe('the note of an escalation, with quick replies (ADR-0078 §7, §9)', () => {
  it('inserts the text of a quick reply offered for escalation notes, and says its files were not added', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({ items: [offered] }).mockResolvedValueOnce(rendered);
    (globalThis as Record<string, unknown>).$fetch = fetchMock;
    const wrapper = make({ kind: 'note', escalationId: 'e1' });
    (document.querySelector('[data-part="open-quick-replies"]') as HTMLButtonElement).click();
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses?composer=ESCALATION_NOTE&escalationId=e1');
    (document.querySelector('[role="option"]') as HTMLElement).click();
    await flushPromises();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/canned-responses/r1/render', { method: 'POST', body: { composer: 'ESCALATION_NOTE', escalationId: 'e1' } });
    expect(field().value).toBe('Seguimos revisando.');
    expect(document.querySelector('[data-part="quick-reply-skipped"]')?.textContent).toContain('log.txt: las notas de la derivación no llevan archivos');
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    expect(wrapper.emitted('submit')).toEqual([[{ kind: 'note', text: 'Seguimos revisando.' }]]);
    wrapper.unmount();
  });

  it('opens the picker with / and a shortcut typed in the note', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ items: [offered] });
    (globalThis as Record<string, unknown>).$fetch = fetchMock;
    const wrapper = make({ kind: 'note', escalationId: 'e1' });
    field().value = '/ava';
    field().setSelectionRange(4, 4);
    field().dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses?composer=ESCALATION_NOTE&escalationId=e1&q=ava');
    expect(field().getAttribute('aria-controls')).toBe(document.querySelector('[role="listbox"]')?.id);
    wrapper.unmount();
  });

  it('offers no quick replies for the other actions, or without the escalation', () => {
    (globalThis as Record<string, unknown>).$fetch = vi.fn();
    const resolve = make({ kind: 'resolve', escalationId: 'e1' });
    expect(document.querySelector('[data-part="open-quick-replies"]')).toBeNull();
    resolve.unmount();
    const note = make({ kind: 'note' });
    expect(document.querySelector('[data-part="open-quick-replies"]')).toBeNull();
    note.unmount();
  });
});
