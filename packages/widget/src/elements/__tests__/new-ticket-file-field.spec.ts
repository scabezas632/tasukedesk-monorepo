import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomerForm } from '@tasuke/sdk';
import '../new-ticket.js';
import type { TasukeNewTicket } from '../new-ticket.js';
import { mount, respond, settle, shadow, stubApi, stubXhr, text } from './support.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const systemContext = expect.objectContaining({ widgetVersion: 'dev' });
const [invoiceId, noteId, topicA, topicB] = ['0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f11', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f12', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e01', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e02'];
const [fileA, fileB, fileC] = ['0198f0c1-7b2e-7c3a-9d41-5a6e2f8b2001', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b2002', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b2003'];

type FormField = CustomerForm['fields'][number];
const fileField = (more: Partial<FormField> = {}): FormField => ({
  id: invoiceId,
  key: 'invoice',
  label: 'Factura',
  help: null,
  type: 'FILE',
  fill: 'MANUAL',
  source: 'STATIC',
  options: [],
  defaultRule: 'REQUIRED',
  visibleToCustomer: true,
  condition: null,
  maxFiles: 2,
  accepts: ['IMAGE', 'PDF'],
  ...more,
});
const noteField: FormField = { ...fileField({ id: noteId, key: 'note', label: 'Nota', type: 'TEXT', defaultRule: 'OPTIONAL' }) };
delete noteField.maxFiles;
delete noteField.accepts;
const formOf = (fields: FormField[], topics: CustomerForm['topics'] = []): CustomerForm => ({ fields, topics, suggestsArticles: false });
const upload = (id: string, filename: string, size = 2048) => respond.json({ id, filename, contentType: 'application/pdf', size, scanStatus: 'NOT_SCANNED', expiredAt: null }, 201);
const pdf = (name = 'factura.pdf', size = 2048) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });
const opened = respond.json({ id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1a01', number: 'OBR-9' }, 201);

const root = (element: TasukeNewTicket) => shadow(element);
async function choose(element: TasukeNewTicket, inputId: string, ...files: File[]): Promise<void> {
  const input = root(element).querySelector<HTMLInputElement>(`#${inputId}`);
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input?.dispatchEvent(new Event('change'));
  await settle(element);
}
async function write(element: TasukeNewTicket, message = 'Adjunto la factura'): Promise<void> {
  const box = root(element).querySelector<HTMLTextAreaElement>('#message') as HTMLTextAreaElement;
  box.value = message;
  box.dispatchEvent(new Event('input'));
  await settle(element);
}
async function submit(element: TasukeNewTicket): Promise<void> {
  root(element).querySelector<HTMLButtonElement>('[part~="submit"]')?.click();
  await settle(element);
}
const field = (element: TasukeNewTicket, key = 'invoice') => root(element).querySelector(`[part~="custom-field-${key}"]`);
const posts = (api: ReturnType<typeof stubApi>) => api.calls.filter((call) => call.method === 'POST');
const product = () => mount<TasukeNewTicket>('tasuke-new-ticket');

describe('<tasuke-new-ticket> FILE custom field (ADR-0143 §6, §12)', () => {
  it('draws a picker of its own under a visible label, with the limit, an accept hint from the categories and no capture or recording tools', async () => {
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getDisplayMedia: () => Promise.reject(new Error('no')) } });
    stubApi({ 'GET /v1/me/form': respond.json(formOf([fileField(), noteField])) });
    const element = await product();
    const box = field(element);
    expect(box?.getAttribute('part')).toBe('custom-field custom-field-invoice');
    expect(text(box?.querySelector('legend'))).toBe('Factura (obligatorio)');
    expect(text(box?.querySelector('[part~="attachments-hint"]'))).toBe('Hasta 2 archivos');
    expect(text(box?.querySelector('[part~="attach"]'))).toBe('Subir archivos'); // a labelled button, not the composer's icon with a tooltip
    expect(box?.querySelector('[part~="attach"] .tip')).toBeNull();
    expect(box?.querySelector('[part~="attach"]')?.getAttribute('aria-describedby')).toBe(box?.querySelector('[part~="attachments-hint"]')?.id);
    expect(box?.querySelector('input[type="file"]')?.getAttribute('accept')).toBe('.png,.jpg,.jpeg,.jpe,.jfif,.gif,.webp,.heic,.heif,.bmp,.dib,.tif,.tiff,.avif,.pdf');
    expect(box?.querySelector('[part~="capture"], [part~="record"], [part~="record-voice"]')).toBeNull();
    expect(field(element, 'note')?.querySelector('input[type="file"]')).toBeNull(); // the other types are as before
  });

  describe('with the limits and types of the installation (ADR-0162 §3)', () => {
    const MIB = 1024 * 1024;
    const rules = { maxFileBytes: 35 * MIB, maxFilesPerMessage: 10, maxMessageBytes: 35 * MIB, extensions: ['png', 'pdf', 'eml', 'zip', 'mpp'] };
    const plan = (size: number, name = 'Programa.MPP') => new File([new Uint8Array(size)], name);
    const accept = (element: TasukeNewTicket, id: string) => root(element).querySelector(`#${id}`)?.getAttribute('accept');

    it('offers the Excel workbooks of before 2007 in a field of spreadsheets once the installation takes them (ADR-0180)', async () => {
      stubApi({
        'GET /v1/me/form': respond.json(formOf([fileField({ accepts: ['SPREADSHEET'] })])),
        'GET /v1/me/attachments/rules': respond.json({ ...rules, extensions: ['png', 'csv', 'xlsx', 'xls'] }),
      });
      expect(accept(await product(), 'cf-invoice-files')).toBe('.csv,.xlsx,.xls');
    });

    it('uploads a type the installation added and a file over the default limit, in a field and in the message, reading the rules once', async () => {
      stubXhr();
      const api = stubApi({
        'GET /v1/me/form': respond.json(formOf([fileField({ accepts: ['OTHER'] })])),
        'GET /v1/me/attachments/rules': respond.json(rules),
        'POST /v1/me/attachments': [upload(fileA, 'Programa.MPP'), upload(fileB, 'Programa.MPP')],
      });
      const element = await product();
      expect(accept(element, 'cf-invoice-files')).toBe('.eml,.zip,.mpp');
      expect(accept(element, 'new-ticket-files')).toBe('.png,.pdf,.eml,.zip,.mpp');
      expect(text(root(element).querySelector('#new-ticket-files-hint'))).toContain('35 MB');
      await choose(element, 'cf-invoice-files', plan(13 * MIB));
      await choose(element, 'new-ticket-files', plan(13 * MIB));
      expect(posts(api)).toHaveLength(2);
      expect(root(element).querySelector('[part~="attachment-error"]')).toBeNull();
      expect(api.ruleCalls).toHaveLength(1);
    });

    it('refuses what those rules refuse before uploading, naming the limit', async () => {
      stubXhr();
      const api = stubApi({ 'GET /v1/me/form': respond.json(formOf([fileField({ accepts: [] })])), 'GET /v1/me/attachments/rules': respond.json(rules) });
      const element = await product();
      await choose(element, 'cf-invoice-files', plan(35 * MIB + 1));
      expect(text(field(element)?.querySelector('[part~="attachment-error"]'))).toContain('35 MB');
      expect(posts(api)).toHaveLength(0);
    });

    it('reads the rules again before it refuses a file, when the first read failed', async () => {
      stubXhr();
      const api = stubApi({
        'GET /v1/me/form': respond.json(formOf([fileField({ accepts: ['OTHER'] })])),
        'GET /v1/me/attachments/rules': [respond.problem(503, 'UNAVAILABLE'), respond.json(rules)],
        'POST /v1/me/attachments': upload(fileA, 'Programa.MPP'),
      });
      const element = await product();
      expect(accept(element, 'cf-invoice-files')).toBe('.log,.eml');
      await choose(element, 'cf-invoice-files', plan(13 * MIB));
      expect(posts(api)).toHaveLength(1);
      expect(field(element)?.querySelector('[part~="attachment-error"]')).toBeNull();
    });

    it('says to try later when the API has no room for the upload', async () => {
      stubXhr();
      stubApi({ 'GET /v1/me/form': respond.json(formOf([fileField()])), 'POST /v1/me/attachments': respond.problem(503, 'ATTACHMENT_UPLOADS_BUSY') });
      const element = await product();
      await choose(element, 'cf-invoice-files', pdf());
      expect(text(field(element)?.querySelector('[part~="attachment-error"]'))).toBe('Ahora hay muchos archivos subiendo. Quítalo y vuelve a adjuntarlo en un momento.');
    });

    it('keeps the default limits and types with an API that does not answer them', async () => {
      stubXhr();
      const api = stubApi({ 'GET /v1/me/form': respond.json(formOf([fileField({ accepts: ['OTHER'] })])) });
      const element = await product();
      expect(accept(element, 'cf-invoice-files')).toBe('.log,.eml');
      await choose(element, 'cf-invoice-files', plan(1024));
      expect(field(element)?.querySelector('[part~="attachment-error"]')).not.toBeNull();
      expect(posts(api)).toHaveLength(0);
    });
  });

  it('uploads each file with the field own list and sends its ids in customFields, never in attachmentIds, apart from the message files', async () => {
    stubXhr();
    const api = stubApi({ 'GET /v1/me/form': respond.json(formOf([fileField()])), 'POST /v1/me/attachments': [upload(fileA, 'factura.pdf'), upload(fileB, 'anexo.pdf'), upload(fileC, 'captura.pdf')], 'POST /v1/tickets': opened });
    const element = await product();
    await write(element);
    await choose(element, 'cf-invoice-files', pdf('factura.pdf'), pdf('anexo.pdf'));
    const rows = [...(field(element)?.querySelectorAll('[part~="attachment"]') ?? [])];
    expect(rows.map((row) => text(row.querySelector('[part~="attachment-name"]')))).toEqual(['factura.pdf', 'anexo.pdf']);
    expect(rows[0]?.querySelector('[part~="attachment-remove"]')?.getAttribute('aria-label')).toBe('Quitar factura.pdf');
    expect(rows[0]?.querySelector('[part~="attachment-status"]')?.getAttribute('aria-live')).toBe('polite');
    await choose(element, 'new-ticket-files', pdf('captura.pdf')); // the message's own picker
    await submit(element);
    expect(posts(api).filter((call) => call.path === '/v1/tickets')).toEqual([
      { method: 'POST', path: '/v1/tickets', body: { body: 'Adjunto la factura', attachmentIds: [fileC], systemContext, customFields: { invoice: [fileA, fileB] } } },
    ]);
  });

  it('refuses at once a file of a category the field does not accept and one over the field maximum, with the reason beside the file', async () => {
    stubXhr();
    const api = stubApi({ 'GET /v1/me/form': respond.json(formOf([fileField({ maxFiles: 1, accepts: ['PDF'] })])), 'POST /v1/me/attachments': upload(fileA, 'factura.pdf') });
    const element = await product();
    expect(text(field(element)?.querySelector('[part~="attach"]'))).toBe('Subir archivo');
    await choose(element, 'cf-invoice-files', new File(['x'], 'foto.png', { type: 'image/png' }));
    expect(text(field(element)?.querySelector('[part~="attachment-error"]'))).toBe('No podemos recibir este tipo de archivo.');
    expect(posts(api)).toEqual([]);
    await choose(element, 'cf-invoice-files', pdf());
    await choose(element, 'cf-invoice-files', pdf('otra.pdf'));
    expect([...(field(element)?.querySelectorAll('[part~="attachment-error"]') ?? [])].map(text)).toEqual(['No podemos recibir este tipo de archivo.', 'Este campo admite hasta 1 archivo.']);
  });

  it('blocks «Enviar» while a required FILE field has no uploaded file, and while a file uploads or failed and was not removed', async () => {
    const xhr = stubXhr({ hold: true });
    const api = stubApi({ 'GET /v1/me/form': respond.json(formOf([fileField()])), 'POST /v1/me/attachments': upload(fileA, 'factura.pdf'), 'POST /v1/tickets': opened });
    const element = await product();
    await write(element);
    await submit(element);
    expect(text(field(element)?.querySelector('.field-error'))).toBe('Completa este dato para enviar la consulta.');
    expect(posts(api)).toEqual([]);
    await choose(element, 'cf-invoice-files', pdf());
    await vi.waitFor(() => expect(xhr.pending).toHaveLength(1));
    expect(root(element).querySelector('[part~="submit"]')?.getAttribute('aria-disabled')).toBe('true');
    await submit(element);
    expect(posts(api)).toEqual([]);
    await xhr.pending[0]?.release();
    await vi.waitFor(() => expect(text(field(element)?.querySelector('[part~="attachment-status"]'))).toBe('Listo'));
    expect(root(element).querySelector('[part~="submit"]')?.getAttribute('aria-disabled')).toBe('false');
  });

  it('clears the required error of a FILE field once it holds an uploaded file, and does not bring it back when the file is removed (as a text field emptied after an error)', async () => {
    stubXhr();
    stubApi({ 'GET /v1/me/form': respond.json(formOf([fileField()])), 'POST /v1/me/attachments': upload(fileA, 'factura.pdf'), 'POST /v1/tickets': opened });
    const element = await product();
    await write(element);
    await submit(element);
    expect(text(field(element)?.querySelector('.field-error'))).toBe('Completa este dato para enviar la consulta.');
    await choose(element, 'cf-invoice-files', pdf());
    await vi.waitFor(() => expect(text(field(element)?.querySelector('[part~="attachment-status"]'))).toBe('Listo'));
    expect(text(field(element)?.querySelector('.field-error'))).toBe('');
    field(element)?.querySelector<HTMLButtonElement>('[part~="attachment-remove"]')?.click();
    await settle(element);
    expect(field(element)?.querySelector('[part~="attachment"]')).toBeNull();
    expect(text(field(element)?.querySelector('.field-error'))).toBe('');
  });

  it('sends nothing for a FILE field that a topic hides, even with files already uploaded to it', async () => {
    stubXhr();
    const api = stubApi({
      'GET /v1/me/topics': respond.json({ items: [{ id: topicA, name: 'Con factura', parentTopicId: null, depth: 1 }, { id: topicB, name: 'Sin factura', parentTopicId: null, depth: 1 }] }),
      'GET /v1/me/form': respond.json(formOf([fileField({ defaultRule: 'OPTIONAL' })], [{ topicId: topicA, parentTopicId: null, fieldRules: [] }, { topicId: topicB, parentTopicId: null, fieldRules: [{ fieldId: invoiceId, rule: 'HIDDEN' }] }])),
      'POST /v1/me/attachments': upload(fileA, 'factura.pdf'),
      'POST /v1/tickets': opened,
    });
    const element = await product();
    await write(element);
    await choose(element, 'cf-invoice-files', pdf());
    const select = root(element).querySelector<HTMLSelectElement>('[part~="topic-1"]') as HTMLSelectElement;
    select.value = topicB;
    select.dispatchEvent(new Event('change'));
    await settle(element);
    expect(field(element)).toBeNull();
    await submit(element);
    expect(posts(api).filter((call) => call.path === '/v1/tickets')).toEqual([{ method: 'POST', path: '/v1/tickets', body: { body: 'Adjunto la factura', topicId: topicB, systemContext } }]);
  });

  it('ignores a file the host suggests: setFieldValues never fills a FILE field', async () => {
    const api = stubApi({ 'GET /v1/me/form': respond.json(formOf([fileField({ defaultRule: 'OPTIONAL' })])), 'POST /v1/tickets': opened });
    const element = await product();
    element.setFieldValues({ invoice: [fileB] });
    await settle(element);
    await write(element);
    await submit(element);
    expect(posts(api)).toEqual([{ method: 'POST', path: '/v1/tickets', body: { body: 'Adjunto la factura', systemContext } }]);
  });

  it('does not wait for, nor send, a busy or failed upload of a FILE field a topic hides', async () => {
    const xhr = stubXhr({ hold: true });
    const api = stubApi({
      'GET /v1/me/topics': respond.json({ items: [{ id: topicA, name: 'Con factura', parentTopicId: null, depth: 1 }, { id: topicB, name: 'Sin factura', parentTopicId: null, depth: 1 }] }),
      'GET /v1/me/form': respond.json(formOf([fileField({ defaultRule: 'OPTIONAL' })], [{ topicId: topicA, parentTopicId: null, fieldRules: [] }, { topicId: topicB, parentTopicId: null, fieldRules: [{ fieldId: invoiceId, rule: 'HIDDEN' }] }])),
      'POST /v1/me/attachments': upload(fileA, 'factura.pdf'),
      'POST /v1/tickets': opened,
    });
    const element = await product();
    await write(element);
    await choose(element, 'cf-invoice-files', pdf(), new File(['x'], 'run.exe', { type: 'application/octet-stream' })); // one uploading, one refused
    await vi.waitFor(() => expect(xhr.pending).toHaveLength(1));
    const select = root(element).querySelector<HTMLSelectElement>('[part~="topic-1"]') as HTMLSelectElement;
    select.value = topicB;
    select.dispatchEvent(new Event('change'));
    await settle(element);
    expect(root(element).querySelector('[part~="submit"]')?.getAttribute('aria-disabled')).toBe('false');
    await submit(element);
    expect(posts(api).filter((call) => call.path === '/v1/tickets')).toEqual([{ method: 'POST', path: '/v1/tickets', body: { body: 'Adjunto la factura', topicId: topicB, systemContext } }]);
  });

  it('keeps saying the field maximum and keeps the picker open at the maximum of files (the new ticket form does not count kept files)', async () => {
    stubXhr();
    stubApi({ 'GET /v1/me/form': respond.json(formOf([fileField({ maxFiles: 3 })])), 'POST /v1/me/attachments': [upload(fileA, 'a.pdf'), upload(fileB, 'b.pdf')] });
    const element = await product();
    await choose(element, 'cf-invoice-files', pdf('a.pdf'), pdf('b.pdf'));
    expect(text(field(element)?.querySelector('[part~="attachments-hint"]'))).toBe('Hasta 3 archivos');
    expect(field(element)?.querySelector('[part~="attach"]')?.getAttribute('aria-disabled')).toBe('false');
  });
});
