// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { Editor } from '@tiptap/core';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ReplySettings } from '@tasuke/sdk';
import RichTextEditor from '../../editor/RichTextEditor.vue';
import RepliesPanel from '../RepliesPanel.vue';

const settings = { undoWindowSeconds: 30, senderName: 'PRODUCT_ONLY', signature: null, customerLanguage: 'es' } as unknown as ReplySettings;

// DESIGN.md, Target layout: the reply settings are always configured, and say so with the green tag and its check.
describe('the card of the replies to the customer', () => {
  it('is a raised card with its title, purpose and the «Configurado» tag, and its save in the foot', () => {
    const wrapper = mount(RepliesPanel, { props: { productId: 'p', productName: 'Acme', settings, submit: vi.fn() } });
    const card = wrapper.get('section.cfg-card');
    expect(card.get('h2').text()).toBe(es.config.replies.card.title);
    expect(card.get('[data-part="card-purpose"]').text()).toBe(es.config.replies.card.purpose);
    expect(card.get('header [data-part="state-tag"]').attributes('data-state')).toBe('configured');
    expect(card.find('.cfg-card__foot [data-part="save"]').exists()).toBe(true);
  });
});

// ADR-0073 §3: the quote of the reply, «Sin cita» by default, saved with the rest of the settings.
describe('the quote in the reply', () => {
  const submit = () => vi.fn().mockResolvedValue({ ok: true });

  it('offers «Sin cita» and «Último mensaje del cliente, sin firma», each with what it does, and starts on what the API read', () => {
    const wrapper = mount(RepliesPanel, { props: { productId: 'p', productName: 'Acme', settings: { ...settings, quoteMode: 'LAST_CUSTOMER_MESSAGE' }, submit: submit() } });
    const group = wrapper.get('[data-part="quote-mode"]');
    expect(group.get('legend').text()).toBe(es.config.replies.quote);
    expect(wrapper.get('[data-part="quote-NONE"]').text()).toContain('Sin cita');
    expect(wrapper.get('[data-part="quote-NONE"]').text()).toContain(es.config.replies.quoteOption.NONE.explanation);
    expect(wrapper.get('[data-part="quote-LAST_CUSTOMER_MESSAGE"]').text()).toContain('Último mensaje del cliente, sin firma');
    expect((wrapper.get('[data-part="quote-LAST_CUSTOMER_MESSAGE"] input').element as HTMLInputElement).checked).toBe(true);
  });

  it('reads settings without the field as «Sin cita», and saves the choice with the rest', async () => {
    const send = submit();
    const wrapper = mount(RepliesPanel, { props: { productId: 'p', productName: 'Acme', settings, submit: send } });
    expect((wrapper.get('[data-part="quote-NONE"] input').element as HTMLInputElement).checked).toBe(true);
    await wrapper.get('[data-part="replies-form"]').trigger('submit');
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'replies.configure', settings: expect.objectContaining({ quoteMode: 'NONE' }) }));
    await wrapper.get('[data-part="quote-LAST_CUSTOMER_MESSAGE"] input').setValue(true);
    await wrapper.get('[data-part="replies-form"]').trigger('submit');
    expect(send).toHaveBeenLastCalledWith({
      kind: 'replies.configure',
      productId: 'p',
      settings: { undoWindowSeconds: 30, senderName: 'PRODUCT_ONLY', signature: null, customerLanguage: 'es', quoteMode: 'LAST_CUSTOMER_MESSAGE' },
    });
  });
});

