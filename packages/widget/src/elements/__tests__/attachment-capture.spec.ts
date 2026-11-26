import { render } from 'lit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WidgetApi } from '../../api/widget-api.js';
import { translate } from '../../i18n/translate.js';
import { AttachmentDraft, renderAttachmentPicker } from '../attachment-draft.js';
import type { AttachmentDraftHost } from '../attachment-draft.js';
import '../new-ticket.js';
import type { TasukeNewTicket } from '../new-ticket.js';
import { SCREEN_CAPTURE_EVENT } from '../screen-capture.js';
import { ids, mount, recordEvents, respond, settle, shadow, stubApi, stubXhr, text } from './support.js';

const uploaded = respond.json({ id: ids.b, filename: 'captura.png', contentType: 'image/png', size: 9, scanStatus: 'NOT_SCANNED', expiredAt: null }, 201);
const named = (name: string) => Object.assign(new Error(name), { name });

/** The browser's screen sharing, faked down to the canvas: `getDisplayMedia` shares a stream unless the test answers otherwise, the frame is 9 bytes of PNG. */
function stubScreenSharing(answer?: () => Promise<MediaStream>) {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
  const ask = vi.fn(answer ?? (() => Promise.resolve(stream)));
  Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia: ask }, configurable: true });
  vi.stubGlobal(
    'ImageCapture',
    class {
      grabFrame = () => Promise.resolve({ width: 1280, height: 720, close: () => undefined });
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => undefined } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done: BlobCallback) => done(new Blob(['png-bytes'], { type: 'image/png' })));
  return { ask, track };
}

const captureButton = (root: ParentNode) => root.querySelector<HTMLButtonElement>('[part~="capture"]');
const rows = (element: TasukeNewTicket) => [...shadow(element).querySelectorAll('[part~="attachment"]')];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 26, 13, 5));
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('«Capturar pantalla» in the attachment picker (ADR-0122)', () => {
  it('is not offered where the browser cannot share the screen (phones)', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: {}, configurable: true });
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    expect(shadow(element).querySelector('[part~="attach"]')).not.toBeNull();
    expect(captureButton(shadow(element))).toBeNull();
  });

  it('adds one frame of the shared screen to the draft as a PNG named after the time, uploaded like any file, and hides the panel meanwhile', async () => {
    const { ask, track } = stubScreenSharing();
    stubXhr();
    const api = stubApi({ 'POST /v1/me/attachments': uploaded });
    const events = recordEvents(SCREEN_CAPTURE_EVENT) // a composer without a launcher: nobody stops it;
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    const capture = captureButton(shadow(element));
    expect(capture?.tagName).toBe('BUTTON');
    expect(text(capture)).toBe('Capturar pantalla');
    expect(capture?.getAttribute('aria-disabled')).toBe('false');
    capture?.click();
    await vi.waitFor(() => expect(text(rows(element)[0]?.querySelector('[part~="attachment-status"]'))).toBe('Listo'));
    expect(ask).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalled();
    expect(text(rows(element)[0]?.querySelector('[part~="attachment-name"]'))).toBe('captura-2026-11-26-1305.png');
    expect(api.calls.filter((call) => call.method === 'POST')).toEqual([{ method: 'POST', path: '/v1/me/attachments', body: { file: 'captura-2026-11-26-1305.png' } }]);
    expect(events.map((event) => (event.detail as { phase: string }).phase)).toEqual(['start', 'end']);
  });

  it('names the button and the file in English', async () => {
    stubScreenSharing();
    stubXhr();
    stubApi({ 'POST /v1/me/attachments': uploaded });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { lang: 'en' });
    expect(text(captureButton(shadow(element)))).toBe('Take screenshot');
    captureButton(shadow(element))?.click();
    await vi.waitFor(() => expect(rows(element)).toHaveLength(1));
    expect(text(rows(element)[0]?.querySelector('[part~="attachment-name"]'))).toBe('screenshot-2026-11-26-1305.png');
  });

  it('takes one capture at a time: the button is disabled while the browser asks', async () => {
    let share: (stream: MediaStream) => void = () => undefined;
    const { ask } = stubScreenSharing(() => new Promise<MediaStream>((resolve) => (share = resolve)));
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    captureButton(shadow(element))?.click();
    await settle(element);
    expect(captureButton(shadow(element))?.getAttribute('aria-disabled')).toBe('true');
    captureButton(shadow(element))?.click();
    expect(ask).toHaveBeenCalledOnce();
    share({ getTracks: () => [], getVideoTracks: () => [] } as unknown as MediaStream);
    await settle(element);
    expect(captureButton(shadow(element))?.getAttribute('aria-disabled')).toBe('false');
  });

  it('says nothing when the customer cancels the browser\'s prompt', async () => {
    stubScreenSharing(async () => Promise.reject(named('NotAllowedError')));
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    captureButton(shadow(element))?.click();
    await settle(element);
    expect(rows(element)).toEqual([]);
    expect(shadow(element).querySelector('[part~="capture-error"]')).toBeNull();
  });

  it('says politely when the screen could not be captured, until the next try', async () => {
    stubScreenSharing(async () => Promise.reject(named('NotReadableError')));
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    captureButton(shadow(element))?.click();
    await settle(element);
    const error = shadow(element).querySelector('[part~="capture-error"]');
    expect(error?.getAttribute('role')).toBe('status');
    expect(text(error)).toBe('No pudimos capturar la pantalla. Inténtalo de nuevo.');
    expect(rows(element)).toEqual([]);
  });

  it('keeps new captures out while the message is on its way', async () => {
    const { ask } = stubScreenSharing();
    const host: AttachmentDraftHost = {
      api: new WidgetApi({ apiUrl: 'https://desk.example.test', productKey: 'prod-1', getToken: () => 'customer-token' }),
      addController: () => undefined,
      removeController: () => undefined,
      requestUpdate: () => undefined,
      updateComplete: Promise.resolve(true),
    };
    const draft = new AttachmentDraft(host);
    const container = document.createElement('div');
    document.body.append(container);
    render(renderAttachmentPicker({ t: (key, params) => translate('es', key, params), language: 'es' }, draft, 'p', { locked: true }), container);
    expect(captureButton(container)?.getAttribute('aria-disabled')).toBe('true');
    captureButton(container)?.click();
    await Promise.resolve();
    expect(ask).not.toHaveBeenCalled();
  });
});
