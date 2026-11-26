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

// ADR-0123 §2–§3, §5: «Grabar pantalla» in the picker, «Incluir mi voz», the timer and «Detener», and the clip played back from the draft.

const uploaded = respond.json({ id: ids.b, filename: 'grabacion.webm', contentType: 'video/webm', size: 10, scanStatus: 'NOT_SCANNED', expiredAt: null }, 201);
const named = (name: string) => Object.assign(new Error(name), { name });

function aTrack(kind: 'video' | 'audio') {
  const listeners: Array<() => void> = [];
  return {
    kind,
    stop: vi.fn(),
    addEventListener: (type: string, listener: () => void) => void (type === 'ended' && listeners.push(listener)),
    removeEventListener: () => undefined,
    end: () => listeners.forEach((listener) => listener()),
  };
}
type Track = ReturnType<typeof aTrack>;
const streamOf = (...tracks: Track[]) =>
  ({ getTracks: () => tracks, getVideoTracks: () => tracks.filter((t) => t.kind === 'video'), getAudioTracks: () => tracks.filter((t) => t.kind === 'audio') }) as unknown as MediaStream;

class FakeRecorder {
  static created: FakeRecorder[] = [];
  static isTypeSupported = (type: string): boolean => ['video/webm;codecs=vp9', 'video/webm;codecs=vp9,opus'].includes(type);
  state = 'inactive';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(
    readonly stream: MediaStream,
    readonly options: MediaRecorderOptions,
  ) {
    FakeRecorder.created.push(this);
  }
  start(): void {
    this.state = 'recording';
  }
  stop(): void {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['clip-bytes']) });
    this.onstop?.();
  }
}

/** The browser's screen sharing and recorder, faked: the screen is shared and the microphone given unless the test answers otherwise. */
function stubRecording(answers: { display?: () => Promise<MediaStream>; voice?: () => Promise<MediaStream> } = {}) {
  FakeRecorder.created = [];
  const display = aTrack('video');
  const mic = aTrack('audio');
  const getDisplayMedia = vi.fn(answers.display ?? (() => Promise.resolve(streamOf(display))));
  const getUserMedia = vi.fn(answers.voice ?? (() => Promise.resolve(streamOf(mic))));
  Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia, getUserMedia }, configurable: true });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal(
    'MediaStream',
    class {
      constructor(readonly tracks: Track[]) {}
      getTracks = () => this.tracks;
    },
  );
  return { display, mic, getDisplayMedia, getUserMedia };
}

const part = (root: ParentNode, name: string) => root.querySelector<HTMLElement>(`[part~="${name}"]`);
const rows = (element: TasukeNewTicket) => [...shadow(element).querySelectorAll('[part~="attachment"]')];
const announcement = (root: ParentNode) => text(root.querySelector('.record-announcement'));

let urls: string[];
let revoked: string[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date(2026, 10, 26, 13, 5));
  urls = [];
  revoked = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:https://host.example.test/${urls.length + 1}`;
    urls.push(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => void revoked.push(url));
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

async function recording(attributes: Record<string, string> = {}) {
  const element = await mount<TasukeNewTicket>('tasuke-new-ticket', attributes);
  part(shadow(element), 'record')?.click();
  await settle(element);
  return element;
}