// ADR-0087 §4-§5: the signature is written in the visual editor, in the markdown subset, with its own images and its smart fields as tokens.
describe('the signature in the visual editor', () => {
  const LOGO = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
  const logo = { id: LOGO, fileName: 'logo.png', size: 3, scanStatus: 'CLEAN' } as const;
  const actions = (overrides: Record<string, unknown> = {}) => ({ upload: vi.fn().mockResolvedValue({ ok: true, file: logo }), remove: vi.fn().mockResolvedValue({ ok: true }), ...overrides });
  const panel = (props: Record<string, unknown> = {}) =>
    mount(RepliesPanel, {
      props: { productId: 'p', productName: 'Acme', settings: { ...settings, signature: '**Soporte** {{product.name}}' }, submit: vi.fn().mockResolvedValue({ ok: true }), files: [], fileActions: actions(), ...props },
      attachTo: document.body,
    });
  type Panel = ReturnType<typeof panel>;
  const editorOf = (wrapper: Panel): Editor => (wrapper.findComponent(RichTextEditor).vm as unknown as { editor: Editor }).editor;

  it('opens the saved markdown in a labelled editor whose toolbar has no level-1 heading', async () => {
    const wrapper = panel();
    await flushPromises();
    const field = wrapper.get('[data-part="signature"] [role="textbox"]');
    expect(document.getElementById(field.attributes('aria-labelledby') ?? '')?.textContent).toBe(es.config.replies.signature);
    await wrapper.get('[data-part="signature"] [data-tool="format"]').trigger('click');
    await wrapper.get('[data-part="signature"] [data-tool="more"]').trigger('click');
    expect(wrapper.findAll('[data-part="signature"] [data-tool^="h"]').map((tool) => tool.attributes('data-tool'))).toEqual(['h2', 'h3']);
    expect(field.find('strong').text()).toBe('Soporte');
    wrapper.unmount();
  });

  it('inserts a smart field as its token at the caret and previews it with the sample value as literal text', async () => {
    const submit = vi.fn().mockResolvedValue({ ok: true });
    const wrapper = panel({ productName: 'Acme **Pro**', submit });
    await flushPromises();
    editorOf(wrapper).commands.focus('end');
    await wrapper.get('[data-part="signature-field-agent.displayName"]').trigger('click');
    await flushPromises();
    const preview = wrapper.get('[data-part="signature-preview"]');
    expect(preview.text()).toContain(`Soporte Acme **Pro**${es.config.replies.sample.agent}`);
    expect(preview.find('strong').text()).toBe('Soporte');
    await wrapper.get('[data-part="replies-form"]').trigger('submit');
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ settings: expect.objectContaining({ signature: '**Soporte** {{product.name}}{{agent.displayName}}' }) }));
    wrapper.unmount();
  });

  it('warns about a file of the signature the antivirus could not check (ADR-0193 §4)', async () => {
    const wrapper = panel({ files: [{ ...logo, scanStatus: 'UNSCANNABLE' }, { ...logo, id: 'f2', fileName: 'otro.png' }] });
    await flushPromises();
    const warned = wrapper.findAll('[data-part="signature-file"]').map((file) => file.find('[data-part="attachment-unscannable"]').exists());
    expect(warned).toEqual([true, false]);
    wrapper.unmount();
  });

  it.each([
    ['CLEAN', true],
    ['UNSCANNABLE', false],
    ['PENDING', false],
  ] as const)('draws an image of the signature whose scan said %s: %s', async (scanStatus, drawn) => {
    const wrapper = panel({ settings: { ...settings, signature: `![logo](attachment:${LOGO})` }, files: [{ ...logo, scanStatus }] });
    await flushPromises();
    expect(wrapper.get('[data-part="signature"] [role="textbox"]').find('img[data-attachment-id]').exists()).toBe(drawn);
    wrapper.unmount();
  });

  it('saves no signature when the editor is empty', async () => {
    const submit = vi.fn().mockResolvedValue({ ok: true });
    const wrapper = panel({ settings: { ...settings, signature: null }, submit });
    await flushPromises();
    await wrapper.get('[data-part="replies-form"]').trigger('submit');
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ settings: expect.objectContaining({ signature: null }) }));
    wrapper.unmount();
  });

  it('shows its images through the BFF route of the product, in the editor and in the preview', async () => {
    const wrapper = panel({ settings: { ...settings, signature: `![logo](attachment:${LOGO})` }, files: [logo] });
    await flushPromises();
    const source = `/api/products/p/reply-settings/signature-attachments/${LOGO}?disposition=inline`;
    expect(wrapper.get('[data-part="signature-preview"] img').attributes()).toMatchObject({ src: source, alt: 'logo' });
    expect(wrapper.get('[data-part="signature"] [role="textbox"] img.rich__image').attributes('src')).toBe(source);
    wrapper.unmount();
  });

  it('uploads an image as a file of the signature and refuses before uploading what the API would', async () => {
    const fileActions = actions();
    const wrapper = panel({ fileActions });
    await flushPromises();
    const input = wrapper.get('[data-part="rich-image-input"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['%PDF'], 'guia.pdf', { type: 'application/pdf' })], configurable: true });
    await input.trigger('change');
    await flushPromises();
    expect(fileActions.upload).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="signature-files-error"]').text()).toBe(es.config.replies.files.errors.ATTACHMENT_TYPE_NOT_ALLOWED);
    Object.defineProperty(input.element, 'files', { value: [new File(['png'], 'logo.png', { type: 'image/png' })], configurable: true });
    await input.trigger('change');
    await flushPromises();
    expect(fileActions.upload).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(editorOf(wrapper).getJSON())).toContain(`"attachmentId":"${LOGO}"`);
    wrapper.unmount();
  });

  it('lists the files and says in words why the API kept one the signature still shows', async () => {
    const fileActions = actions({ remove: vi.fn().mockResolvedValue({ ok: false, code: 'INVALID_REPLY_SETTINGS', reason: 'ATTACHMENT_IN_USE' }) });
    const wrapper = panel({ files: [logo], fileActions });
    await flushPromises();
    expect(wrapper.get('[data-part="signature-file"]').text()).toContain('logo.png');
    await wrapper.get('[data-part="signature-file-remove"]').trigger('click');
    await flushPromises();
    expect(fileActions.remove).toHaveBeenCalledWith(LOGO);
    expect(wrapper.get('[data-part="signature-files-error"]').text()).toBe(es.config.replies.reasons.ATTACHMENT_IN_USE);
    wrapper.unmount();
  });

  it('says in words why the API refused the signature', async () => {
    const submit = vi.fn().mockResolvedValue({ ok: false, code: 'INVALID_REPLY_SETTINGS', reason: 'FIELD_OUTSIDE_TEXT' });
    const wrapper = panel({ submit });
    await flushPromises();
    await wrapper.get('[data-part="replies-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.config.replies.reasons.FIELD_OUTSIDE_TEXT);
    submit.mockResolvedValue({ ok: false, code: 'INVALID_REPLY_SETTINGS', reason: 'LINK_SCHEME_NOT_ALLOWED' });
    await wrapper.get('[data-part="replies-form"]').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.tickets.editor.reasons.LINK_SCHEME_NOT_ALLOWED);
    wrapper.unmount();
  });

  it('counts the markdown against the 2,000 characters of the API and does not save over them', async () => {
    const submit = vi.fn().mockResolvedValue({ ok: true });
    const wrapper = panel({ settings: { ...settings, signature: 'x'.repeat(2001) }, submit });
    await flushPromises();
    expect(wrapper.get('[data-part="save"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-part="replies-form"]').trigger('submit');
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
