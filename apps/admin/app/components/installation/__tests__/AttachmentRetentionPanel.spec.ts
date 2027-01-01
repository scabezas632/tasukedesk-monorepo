// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { AttachmentRetention, AttachmentRetentionPreview } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AttachmentRetentionPanel from '../AttachmentRetentionPanel.vue';

const DEFAULTS: AttachmentRetention = { days: 90, startsFrom: 'TICKET_RESOLVED', configured: false, configuredAt: null };
const SAVED: AttachmentRetention = { days: 180, startsFrom: 'UPLOADED', configured: true, configuredAt: '2026-10-20T12:00:00.000Z' };
const MB = 1024 * 1024;

const make = (props: { retention: AttachmentRetention; currentPreview?: AttachmentRetentionPreview | null; editable?: boolean; previewOf?: (terms: { days: number; startsFrom: string }) => Promise<AttachmentRetentionPreview> }) =>
  mount(AttachmentRetentionPanel, {
    props: { currentPreview: null, editable: true, previewOf: vi.fn(() => Promise.resolve({ count: 0, bytes: 0 })), ...props },
    attachTo: document.body,
  });
afterEach(() => {
  document.body.innerHTML = '';
});

const dialog = (): HTMLElement | null => document.body.querySelector('[data-part="retention-confirm"]');
const press = async (part: string): Promise<void> => {
  (document.body.querySelector(`[data-part="${part}"]`) as HTMLButtonElement).click();
  await flushPromises();
};