describe('«Grabar pantalla» in the attachment picker (ADR-0123)', () => {
  it('is not offered where the browser cannot record, even where it can take a screenshot', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia: vi.fn() }, configurable: true });
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    expect(part(shadow(element), 'capture')).not.toBeNull();
    expect(part(shadow(element), 'record')).toBeNull();
    expect(part(shadow(element), 'record-voice')).toBeNull();
  });

  it('offers the button next to «Capturar pantalla», with «Incluir mi voz» off', async () => {
    stubRecording();
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    const record = part(shadow(element), 'record');
    expect(record?.tagName).toBe('BUTTON');
    expect(text(record)).toBe('Grabar pantalla');
    expect(record?.getAttribute('aria-disabled')).toBe('false');
    expect(record?.closest('[part~="record-group"]')?.previousElementSibling?.getAttribute('part')).toContain('capture');
    const voice = part(shadow(element), 'record-voice');
    expect(voice?.tagName).toBe('BUTTON');
    expect(voice?.getAttribute('aria-pressed')).toBe('false');
    expect(text(voice)).toBe('Incluir mi voz');
  });

  it('records without hiding the panel, shows the time and «Detener» on the same button, and adds the clip to the draft like any file', async () => {
    const { display, getUserMedia } = stubRecording();
    stubXhr();
    const api = stubApi({ 'POST /v1/me/attachments': uploaded });
    const events = recordEvents(SCREEN_CAPTURE_EVENT);
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    const button = part(shadow(element), 'record');
    button?.click();
    await settle(element);
    expect(getUserMedia).not.toHaveBeenCalled();
    const stop = part(shadow(element), 'record-stop');
    expect(stop).toBe(button); // the same element: focus stays where the customer pressed
    expect(text(stop)).toBe('Detener');
    expect(part(shadow(element), 'record')).toBeNull();
    expect(text(part(shadow(element), 'record-timer'))).toBe('0:00 / 1:00');
    expect(part(shadow(element), 'capture')?.getAttribute('aria-disabled')).toBe('true');
    expect(part(shadow(element), 'record-voice')?.getAttribute('aria-disabled')).toBe('true');
    vi.advanceTimersByTime(12_000);
    await settle(element);
    expect(text(part(shadow(element), 'record-timer'))).toBe('0:12 / 1:00');
    stop?.click();
    await vi.waitFor(() => expect(text(rows(element)[0]?.querySelector('[part~="attachment-status"]'))).toBe('Listo'));
    expect(display.stop).toHaveBeenCalled();
    const name = rows(element)[0]?.querySelector('[part~="attachment-name"]');
    expect(text(name)).toBe('grabacion-2026-11-26-1305.webm');
    expect(name?.getAttribute('title')).toBe('grabacion-2026-11-26-1305.webm');
    expect(text(name?.querySelector('.name-end'))).toBe('-1305.webm'); // a long name loses its middle, never its time and extension
    expect(api.calls.filter((call) => call.method === 'POST')).toEqual([{ method: 'POST', path: '/v1/me/attachments', body: { file: 'grabacion-2026-11-26-1305.webm' } }]);
    expect(part(shadow(element), 'record')).toBe(button);
    expect(part(shadow(element), 'record-timer')).toBeNull();
    expect(events).toEqual([]); // the launcher keeps its panel: the customer needs «Detener»
  });

  it('announces the recording politely when it starts and every 15 seconds, not every second', async () => {
    stubRecording();
    stubApi({});
    const element = await recording();
    const root = shadow(element);
    expect(root.querySelector('.record-announcement')?.getAttribute('role')).toBe('status');
    expect(part(root, 'record-timer')?.getAttribute('role')).toBe('timer');
    expect(announcement(root)).toBe('Grabando la pantalla. Se detiene sola al llegar a 1:00.');
    vi.advanceTimersByTime(14_000);
    await settle(element);
    expect(announcement(root)).toBe('Grabando la pantalla. Se detiene sola al llegar a 1:00.');
    vi.advanceTimersByTime(1_000);
    await settle(element);
    expect(announcement(root)).toBe('Grabando: 0:15 de 1:00.');
  });

  it('stops by itself at one minute', async () => {
    stubRecording();
    stubXhr();
    stubApi({ 'POST /v1/me/attachments': uploaded });
    const element = await recording();
    vi.advanceTimersByTime(60_000);
    await vi.waitFor(() => expect(rows(element)).toHaveLength(1));
    expect(part(shadow(element), 'record-stop')).toBeNull();
    expect(announcement(shadow(element))).toBe('Grabación terminada.');
  });

  it('stops when the customer stops sharing from the browser', async () => {
    const { display } = stubRecording();
    stubXhr();
    stubApi({ 'POST /v1/me/attachments': uploaded });
    const element = await recording();
    display.end();
    await vi.waitFor(() => expect(rows(element)).toHaveLength(1));
  });

  it('names the button and the file in English', async () => {
    stubRecording();
    stubXhr();
    stubApi({ 'POST /v1/me/attachments': uploaded });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { lang: 'en' });
    expect(text(part(shadow(element), 'record'))).toBe('Record screen');
    expect(text(part(shadow(element), 'record-voice'))).toBe('Include my voice');
    part(shadow(element), 'record')?.click();
    await settle(element);
    expect(text(part(shadow(element), 'record-stop'))).toBe('Stop');
    part(shadow(element), 'record-stop')?.click();
    await vi.waitFor(() => expect(rows(element)).toHaveLength(1));
    expect(text(rows(element)[0]?.querySelector('[part~="attachment-name"]'))).toBe('recording-2026-11-26-1305.webm');
  });

  it('asks for the microphone only when «Incluir mi voz» is on', async () => {
    const { getUserMedia } = stubRecording();
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    part(shadow(element), 'record-voice')?.click();
    await settle(element);
    expect(part(shadow(element), 'record-voice')?.getAttribute('aria-pressed')).toBe('true');
    part(shadow(element), 'record')?.click();
    await settle(element);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(FakeRecorder.created[0]?.options.mimeType).toBe('video/webm;codecs=vp9,opus');
    expect(part(shadow(element), 'record-notice')).toBeNull();
  });

  it('records without the voice and says so politely when the microphone is refused', async () => {
    stubRecording({ voice: async () => Promise.reject(named('NotAllowedError')) });
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    part(shadow(element), 'record-voice')?.click();
    await settle(element);
    part(shadow(element), 'record')?.click();
    await settle(element);
    expect(part(shadow(element), 'record-stop')).not.toBeNull();
    const notice = part(shadow(element), 'record-notice');
    expect(notice?.getAttribute('role')).toBe('status');
    expect(text(notice)).toBe('No pudimos usar tu micrófono, así que grabamos sin tu voz.');
    expect(part(shadow(element), 'record-error')).toBeNull();
  });

  it("says nothing when the customer cancels the browser's prompt", async () => {
    stubRecording({ display: async () => Promise.reject(named('NotAllowedError')) });
    stubApi({});
    const element = await recording();
    expect(part(shadow(element), 'record-error')).toBeNull();
    expect(part(shadow(element), 'record')?.getAttribute('aria-disabled')).toBe('false');
    expect(rows(element)).toEqual([]);
  });

  it('says politely when the screen could not be recorded, until the next try', async () => {
    stubRecording({ display: async () => Promise.reject(named('NotReadableError')) });
    stubApi({});
    const element = await recording();
    const error = part(shadow(element), 'record-error');
    expect(error?.getAttribute('role')).toBe('status');
    expect(text(error)).toBe('No pudimos grabar la pantalla. Inténtalo de nuevo.');
  });

  it('takes no screenshot while recording, and records nothing while the browser asks for a screenshot', async () => {
    const { getDisplayMedia } = stubRecording();
    stubXhr();
    stubApi({ 'POST /v1/me/attachments': uploaded });
    const element = await recording();
    part(shadow(element), 'capture')?.click();
    await settle(element);
    expect(getDisplayMedia).toHaveBeenCalledOnce();
    part(shadow(element), 'record-stop')?.click();
    await settle(element);
    getDisplayMedia.mockImplementation(() => new Promise<MediaStream>(() => undefined)); // the screenshot's prompt stays open
    part(shadow(element), 'capture')?.click();
    await settle(element);
    expect(part(shadow(element), 'record')?.getAttribute('aria-disabled')).toBe('true');
    part(shadow(element), 'record')?.click();
    await settle(element);
    expect(getDisplayMedia).toHaveBeenCalledTimes(2);
  });

  it('keeps new recordings out while the message is on its way', async () => {
    const { getDisplayMedia } = stubRecording();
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
    expect(part(container, 'record')?.getAttribute('aria-disabled')).toBe('true');
    expect(part(container, 'record-voice')?.getAttribute('aria-disabled')).toBe('true');
    part(container, 'record-voice')?.click();
    expect(draft.withVoice).toBe(false);
    part(container, 'record')?.click();
    await Promise.resolve();
    expect(getDisplayMedia).not.toHaveBeenCalled();
  });

  it('stops the shared screen at once, and records and adds nothing, when the view leaves while the browser asks', async () => {
    let share: (stream: MediaStream) => void = () => undefined;
    const { display } = stubRecording({ display: () => new Promise<MediaStream>((resolve) => (share = resolve)) });
    stubXhr();
    const api = stubApi({ 'POST /v1/me/attachments': uploaded });
    const element = await recording();
    element.remove();
    share(streamOf(display));
    await settle(element);
    expect(display.stop).toHaveBeenCalled();
    expect(FakeRecorder.created).toEqual([]);
    expect(api.calls.filter((call) => call.method === 'POST')).toEqual([]);
  });

  it('stops the screen and the microphone at once when the view leaves while the browser asks for the voice', async () => {
    let give: (stream: MediaStream) => void = () => undefined;
    const { display, mic, getUserMedia } = stubRecording({ voice: () => new Promise<MediaStream>((resolve) => (give = resolve)) });
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    part(shadow(element), 'record-voice')?.click();
    await settle(element);
    part(shadow(element), 'record')?.click();
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    element.remove();
    give(streamOf(mic));
    await settle(element);
    expect(display.stop).toHaveBeenCalled();
    expect(mic.stop).toHaveBeenCalled();
    expect(FakeRecorder.created).toEqual([]);
  });

  it('plays the clip from the draft only when asked, and lets its address go when it is removed', async () => {
    stubRecording();
    stubXhr();
    stubApi({ 'POST /v1/me/attachments': uploaded });
    const element = await recording();
    part(shadow(element), 'record-stop')?.click();
    await vi.waitFor(() => expect(text(rows(element)[0]?.querySelector('[part~="attachment-status"]'))).toBe('Listo'));
    expect(shadow(element).querySelector('video')).toBeNull();
    const play = rows(element)[0]?.querySelector<HTMLButtonElement>('[part~="attachment-play"]');
    expect(play?.getAttribute('aria-label')).toBe('Reproducir grabacion-2026-11-26-1305.webm');
    expect(text(play)).toBe('Reproducir video');
    expect(play?.classList.contains('video-play')).toBe(true); // the same look as «Reproducir video» in the thread
    play?.click();
    await settle(element);
    const video = rows(element)[0]?.querySelector('video');
    expect(video?.getAttribute('part')).toBe('attachment-video');
    expect(video?.hasAttribute('controls')).toBe(true);
    expect(video?.hasAttribute('autoplay')).toBe(false);
    expect(video?.getAttribute('preload')).toBe('metadata');
    expect(video?.getAttribute('src')).toBe(urls[0]);
    expect(video?.getAttribute('aria-label')).toBe('grabacion-2026-11-26-1305.webm');
    rows(element)[0]?.querySelector<HTMLButtonElement>('[part~="attachment-remove"]')?.click();
    await settle(element);
    expect(revoked).toEqual([urls[0]]);
  });

  it('offers no player for a file that is not a video', async () => {
    stubRecording();
    stubXhr();
    stubApi({ 'POST /v1/me/attachments': uploaded });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    const input = shadow(element).querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['pdf'], 'factura.pdf', { type: 'application/pdf' })], configurable: true });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(rows(element)).toHaveLength(1));
    expect(rows(element)[0]?.querySelector('[part~="attachment-play"]')).toBeNull();
  });
});

