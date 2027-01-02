import type { CustomerEditableCustomField, TicketCustomFieldValue } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../ticket-thread.js';
import type { TasukeTicketThread } from '../ticket-thread.js';
import { ids, mount, respond, settle, shadow, stubApi, stubXhr, text, ticketView } from './support.js';

// ADR-0143 §7, §12: a FILE field on the customer's request lists its files, and the customer adds and removes them while the request is editable.

const saved: Array<{ download: string }> = [];
beforeEach(() => {
  saved.length = 0;
  URL.createObjectURL = vi.fn(() => 'blob:file');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ download: this.download });
  });
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const [invoiceField, seatsField] = ['0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f11', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f12'];
const [one, two, three] = ['0198f0c1-7b2e-7c3a-9d41-5a6e2f8b2001', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b2002', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b2003'];
const file = (id: string, filename: string | null, more: Record<string, unknown> = {}) => ({ id, filename, size: 2048, contentType: 'application/pdf', expired: false, ...more });
const editable = (more: Partial<CustomerEditableCustomField> = {}): CustomerEditableCustomField[] => [
  { fieldId: invoiceField, key: 'invoice', label: 'Factura', help: null, type: 'FILE', options: [], required: false, maxFiles: 3, accepts: ['PDF'], ...more },
  { fieldId: seatsField, key: 'seats', label: 'Puestos', help: null, type: 'NUMBER', options: [], required: false },
];
const withFiles = (files: ReturnType<typeof file>[]): TicketCustomFieldValue[] => [
  { fieldId: invoiceField, key: 'invoice', type: 'FILE', fill: 'MANUAL', value: files.map((item) => item.id), files },
  { fieldId: seatsField, key: 'seats', fill: 'MANUAL', value: 4 },
];
const route = `GET /v1/tickets/${ids.a}`;
const put = `PUT /v1/me/tickets/${ids.a}/custom-fields`;
const view = (customFields: TicketCustomFieldValue[], fields = editable(), statusCategory: 'OPEN' | 'SOLVED' = 'OPEN') => ticketView({ statusCategory, customFields, editableCustomFields: fields });
const uploaded = (id: string, filename: string) => respond.json({ id, filename, contentType: 'application/pdf', size: 2048, scanStatus: 'NOT_SCANNED', expiredAt: null }, 201);
const pdf = (name: string) => new File([new Uint8Array(2048)], name, { type: 'application/pdf' });

const thread = () => mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
const root = (element: TasukeTicketThread) => shadow(element);
const part = (element: TasukeTicketThread, name: string) => root(element).querySelector<HTMLButtonElement>(`[part~="${name}"]`);
const rows = (element: TasukeTicketThread, name: string) => [...root(element).querySelectorAll(`[part~="${name}"]`)];
async function click(element: TasukeTicketThread, target: Element | null): Promise<void> {
  (target as HTMLElement | null)?.click();
  await settle(element);
}
async function choose(element: TasukeTicketThread, ...files: File[]): Promise<void> {
  const input = root(element).querySelector<HTMLInputElement>('#tf-invoice-files');
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  input?.dispatchEvent(new Event('change'));
  await settle(element);
}
const puts = (api: ReturnType<typeof stubApi>) => api.calls.filter((call) => call.method === 'PUT');

describe('<tasuke-ticket-thread> FILE custom field (ADR-0143 §7, §12)', () => {
  it('lists the files of the field with their size, downloads one through the API under its name, and says so for an expired or copying one', async () => {
    const api = stubApi({
      [route]: respond.json(view(withFiles([file(one, 'factura.pdf'), file(two, null, { expired: true }), file(three, 'copia.pdf', { copying: true })]))),
      [`GET /v1/tickets/${ids.a}/attachments/${one}`]: new Response(new Blob(['x'], { type: 'application/pdf' }), { status: 200 }),
    });
    const element = await thread();
    const items = rows(element, 'ticket-field-file');
    expect(items).toHaveLength(3);
    expect(text(items[0]?.querySelector('[part~="file-download"]'))).toBe('factura.pdf');
    expect(text(items[0]?.querySelector('[part~="file-size"]'))).toBe('2 KB');
    expect(text(items[1]?.querySelector('[part~="file-expired"]'))).toBe('Adjunto expirado');
    expect(items[1]?.querySelector('button')).toBeNull();
    expect(text(items[2])).toContain('Copiando…');
    expect(items[2]?.querySelector('button')).toBeNull();
    await click(element, items[0]?.querySelector('button') ?? null);
    expect(api.calls.filter((call) => call.path.includes('/attachments/')).map((call) => call.path)).toEqual([`/v1/tickets/${ids.a}/attachments/${one}`]);
    expect(saved).toEqual([{ download: 'factura.pdf' }]);
  });

  // ADR-0195 §2: a file of a field asks like one of a message.
  it('asks before downloading a file of the field the antivirus could not check', async () => {
    const api = stubApi({
      [route]: respond.json(view(withFiles([file(one, 'planos.pdf', { unscannable: true })]))),
      [`GET /v1/tickets/${ids.a}/attachments/${one}`]: new Response(new Blob(['x'], { type: 'application/pdf' }), { status: 200 }),
    });
    const element = await thread();
    const downloads = () => api.calls.filter((call) => call.path.includes('/attachments/'));
    await click(element, part(element, 'file-download'));
    expect(part(element, 'download-question')?.hasAttribute('open')).toBe(true);
    expect(text(part(element, 'download-question'))).toContain('planos.pdf');
    expect(downloads()).toEqual([]);
    await click(element, part(element, 'download-go'));
    expect(downloads()).toHaveLength(1);
    expect(saved).toEqual([{ download: 'planos.pdf' }]);
  });

  describe('files the antivirus holds back (ADR-0194 §3)', () => {
    const held = (id: string, filename: string, state: 'CHECKING' | 'NOT_ACCEPTED') => ({ id, filename, size: 2048, contentType: 'application/pdf', state });
    const withHeld = (listed: ReturnType<typeof file>[], heldFiles: ReturnType<typeof held>[]): TicketCustomFieldValue[] => [
      { fieldId: invoiceField, key: 'invoice', type: 'FILE', fill: 'MANUAL', value: [...listed, ...heldFiles].map((item) => item.id), files: listed, heldFiles },
    ];

    it('are listed by name with what happens to them, never their id, with nothing to download', async () => {
      stubApi({ [route]: respond.json(view(withHeld([], [held(one, 'factura.pdf', 'CHECKING'), held(two, 'acta.pdf', 'NOT_ACCEPTED')]))) });
      const element = await thread();
      const items = rows(element, 'ticket-field-file');
      expect(items.map((item) => text(item.querySelector('[part~="file-name"]')))).toEqual(['factura.pdf', 'acta.pdf']);
      expect(items.map((item) => text(item.querySelector('[part~="file-held"]')))).toEqual(['Estamos revisando este archivo', 'No pudimos aceptar este archivo']);
      expect(part(element, 'file-download')).toBeNull();
      expect(text(root(element).querySelector('[part~="ticket-field-invoice"]'))).not.toContain(one);
    });

    it('can be taken out of the field like any other, the rest of its files kept', async () => {
      const api = stubApi({ [route]: respond.json(view(withHeld([file(one, 'factura.pdf')], [held(two, 'acta.pdf', 'NOT_ACCEPTED')]))), [put]: respond.json({ customFields: withFiles([file(one, 'factura.pdf')]) }) });
      const element = await thread();
      await click(element, part(element, 'ticket-fields-edit'));
      const remove = rows(element, 'ticket-field-file-remove');
      expect(remove.map((button) => button.getAttribute('aria-label'))).toEqual(['Quitar factura.pdf', 'Quitar acta.pdf']);
      await click(element, remove[1] ?? null);
      expect(rows(element, 'ticket-field-file')).toHaveLength(1);
      await click(element, part(element, 'ticket-fields-save'));
      expect(puts(api)[0]?.body).toEqual({ values: { invoice: [one] } });
    });
  });

  it('says «Sin completar» for a FILE field with no file', async () => {
    stubApi({ [route]: respond.json(view([{ fieldId: seatsField, key: 'seats', fill: 'MANUAL', value: 4 }])) });
    const element = await thread();
    expect([...root(element).querySelectorAll('[part~="ticket-field-invoice"] dd')].map(text)).toEqual(['Sin completar']);
  });

  it('adds a file: uploads it and sends the field full list, the stored files first', async () => {
    stubXhr();
    const api = stubApi({
      [route]: respond.json(view(withFiles([file(one, 'factura.pdf')]))),
      'POST /v1/me/attachments': uploaded(two, 'anexo.pdf'),
      [put]: respond.json({ customFields: withFiles([file(one, 'factura.pdf'), file(two, 'anexo.pdf')]) }),
    });
    const element = await thread();
    await click(element, part(element, 'ticket-fields-edit'));
    expect(root(element).querySelector('#tf-invoice-files')?.getAttribute('accept')).toBe('.pdf');
    expect(text(root(element).querySelector('[part~="attachments-hint"]'))).toBe('Hasta 3 archivos'); // the field maximum, not what still fits
    expect(text(root(element).querySelector('[part~="attach"]'))).toBe('Subir archivos');
    await choose(element, pdf('anexo.pdf'));
    await click(element, part(element, 'ticket-fields-save'));
    expect(puts(api)).toEqual([{ method: 'PUT', path: `/v1/me/tickets/${ids.a}/custom-fields`, body: { values: { invoice: [one, two] } } }]);
    expect(rows(element, 'ticket-field-file').map((row) => text(row.querySelector('[part~="file-download"]')))).toEqual(['factura.pdf', 'anexo.pdf']);
  });

  it('removes a file: sends the list without it, and the field cleared with null once no file is left (optional field)', async () => {
    const api = stubApi({ [route]: respond.json(view(withFiles([file(one, 'factura.pdf'), file(two, 'anexo.pdf')]))), [put]: respond.json({ customFields: withFiles([file(two, 'anexo.pdf')]) }) });
    const element = await thread();
    await click(element, part(element, 'ticket-fields-edit'));
    const remove = rows(element, 'ticket-field-file-remove');
    expect(remove[0]?.getAttribute('aria-label')).toBe('Quitar factura.pdf');
    await click(element, remove[0] ?? null);
    await click(element, part(element, 'ticket-fields-save'));
    expect(puts(api)).toEqual([{ method: 'PUT', path: `/v1/me/tickets/${ids.a}/custom-fields`, body: { values: { invoice: [two] } } }]);
  });

  it('sends null when every file of an optional field is removed', async () => {
    const api = stubApi({ [route]: respond.json(view(withFiles([file(one, 'factura.pdf')]))), [put]: respond.json({ customFields: [] }) });
    const element = await thread();
    await click(element, part(element, 'ticket-fields-edit'));
    await click(element, part(element, 'ticket-field-file-remove'));
    await click(element, part(element, 'ticket-fields-save'));
    expect(puts(api)[0]?.body).toEqual({ values: { invoice: null } });
  });

  it('cannot empty a required field: the last file has no «Quitar», with a hint', async () => {
    stubApi({ [route]: respond.json(view(withFiles([file(one, 'factura.pdf')]), editable({ required: true }))) });
    const element = await thread();
    await click(element, part(element, 'ticket-fields-edit'));
    const remove = part(element, 'ticket-field-file-remove');
    expect(remove?.getAttribute('aria-disabled')).toBe('true');
    expect(text(root(element).querySelector('#tf-invoice-keep'))).toBe('Este dato es obligatorio: agrega otro archivo antes de quitar este.');
    expect(remove?.getAttribute('aria-describedby')).toBe('tf-invoice-keep');
    await click(element, remove);
    expect(rows(element, 'ticket-field-file')).toHaveLength(1);
  });

  it('refuses a file over the field maximum before uploading it, and waits for uploads before saving', async () => {
    const xhr = stubXhr({ hold: true });
    const api = stubApi({ [route]: respond.json(view(withFiles([file(one, 'a.pdf'), file(two, 'b.pdf')]), editable({ maxFiles: 3 }))), 'POST /v1/me/attachments': uploaded(three, 'c.pdf'), [put]: respond.json({ customFields: [] }) });
    const element = await thread();
    await click(element, part(element, 'ticket-fields-edit'));
    await choose(element, pdf('c.pdf'), pdf('d.pdf'));
    expect(text(root(element).querySelector('[part~="attachment-error"]'))).toBe('Este campo admite hasta 3 archivos.');
    await vi.waitFor(() => expect(xhr.pending).toHaveLength(1));
    await click(element, part(element, 'ticket-fields-save'));
    expect(puts(api)).toEqual([]);
    expect(text(root(element).querySelector('[role="alert"]'))).toBe('Espera a que terminen de subir los archivos, o quita los que no se adjuntaron.');
  });

  it('puts the refusal of the API beside the field and keeps what was chosen', async () => {
    stubXhr();
    stubApi({
      [route]: respond.json(view(withFiles([file(one, 'factura.pdf')]))),
      'POST /v1/me/attachments': uploaded(two, 'anexo.pdf'),
      [put]: respond.problem(422, 'CUSTOM_FIELD_INVALID', { customFieldErrors: [{ key: 'invoice', reason: 'TYPE' }] }),
    });
    const element = await thread();
    await click(element, part(element, 'ticket-fields-edit'));
    await choose(element, pdf('anexo.pdf'));
    await click(element, part(element, 'ticket-fields-save'));
    expect(text(root(element).querySelector('#tf-invoice-error'))).toBe('Revisa este dato.');
    expect(rows(element, 'attachment')).toHaveLength(1);
  });

  it('does not touch the files when another field changes, and offers no editor once the request is solved', async () => {
    const api = stubApi({ [route]: respond.json(view(withFiles([file(one, 'factura.pdf')]))), [put]: respond.json({ customFields: withFiles([file(one, 'factura.pdf')]) }) });
    const element = await thread();
    await click(element, part(element, 'ticket-fields-edit'));
    const seats = root(element).querySelector<HTMLInputElement>('#tf-seats') as HTMLInputElement;
    seats.value = '7';
    seats.dispatchEvent(new Event('input'));
    await click(element, part(element, 'ticket-fields-save'));
    expect(puts(api)[0]?.body).toEqual({ values: { seats: 7 } });
    document.body.replaceChildren();
    stubApi({ [route]: respond.json(view(withFiles([file(one, 'factura.pdf')]), editable(), 'SOLVED')) });
    const solved = await thread();
    expect(part(solved, 'ticket-fields-edit')).toBeNull();
    expect(rows(solved, 'ticket-field-file')).toHaveLength(1);
  });

  it('a full field disables the attach button and says it has the maximum, instead of «Hasta 0 archivos»', async () => {
    stubApi({ [route]: respond.json(view(withFiles([file(one, 'a.pdf'), file(two, 'b.pdf'), file(three, 'c.pdf')]), editable({ maxFiles: 3 }))) });
    const element = await thread();
    await click(element, part(element, 'ticket-fields-edit'));
    const attach = root(element).querySelector<HTMLButtonElement>('#tf-invoice-attach');
    expect(attach?.getAttribute('aria-disabled')).toBe('true');
    const input = root(element).querySelector<HTMLInputElement>('#tf-invoice-files') as HTMLInputElement;
    const opened = vi.spyOn(input, 'click');
    await click(element, attach);
    expect(opened).not.toHaveBeenCalled();
    expect(text(root(element).querySelector('[part~="attachments-hint"]'))).toBe('Este campo ya tiene el máximo de archivos.');
    await click(element, rows(element, 'ticket-field-file-remove')[0] ?? null); // room again
    expect(root(element).querySelector('#tf-invoice-attach')?.getAttribute('aria-disabled')).toBe('false');
    expect(text(root(element).querySelector('[part~="attachments-hint"]'))).toBe('Hasta 3 archivos');
  });

  it('keeps a stored file the API does not list (not downloadable yet): adding a file sends it too, and it counts against the maximum', async () => {
    stubXhr();
    const api = stubApi({
      [route]: respond.json(view([{ fieldId: invoiceField, key: 'invoice', type: 'FILE', fill: 'MANUAL', value: [one, two], files: [file(one, 'factura.pdf')] }])),
      'POST /v1/me/attachments': uploaded(three, 'c.pdf'),
      [put]: respond.json({ customFields: [] }),
    });
    const element = await thread();
    await click(element, part(element, 'ticket-fields-edit'));
    expect(rows(element, 'ticket-field-file')).toHaveLength(1);
    await choose(element, pdf('c.pdf'));
    await click(element, part(element, 'ticket-fields-save'));
    expect(puts(api)[0]?.body).toEqual({ values: { invoice: [one, two, three] } });
  });

  it('removing a listed file keeps the unlisted one', async () => {
    const api = stubApi({
      [route]: respond.json(view([{ fieldId: invoiceField, key: 'invoice', type: 'FILE', fill: 'MANUAL', value: [one, two], files: [file(one, 'factura.pdf')] }])),
      [put]: respond.json({ customFields: [] }),
    });
    const element = await thread();
    await click(element, part(element, 'ticket-fields-edit'));
    await click(element, part(element, 'ticket-field-file-remove'));
    await click(element, part(element, 'ticket-fields-save'));
    expect(puts(api)[0]?.body).toEqual({ values: { invoice: [two] } });
  });

  it('shows why a file could not be downloaded next to it', async () => {
    stubApi({ [route]: respond.json(view(withFiles([file(one, 'factura.pdf')]))) });
    const element = await thread();
    await click(element, rows(element, 'file-download')[0] ?? null);
    const failed = rows(element, 'file-error');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.closest('[part~="ticket-field-file"]')?.querySelector('[part~="file-download"]')?.textContent).toContain('factura.pdf');
    expect(text(failed[0])).not.toBe('');
  });
});

