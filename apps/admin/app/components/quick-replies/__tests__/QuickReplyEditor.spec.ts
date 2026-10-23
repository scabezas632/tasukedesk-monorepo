// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CannedResponse } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { QuickReplyActions } from '../../../composables/useQuickReplies';
import QuickReplyEditor from '../QuickReplyEditor.vue';

const copy = es.config.quickReplies;
const fill = (template: string, values: Record<string, string | number>): string => template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));
const TOPICS = [
  { id: 't1', productId: 'p1', name: 'Pagos', parentTopicId: null, depth: 1, archived: false },
  { id: 't2', productId: 'p1', name: 'Reembolsos', parentTopicId: 't1', depth: 2, archived: false },
  { id: 't3', productId: 'p1', name: 'Viejo', parentTopicId: null, depth: 1, archived: true },
];
const REPLY: CannedResponse = {
  id: 'r1',
  productId: 'p1',
  scope: 'PRODUCT',
  teamId: null,
  usage: 'ANY',
  effectiveUsage: 'ANY',
  title: 'Reembolso',
  shortcut: 'reembolso',
  topicIds: ['t2'],
  text: 'Hola {{contact.firstName}}',
  status: 'ACTIVE',
  attachmentCount: 1,
  attachments: [{ id: 'f1', fileName: 'Cotización.pdf', size: 2048, scanStatus: 'INFECTED' }],
  createdAt: '2026-10-22T12:00:00.000Z',
  updatedAt: '2026-10-22T12:00:00.000Z',
};