describe('the toolbar of icon buttons in the attachment picker', () => {
  const tipOf = (button: Element | null | undefined) => text(button?.querySelector('.tip'));

  it('puts attach, capture and the record group with the microphone in one row of named icon buttons with tooltips', async () => {
    stubRecording();
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    const root = shadow(element);
    const toolbar = part(root, 'attachment-toolbar');
    expect([...(toolbar?.querySelectorAll(':scope > [part]') ?? [])].map((child) => child.getAttribute('part'))).toEqual(['attach', 'capture', 'record-group']);
    expect([...(part(root, 'record-group')?.children ?? [])].map((child) => child.getAttribute('part'))).toEqual(['record', 'record-voice']);
    const buttons = ['attach', 'capture', 'record', 'record-voice'].map((name) => part(root, name));
    expect(buttons.map((button) => text(button))).toEqual(['Adjuntar archivos', 'Capturar pantalla', 'Grabar pantalla', 'Incluir mi voz']);
    expect(buttons.map((button) => tipOf(button))).toEqual(['Adjuntar archivos', 'Capturar pantalla', 'Grabar pantalla', 'Incluir mi voz']);
    for (const button of buttons) {
      expect(button?.tagName).toBe('BUTTON');
      expect(button?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
    expect(buttons.map((button) => button?.dataset.tip)).toEqual(['start', 'center', 'center', 'end']); // the edge buttons keep their tooltip inside the panel
    const hint = part(root, 'attachments-hint');
    expect(part(root, 'attach')?.getAttribute('aria-describedby')).toBe(hint?.id);
    expect(toolbar?.contains(hint ?? null)).toBe(false);
  });

  it('keeps the tooltip of the last button inside the panel when the browser cannot record', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getDisplayMedia: vi.fn() }, configurable: true });
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    expect(part(shadow(element), 'capture')?.dataset.tip).toBe('end');
  });

  it('toggles «Incluir mi voz» with aria-pressed, and keeps it while recording', async () => {
    stubRecording();
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    const voice = part(shadow(element), 'record-voice');
    voice?.click();
    await settle(element);
    expect(voice?.getAttribute('aria-pressed')).toBe('true');
    voice?.click();
    await settle(element);
    expect(voice?.getAttribute('aria-pressed')).toBe('false');
    voice?.click();
    part(shadow(element), 'record')?.click();
    await settle(element);
    expect(voice?.getAttribute('aria-disabled')).toBe('true');
    voice?.click();
    await settle(element);
    expect(voice?.getAttribute('aria-pressed')).toBe('true');
  });

  it('turns the record button into «Detener» in place, with the timer right after the group in the same row', async () => {
    stubRecording();
    stubApi({});
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    const root = shadow(element);
    const button = part(root, 'record');
    button?.click();
    await settle(element);
    expect(part(root, 'record-stop')).toBe(button);
    expect(button?.classList.contains('recording')).toBe(true);
    expect(tipOf(button)).toBe('Detener');
    expect(button?.closest('[part~="record-group"]')).not.toBeNull();
    const timer = part(root, 'record-timer');
    expect(timer?.parentElement).toBe(part(root, 'attachment-toolbar'));
    expect(timer?.previousElementSibling?.getAttribute('part')).toBe('record-group');
    expect(timer?.getAttribute('role')).toBe('timer');
  });
});