// The request is read again every 10 s while the page is visible: that must not end an upload the customer has under way.
describe('<tasuke-ticket-thread> FILE field editor while the request is refreshed', () => {
  it('keeps the editor, its drafts and an in-flight upload when a refresh of the same request arrives', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      const xhr = stubXhr({ hold: true });
      const api = stubApi({
        [route]: respond.json(view(withFiles([file(one, 'factura.pdf')]))),
        'POST /v1/me/attachments': uploaded(two, 'anexo.pdf'),
        [put]: respond.json({ customFields: [] }),
      });
      const element = await thread();
      await click(element, part(element, 'ticket-fields-edit'));
      await choose(element, pdf('anexo.pdf'));
      await vi.waitFor(() => expect(xhr.pending).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(10_000); // the poll reads the request again
      await settle(element);
      expect(api.calls.filter((call) => call.method === 'GET' && call.path === `/v1/tickets/${ids.a}`).length).toBeGreaterThan(1);
      expect(xhr.pending).toHaveLength(1); // not aborted
      expect(part(element, 'ticket-fields-save')).not.toBeNull(); // still editing
      await xhr.pending[0]?.release();
      await vi.waitFor(() => expect(text(root(element).querySelector('[part~="attachment-status"]'))).toBe('Listo'));
      await click(element, part(element, 'ticket-fields-save'));
      expect(puts(api)[0]?.body).toEqual({ values: { invoice: [one, two] } });
    } finally {
      vi.useRealTimers();
    }
  });
});