function actions(save: QuickReplyActions['save'] = vi.fn(() => Promise.resolve({ ok: true as const, id: 'r9' }))): QuickReplyActions {
  return {
    save,
    archive: vi.fn(),
    restore: vi.fn(),
    remove: vi.fn(),
    upload: vi.fn(() => Promise.resolve({ ok: true as const })),
    removeFile: vi.fn(() => Promise.resolve({ ok: true as const })),
    history: vi.fn(),
  };
}
function make(options: { reply?: CannedResponse; forcedInternal?: boolean; calls?: QuickReplyActions } = {}) {
  const calls = options.calls ?? actions();
  const wrapper = mount(QuickReplyEditor, {
    props: { reply: options.reply, forcedInternal: options.forcedInternal ?? false, topics: TOPICS, productName: 'Acme', agentName: 'Ada Lovelace', actions: calls },
    attachTo: document.body,
  });
  return { wrapper, calls };
}
type W = ReturnType<typeof make>['wrapper'];
const field = (wrapper: W, part: string) => wrapper.get(`[data-part="${part}"] input, [data-part="${part}"] textarea, [data-part="${part}"] select`);
const submit = async (wrapper: W): Promise<void> => {
  await wrapper.get('form[data-part="quick-reply-form"]').trigger('submit');
  await flushPromises();
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the form of a quick reply (ADR-0078 §4, §6)', () => {
  it('creates a reply with its title, shortcut, usage, topics and text, trimmed', async () => {
    const { wrapper, calls } = make();
    await field(wrapper, 'quick-reply-title').setValue('  Saludo ');
    await field(wrapper, 'quick-reply-shortcut').setValue('saludo');
    await field(wrapper, 'quick-reply-usage').setValue('INTERNAL_ONLY');
    await field(wrapper, 'quick-reply-text').setValue('Hola {{contact.firstName}}');
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledWith(undefined, { title: 'Saludo', shortcut: 'saludo', usage: 'INTERNAL_ONLY', topicIds: [], text: 'Hola {{contact.firstName}}' });
    expect(wrapper.emitted('created')).toEqual([['r9']]);
  });

  it('offers only the active topics of the product, each with its path', () => {
    const { wrapper } = make();
    const labels = wrapper.findAll('[data-part="quick-reply-topics"] label').map((label) => label.text());
    expect(labels).toEqual(['Pagos', `Pagos${es.common.pathSeparator}Reembolsos`]);
  });

  it('previews the text with sample values, as the agent will see it when inserting it', async () => {
    const { wrapper } = make();
    await field(wrapper, 'quick-reply-text').setValue('Hola {{contact.firstName}}, soy {{agent.displayName}} de {{product.name}} ({{ticket.number}})');
    expect(wrapper.get('[data-part="quick-reply-preview"]').text()).toContain(`Hola ${copy.sample.firstName}, soy Ada Lovelace de Acme (${es.config.replies.sample.ticket})`);
  });

  it('inserts a field at the end of the text and lists the fields it may use', async () => {
    const { wrapper } = make();
    await field(wrapper, 'quick-reply-text').setValue('Hola ');
    await wrapper.get('[data-part="quick-reply-field-contact.firstName"]').trigger('click');
    expect((field(wrapper, 'quick-reply-text').element as HTMLTextAreaElement).value).toBe('Hola {{contact.firstName}}');
    expect(wrapper.get('[data-part="quick-reply-fields-help"]').text()).toContain(copy.fieldHelp.agentDisplayName);
  });

  it('says what is wrong before saving, on the field, and sends nothing', async () => {
    const { wrapper, calls } = make();
    await field(wrapper, 'quick-reply-shortcut').setValue('Con Espacios');
    await field(wrapper, 'quick-reply-text').setValue('Tu correo es {{contact.email}}');
    await submit(wrapper);
    expect(calls.save).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="quick-reply-title"]').text()).toContain(copy.errors.titleRequired);
    expect(wrapper.get('[data-part="quick-reply-shortcut"]').text()).toContain(copy.errors.shortcutInvalid);
    expect(wrapper.get('[data-part="quick-reply-text"]').text()).toContain(fill(copy.errors.textUnknown, { fields: 'contact.email' }));
  });

  it('says a refusal of the API on the field it names: a taken shortcut, an invalid text', async () => {
    const save = vi.fn().mockResolvedValueOnce({ ok: false, code: 'CANNED_RESPONSE_NAME_TAKEN', field: 'shortcut' }).mockResolvedValueOnce({ ok: false, code: 'INVALID_CANNED_RESPONSE', field: 'text', reason: 'MALFORMED' });
    const { wrapper } = make({ reply: REPLY, calls: actions(save) });
    await submit(wrapper);
    expect(field(wrapper, 'quick-reply-shortcut').attributes('aria-invalid')).toBe('true');
    expect(wrapper.get('[data-part="quick-reply-shortcut"]').text()).toContain(es.errors.CANNED_RESPONSE_NAME_TAKEN);
    await submit(wrapper);
    expect(wrapper.get('[data-part="quick-reply-text"]').text()).toContain(copy.reasons.MALFORMED);
  });

  it('says a refusal without a field on the form as a whole', async () => {
    const { wrapper } = make({ calls: actions(vi.fn(() => Promise.resolve({ ok: false as const, code: 'CANNED_RESPONSE_LIMIT_REACHED' }))) });
    await field(wrapper, 'quick-reply-title').setValue('Uno');
    await field(wrapper, 'quick-reply-text').setValue('x');
    await submit(wrapper);
    expect(wrapper.get('[data-part="quick-reply-error"]').text()).toBe(es.errors.CANNED_RESPONSE_LIMIT_REACHED);
  });

  it('edits a reply with what it has, and says it worked by leaving', async () => {
    const save = vi.fn(() => Promise.resolve({ ok: true as const }));
    const { wrapper } = make({ reply: REPLY, calls: actions(save) });
    expect((field(wrapper, 'quick-reply-title').element as HTMLInputElement).value).toBe('Reembolso');
    await field(wrapper, 'quick-reply-title').setValue('Reembolso total');
    await submit(wrapper);
    expect(save).toHaveBeenCalledWith('r1', { title: 'Reembolso total', shortcut: 'reembolso', usage: 'ANY', topicIds: ['t2'], text: 'Hola {{contact.firstName}}' });
    expect(wrapper.emitted('done')).toHaveLength(1);
  });

  it('keeps a specialist team\'s reply for notes only, and says why (ADR-0078 §3)', async () => {
    const { wrapper, calls } = make({ forcedInternal: true });
    expect(field(wrapper, 'quick-reply-usage').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain(copy.usageForced);
    await field(wrapper, 'quick-reply-title').setValue('Nota');
    await field(wrapper, 'quick-reply-text').setValue('Revisado');
    await submit(wrapper);
    expect(calls.save).toHaveBeenCalledWith(undefined, expect.objectContaining({ usage: 'INTERNAL_ONLY' }));
  });

  it('downloads a file the scanner let through, previews an image, and offers neither for a held-back one', async () => {
    const files = [
      { id: 'f1', fileName: 'Cotización.pdf', size: 2048, scanStatus: 'CLEAN' as const },
      { id: 'f2', fileName: 'captura.png', size: 10, scanStatus: 'NOT_SCANNED' as const },
      { id: 'f3', fileName: 'virus.pdf', size: 10, scanStatus: 'INFECTED' as const },
    ];
    const { wrapper } = make({ reply: { ...REPLY, attachments: files } });
    const [pdf, png, infected] = wrapper.findAll('[data-part="quick-reply-file"]');
    expect(pdf?.find('[data-part="quick-reply-file-preview"]').exists()).toBe(false);
    expect(png?.get('[data-part="quick-reply-file-preview"]').attributes('href')).toBe('/api/canned-responses/r1/attachments/f2?disposition=inline');
    expect(infected?.find('[data-part="quick-reply-file-download"]').exists()).toBe(false);
    const fetchMock = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ data: { code: 'ATTACHMENT_NOT_AVAILABLE' } }), { status: 409 })));
    vi.stubGlobal('fetch', fetchMock);
    await pdf?.get('[data-part="quick-reply-file-download"]').trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses/r1/attachments/f1', { credentials: 'same-origin' });
    expect(wrapper.get('[data-part="quick-reply-files-error"]').text()).toBe(es.errors.ATTACHMENT_NOT_AVAILABLE);
    vi.unstubAllGlobals();
  });

  it('keeps the usage a specialist team\'s reply was saved with: it is derived from the team\'s level, which can change (ADR-0078 §3)', async () => {
    const save = vi.fn(() => Promise.resolve({ ok: true as const }));
    const { wrapper } = make({ reply: { ...REPLY, scope: 'TEAM', teamId: 'tech', usage: 'ANY', effectiveUsage: 'INTERNAL_ONLY' }, forcedInternal: true, calls: actions(save) });
    expect((field(wrapper, 'quick-reply-usage').element as HTMLSelectElement).value).toBe('INTERNAL_ONLY');
    await submit(wrapper);
    expect(save).toHaveBeenCalledWith('r1', expect.objectContaining({ usage: 'ANY' }));
  });

  it('adds files only to a saved reply, and shows each one with what the scanner said', () => {
    expect(make().wrapper.find('[data-part="quick-reply-files"]').exists()).toBe(false);
    expect(make().wrapper.text()).toContain(copy.files.afterCreate);
    const file = make({ reply: REPLY }).wrapper.get('[data-part="quick-reply-file"]');
    expect(file.text()).toContain('Cotización.pdf');
    expect(file.text()).toContain(copy.files.scan.INFECTED);
  });
});