/** ADR-0072 §5, §6, §10: «Conservar los adjuntos» on the organization's «Retención de datos» page (presentational: the page reads, previews and saves). */
describe('the attachment retention', () => {
  it('says, while it was never saved, that nothing is deleted yet and what would expire with the defaults', () => {
    const wrapper = make({ retention: DEFAULTS, currentPreview: { count: 12, bytes: 3 * MB } });

    expect(wrapper.get('[data-part="state-tag"]').attributes('data-state')).toBe('off');
    expect(wrapper.text()).toContain('Conservar los adjuntos 90 días desde el ticket resuelto, cerrado o descartado');
    expect(wrapper.get('[data-part="retention-not-configured"]').text()).toContain('Todavía no se borra ningún adjunto');
    expect(wrapper.get('[data-part="retention-default-preview"]').text()).toBe('Con los valores por defecto expirarían 12 adjuntos (3 MB).');
    expect(wrapper.text()).toContain('hasta 35 días más');
    expect(wrapper.text()).toContain('Alargar el plazo no recupera lo ya borrado');
    wrapper.unmount();
  });

  it('shows the saved policy as configured, counting from the upload, in a card that is its part of the page', () => {
    const wrapper = make({ retention: SAVED });

    expect(wrapper.get('.config-card').attributes('data-part')).toBe('attachment-retention');
    expect(wrapper.get('[data-part="attachment-retention"] [data-part="state-tag"]').attributes('data-state')).toBe('configured');
    expect(wrapper.text()).toContain('Conservar los adjuntos 180 días desde la subida del adjunto');
    expect(wrapper.find('[data-part="retention-not-configured"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens the form on the defaults, explains each start and offers no «keep forever»', async () => {
    const wrapper = make({ retention: DEFAULTS });
    expect(wrapper.find('[data-part="retention-form"]').exists()).toBe(false);

    await wrapper.get('[data-part="retention-start"]').trigger('click');

    expect((wrapper.get('[data-part="retention-days"] input').element as HTMLInputElement).value).toBe('90');
    const starts = wrapper.findAll('[data-part^="retention-from-"] input');
    expect(starts.map((input) => (input.element as HTMLInputElement).value)).toEqual(['TICKET_RESOLVED', 'UPLOADED']);
    expect((starts[0]!.element as HTMLInputElement).checked).toBe(true);
    expect(wrapper.get('[data-part="retention-from-TICKET_RESOLVED"]').text()).toContain('si el ticket se reabre, el plazo vuelve a empezar al resolverse de nuevo');
    expect(wrapper.text()).not.toMatch(/siempre/i);
    wrapper.unmount();
  });

  it('refuses days out of range before asking for anything', async () => {
    const previewOf = vi.fn();
    const wrapper = make({ retention: SAVED, previewOf });
    await wrapper.get('[data-part="retention-days"] input').setValue('3651');
    await wrapper.get('[data-part="retention-form"]').trigger('submit');

    expect(wrapper.get('[data-part="retention-days"]').text()).toContain('entre 7 y 3650');
    expect(previewOf).not.toHaveBeenCalled();
    expect(wrapper.emitted('save')).toBeUndefined();
    wrapper.unmount();
  });

  it('counts what the new values would delete, and saves with that count only once confirmed', async () => {
    const previewOf = vi.fn(() => Promise.resolve({ count: 4, bytes: 2 * MB }));
    const wrapper = make({ retention: SAVED, previewOf });
    await wrapper.get('[data-part="retention-days"] input').setValue('30');
    await wrapper.get('[data-part="retention-from-TICKET_RESOLVED"] input').setValue(true);
    await wrapper.get('[data-part="retention-form"]').trigger('submit');
    await flushPromises();

    expect(previewOf).toHaveBeenCalledWith({ days: 30, startsFrom: 'TICKET_RESOLVED' });
    expect(dialog()?.textContent).toContain('En la siguiente corrida se borrarán 4 adjuntos (2 MB). El contenido y el nombre se borran y no se pueden recuperar.');
    expect(wrapper.emitted('save')).toBeUndefined();

    await press('retention-confirm-save');

    expect(wrapper.emitted('save')).toEqual([[{ days: 30, startsFrom: 'TICKET_RESOLVED', confirmedCount: 4 }]]);
    wrapper.unmount();
  });

  it('says how many of the files to delete are images a product dropped from its signature, and confirms the total', async () => {
    const previewOf = vi.fn(() => Promise.resolve({ count: 4, bytes: 2 * MB, signatureFiles: { count: 1, bytes: MB } }));
    const wrapper = make({ retention: SAVED, previewOf });
    await wrapper.get('[data-part="retention-days"] input').setValue('30');
    await wrapper.get('[data-part="retention-form"]').trigger('submit');
    await flushPromises();

    expect(dialog()?.textContent).toContain('En la siguiente corrida se borrarán 4 adjuntos (2 MB).');
    expect(document.body.querySelector('[data-part="retention-confirm-signature-files"]')?.textContent?.trim()).toBe(
      'Incluye 1 imagen que se quitó de la firma de un producto: su plazo cuenta desde que se quitó.',
    );
    await press('retention-confirm-save');
    expect(wrapper.emitted('save')).toEqual([[{ days: 30, startsFrom: 'UPLOADED', confirmedCount: 4 }]]);
    wrapper.unmount();

    const defaults = make({ retention: DEFAULTS, currentPreview: { count: 3, bytes: MB, signatureFiles: { count: 2, bytes: 10 } } });
    expect(defaults.get('[data-part="retention-default-signature-files"]').text()).toBe('Incluye 2 imágenes que se quitaron de la firma de un producto: su plazo cuenta desde que se quitaron.');
    defaults.unmount();
  });

  it('adds no word about the signatures while none of their files would go', async () => {
    const wrapper = make({ retention: SAVED, previewOf: vi.fn(() => Promise.resolve({ count: 4, bytes: 2 * MB, signatureFiles: { count: 0, bytes: 0 } })) });
    await wrapper.get('[data-part="retention-days"] input').setValue('30');
    await wrapper.get('[data-part="retention-form"]').trigger('submit');
    await flushPromises();

    expect(dialog()).not.toBeNull();
    expect(document.body.querySelector('[data-part="retention-confirm-signature-files"]')).toBeNull();
    wrapper.unmount();
  });

  it('saves nothing when the confirmation is cancelled', async () => {
    const wrapper = make({ retention: SAVED, previewOf: vi.fn(() => Promise.resolve({ count: 1, bytes: 10 })) });
    await wrapper.get('[data-part="retention-days"] input').setValue('60');
    await wrapper.get('[data-part="retention-form"]').trigger('submit');
    await flushPromises();
    expect(dialog()?.textContent).toContain('se borrará 1 adjunto (10 B)');

    await press('retention-confirm-cancel');

    expect(wrapper.emitted('save')).toBeUndefined();
    expect(dialog()).toBeNull();
    wrapper.unmount();
  });

  it('confirms the first save even when nothing would expire yet', async () => {
    const wrapper = make({ retention: DEFAULTS, previewOf: vi.fn(() => Promise.resolve({ count: 0, bytes: 0 })) });
    await wrapper.get('[data-part="retention-start"]').trigger('click');
    await wrapper.get('[data-part="retention-form"]').trigger('submit');
    await flushPromises();

    expect(dialog()?.textContent).toContain('se borrarán 0 adjuntos');
    await press('retention-confirm-save');
    expect(wrapper.emitted('save')).toEqual([[{ days: 90, startsFrom: 'TICKET_RESOLVED', confirmedCount: 0 }]]);
    wrapper.unmount();
  });

  it('saves a change that deletes nothing without asking', async () => {
    const wrapper = make({ retention: SAVED, previewOf: vi.fn(() => Promise.resolve({ count: 0, bytes: 0 })) });
    await wrapper.get('[data-part="retention-days"] input').setValue('365');
    await wrapper.get('[data-part="retention-form"]').trigger('submit');
    await flushPromises();

    expect(dialog()).toBeNull();
    expect(wrapper.emitted('save')).toEqual([[{ days: 365, startsFrom: 'UPLOADED', confirmedCount: 0 }]]);
    wrapper.unmount();
  });

  it('says why the count could not be made, by the code of the problem', async () => {
    const failure = Object.assign(new Error('unprocessable'), { data: { data: { code: 'INVALID_ATTACHMENT_RETENTION_DATA' } } });
    const wrapper = make({ retention: SAVED, previewOf: vi.fn(() => Promise.reject(failure)) });
    await wrapper.get('[data-part="retention-form"]').trigger('submit');
    await flushPromises();

    expect(wrapper.get('[data-part="retention-error"]').text()).toContain('El plazo de retención debe ser');
    expect(wrapper.emitted('save')).toBeUndefined();
    wrapper.unmount();
  });

  it('shows a product administrator the policy without a way to change it', () => {
    const wrapper = make({ retention: DEFAULTS, currentPreview: { count: 2, bytes: 2048 }, editable: false });

    expect(wrapper.find('[data-part="retention-form"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="retention-start"]').exists()).toBe(false);
    expect(wrapper.find('button').exists()).toBe(false);
    expect(wrapper.get('[data-part="retention-read-only"]').text()).toContain('Solo el administrador de la organización');
    expect(wrapper.text()).toContain('Con los valores por defecto expirarían 2 adjuntos (2 KB).');
    wrapper.unmount();
  });
});
