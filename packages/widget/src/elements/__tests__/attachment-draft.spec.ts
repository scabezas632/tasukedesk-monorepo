import { afterEach, describe, expect, it, vi } from 'vitest';
import { WidgetApi } from '../../api/widget-api.js';
import { AttachmentDraft } from '../attachment-draft.js';
import type { AttachmentDraftHost } from '../attachment-draft.js';
import { respond, stubApi, stubXhr } from './support.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const FILE_A = '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e01';
const FILE_B = '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e02';
const uploaded = (id: string) => respond.json({ id, filename: 'a.pdf', contentType: 'application/pdf', size: 3, scanStatus: 'NOT_SCANNED', expiredAt: null }, 201);
const pdf = (name: string) => new File(['%PD'], name, { type: 'application/pdf' });
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A draft held by a bare host: what the views do with it, without drawing anything. */
function aDraft() {
  const controllers: Array<{ hostDisconnected?: () => void }> = [];
  const host: AttachmentDraftHost = {
    api: new WidgetApi({ apiUrl: 'https://desk.example.test', productKey: 'prod-1', getToken: () => 'customer-token' }),
    addController: (controller) => void controllers.push(controller),
    removeController: () => undefined,
    requestUpdate: () => undefined,
    updateComplete: Promise.resolve(true),
  };
  const draft = new AttachmentDraft(host);
  return { draft, disconnect: () => controllers.forEach((controller) => controller.hostDisconnected?.()) };
}

describe('AttachmentDraft (ADR-0111 §6)', () => {
  it('cancels an upload removed while it is on its way, and says nothing about it', async () => {
    const xhr = stubXhr({ hold: true });
    stubApi({ 'POST /v1/me/attachments': uploaded(FILE_A) });
    const { draft } = aDraft();
    draft.add([pdf('a.pdf')]);
    await vi.waitFor(() => expect(xhr.pending).toHaveLength(1)); // the token is read first
    const request = xhr.pending[0];
    draft.remove(draft.files[0]?.key ?? -1);
    await settled();
    expect(request?.aborted).toBe(true);
    expect(draft.files).toEqual([]);
    expect(draft.busy).toBe(false);
  });

  it('cancels every upload on its way when its view leaves the page', async () => {
    const xhr = stubXhr({ hold: true });
    stubApi({ 'POST /v1/me/attachments': uploaded(FILE_A) });
    const { draft, disconnect } = aDraft();
    draft.add([pdf('a.pdf'), pdf('b.pdf')]);
    await vi.waitFor(() => expect(xhr.pending).toHaveLength(2));
    const requests = [...xhr.pending];
    disconnect();
    await settled();
    expect(requests.map((request) => request.aborted)).toEqual([true, true]);
    expect(draft.files).toEqual([]);
  });

  it('forgets only the files a message carried: one chosen while it was sent stays', async () => {
    stubXhr();
    stubApi({ 'POST /v1/me/attachments': [uploaded(FILE_A), uploaded(FILE_B)] });
    const { draft } = aDraft();
    draft.add([pdf('a.pdf')]);
    await vi.waitFor(() => expect(draft.attachmentIds).toEqual([FILE_A]));
    const sent = draft.attachmentIds;
    draft.add([pdf('b.pdf')]); // while the message is on its way
    await vi.waitFor(() => expect(draft.attachmentIds).toEqual([FILE_A, FILE_B]));
    draft.forget(sent);
    expect(draft.files.map((file) => file.name)).toEqual(['b.pdf']);
    expect(draft.attachmentIds).toEqual([FILE_B]);
  });

  it('says of an Excel workbook with macros that it is the macros, apart from a type nobody takes (ADR-0180)', async () => {
    stubXhr();
    stubApi({ 'POST /v1/me/attachments': [respond.problem(415, 'ATTACHMENT_TYPE_NOT_ALLOWED', { field: 'file', reason: 'MACROS' }), respond.problem(415, 'ATTACHMENT_TYPE_NOT_ALLOWED')] });
    const { draft } = aDraft();
    draft.add([pdf('ventas')]);
    await vi.waitFor(() => expect(draft.files[0]?.error).toBe('attachments.withMacros'));
    draft.add([pdf('otro')]);
    await vi.waitFor(() => expect(draft.files[1]?.error).toBe('attachments.typeNotAllowed'));
  });

  it('leaves a name without an extension to the API, which reads the type from the content', async () => {
    stubXhr();
    const api = stubApi({ 'POST /v1/me/attachments': uploaded(FILE_A) });
    const { draft } = aDraft();
    draft.add([pdf('captura'), pdf('informe.'), pdf('programa.exe')]);
    await vi.waitFor(() => expect(draft.files.filter((file) => file.state === 'ready')).toHaveLength(2));
    expect(api.calls.filter((call) => call.method === 'POST')).toHaveLength(2);
    expect(draft.files.find((file) => file.name === 'programa.exe')?.error).toBe('attachments.typeNotAllowed');
  });
});
