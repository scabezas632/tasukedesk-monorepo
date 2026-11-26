import { CUSTOMER_ATTACHMENT_RULES, customerAttachmentExtensionOf, TasukeApiError } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { ReactiveController, ReactiveControllerHost, TemplateResult } from 'lit';
import { errorKeyOf } from '../api/error-copy.js';
import type { WidgetApi } from '../api/widget-api.js';
import { formatBytes } from '../format/bytes.js';
import type { Locale, MessageKey } from '../i18n/messages.js';
import { canCaptureScreen, captureScreen, SCREEN_CAPTURE_EVENT, screenshotStamp } from './screen-capture.js';
import type { ScreenCaptureDetail } from './screen-capture.js';
import { canRecordScreen, formatClock, RECORDING_MAX_SECONDS, recordScreen } from './screen-recording.js';
import type { RecordingType, ScreenRecording } from './screen-recording.js';

/** One file the customer chose for the message they are writing (ADR-0111 §6). */
export interface DraftFile {
  /** Stable within the draft: ids of its rows and the target of «Quitar». */
  readonly key: number;
  /** PERSONAL DATA: shown to the customer who chose it, never sent anywhere but in the upload itself. */
  readonly name: string;
  readonly size: number;
  readonly state: 'uploading' | 'ready' | 'error';
  /** 0 to 100 while it uploads. */
  readonly progress: number;
  /** The pending upload's id once the API stored it. */
  readonly attachmentId?: string;
  readonly error?: MessageKey;
  /** A webm or mp4 the customer may play before sending it (ADR-0123 §2); its bytes stay in the page. */
  readonly playable?: true;
}

/** What a screen reader hears of a recording (ADR-0123): its start, every 15 seconds, its end; never every second. */
export type RecordingAnnouncement = { readonly key: 'attachments.recordStarted' | 'attachments.recordDone' } | { readonly key: 'attachments.recordElapsed'; readonly seconds: number };

/** How often the time recorded is read out. */
const ANNOUNCE_EVERY_SECONDS = 15;

/** The media types a draft plays back, and the extensions that name them. */
const PLAYABLE_TYPES = new Set(['video/webm', 'video/mp4']);
const PLAYABLE_EXTENSIONS = new Set(['webm', 'mp4', 'm4v']);
const isPlayableFile = (file: File): boolean => PLAYABLE_TYPES.has(file.type) || PLAYABLE_EXTENSIONS.has(customerAttachmentExtensionOf(file.name) ?? '');

/** What a draft needs of the element that holds it: the API of its connection, and an update when the list changes. */
export interface AttachmentDraftHost extends ReactiveControllerHost {
  readonly api: WidgetApi | undefined;
}

const RULES = CUSTOMER_ATTACHMENT_RULES;

/** The refusals of an upload that have copy next to the file; anything else is the widget's generic copy for the code. */
const UPLOAD_ERROR: Readonly<Record<string, MessageKey>> = {
  ATTACHMENT_TOO_LARGE: 'attachments.tooLarge',
  ATTACHMENT_TYPE_NOT_ALLOWED: 'attachments.typeNotAllowed',
  TOO_MANY_ATTACHMENTS: 'attachments.pendingLimit',
  ATTACHMENT_REJECTED: 'attachments.rejected',
  ATTACHMENT_SCAN_UNAVAILABLE: 'attachments.scanUnavailable',
  INVALID_ATTACHMENT: 'attachments.invalid',
};

/** The `accept` of the picker: a help for the file dialog only, the API decides (ADR-0111 §6). */
export const ACCEPT = RULES.extensions.map((extension) => `.${extension}`).join(',');

/**
 * The files of a message being written (ADR-0111 §6): each chosen file is checked against the API's default limits and types before anything is sent (a file too
 * large, one too many, the message too large together, a type off the list), then uploaded on its own with its progress, and kept with its pending upload's id
 * until the message is sent. A refused file stays in the list with its reason until the customer removes it; removing one that is uploading cancels it, and
 * removing one already uploaded only leaves it out of the message (the API's cleanup deletes it a day later).
 */
export class AttachmentDraft implements ReactiveController {
  private entries: DraftFile[] = [];
  private readonly uploads = new Map<number, AbortController>();
  private next = 0;
  private capturingNow = false;
  private captureFailed = false;
  /** A recording (ADR-0123): `asking` while the browser asks for the screen and the voice, then the time recorded and how to stop it. */
  private recordingNow: { readonly phase: 'asking' } | { readonly phase: 'recording'; readonly seconds: number; readonly session: ScreenRecording } | undefined;
  private recordFailed = false;
  private voiceDenied = false;
  private voiceOn = false;
  private recordAnnounced: RecordingAnnouncement | undefined;
  /** Aborted when the view leaves during a recording or its prompts: a stream given afterwards is stopped at once, and the clip it gives is dropped. */
  private recordAbandon: AbortController | undefined;
  /** The bytes of the playable files, kept in the page until they leave the draft, and the addresses of those the customer played. */
  private readonly sources = new Map<number, File>();
  private previews = new Map<number, string>();

  constructor(private readonly host: AttachmentDraftHost) {
    host.addController(this);
  }

  hostConnected(): void {}

  /** A view that leaves the page takes its uploads with it. */
  hostDisconnected(): void {
    this.recordAbandon?.abort();
    if (this.recordingNow?.phase === 'recording') this.recordingNow.session.stop();
    this.clear();
  }

  get files(): readonly DraftFile[] {
    return this.entries;
  }

  /** Sending waits: a file still uploads, or one was refused and is still in the list. */
  get busy(): boolean {
    return this.entries.some((file) => file.state !== 'ready');
  }

  /** The pending uploads the message carries, in the order they were chosen. */
  get attachmentIds(): string[] {
    return this.entries.flatMap((file) => (file.state === 'ready' && file.attachmentId !== undefined ? [file.attachmentId] : []));
  }

  /** A screenshot is being taken (ADR-0122): the browser asks, or the frame is on its way. */
  get capturing(): boolean {
    return this.capturingNow;
  }

  /** Why the last screenshot could not be taken; a cancelled prompt says nothing, and the next try clears it. */
  get captureError(): MessageKey | undefined {
    return this.captureFailed ? 'attachments.captureFailed' : undefined;
  }

  /**
   * Takes one screenshot (ADR-0122) and adds it like a chosen file. `from` fires the internal `SCREEN_CAPTURE_EVENT` around the frame, so the launcher hides its panel;
   * `name` gives the file its name for the moment it was taken. One at a time.
   */
  async capture(from: EventTarget, name: (at: Date) => string): Promise<void> {
    if (this.capturingNow || this.recordingNow !== undefined) return;
    this.capturingNow = true;
    this.captureFailed = false;
    this.host.requestUpdate();
    const announce = (detail: ScreenCaptureDetail): void =>
      void from.dispatchEvent(new CustomEvent<ScreenCaptureDetail>(SCREEN_CAPTURE_EVENT, { detail, bubbles: true, composed: true }));
    try {
      const result = await captureScreen({ name, announce });
      if (result.kind === 'captured') this.add([result.file]);
      this.captureFailed = result.kind === 'failed';
    } finally {
      this.capturingNow = false;
      this.host.requestUpdate();
    }
  }

  /** A recording is on its way (ADR-0123): `asking` while the browser asks, `recording` until it stops; `undefined` otherwise. */
  get recording(): 'asking' | 'recording' | undefined {
    return this.recordingNow?.phase;
  }

  /** The whole seconds recorded so far. */
  get recordedSeconds(): number {
    return this.recordingNow?.phase === 'recording' ? this.recordingNow.seconds : 0;
  }

  /** «Incluir mi voz» (ADR-0123 §3): off until the customer turns it on; kept for the next recording. */
  get withVoice(): boolean {
    return this.voiceOn;
  }

  set withVoice(on: boolean) {
    this.voiceOn = on;
    this.host.requestUpdate();
  }

  /** Why the last recording could not be made; a cancelled prompt says nothing, and the next try clears it. */
  get recordError(): MessageKey | undefined {
    return this.recordFailed ? 'attachments.recordFailed' : undefined;
  }

  /** The voice was asked for but the microphone could not be used: the recording went on without it. */
  get recordNotice(): MessageKey | undefined {
    return this.voiceDenied ? 'attachments.recordVoiceDenied' : undefined;
  }

  get recordAnnouncement(): RecordingAnnouncement | undefined {
    return this.recordAnnounced;
  }

  /**
   * Records the screen (ADR-0123) and adds the clip like a chosen file once it stops: by `stopRecording`, at one minute, or when the customer stops sharing in the
   * browser. Nothing is hidden meanwhile, and nothing is uploaded until it stops. One at a time, never during a screenshot.
   */
  async record(name: (at: Date, extension: RecordingType['extension']) => string): Promise<void> {
    if (this.capturingNow || this.recordingNow !== undefined) return;
    this.recordingNow = { phase: 'asking' };
    this.recordFailed = false;
    this.voiceDenied = false;
    const abandon = (this.recordAbandon = new AbortController());
    this.recordAnnounced = undefined;
    this.host.requestUpdate();
    try {
      const started = await recordScreen({ withVoice: this.voiceOn, name, onTick: (seconds) => this.tick(seconds), signal: abandon.signal });
      if (abandon.signal.aborted) {
        if (started.kind === 'recording') started.recording.stop(); // never left running without its view
        return;
      }
      if (started.kind !== 'recording') {
        this.recordFailed = started.kind === 'failed';
        return;
      }
      this.voiceDenied = started.voice === 'denied';
      this.recordingNow = { phase: 'recording', seconds: 0, session: started.recording };
      this.recordAnnounced = { key: 'attachments.recordStarted' };
      this.host.requestUpdate();
      const result = await started.recording.done;
      if (abandon.signal.aborted) return;
      this.recordAnnounced = { key: 'attachments.recordDone' };
      if (result.kind === 'recorded') this.add([result.file]);
      this.recordFailed = result.kind === 'failed';
    } finally {
      this.recordingNow = undefined;
      if (this.recordAbandon === abandon) this.recordAbandon = undefined;
      this.host.requestUpdate();
    }
  }

  /** «Detener»: the clip recorded so far joins the draft. */
  stopRecording(): void {
    if (this.recordingNow?.phase === 'recording') this.recordingNow.session.stop();
  }

  private tick(seconds: number): void {
    const now = this.recordingNow;
    if (now?.phase !== 'recording') return;
    this.recordingNow = { ...now, seconds };
    if (seconds > 0 && seconds < RECORDING_MAX_SECONDS && seconds % ANNOUNCE_EVERY_SECONDS === 0) this.recordAnnounced = { key: 'attachments.recordElapsed', seconds };
    this.host.requestUpdate();
  }

  /** The address of a playable file the customer asked to play; made once, let go when the file leaves the draft. */
  previewOf(key: number): string | undefined {
    return this.previews.get(key);
  }

  play(key: number): void {
    const file = this.sources.get(key);
    if (file === undefined || this.previews.has(key)) return;
    this.previews = new Map([...this.previews, [key, URL.createObjectURL(file)]]);
    this.host.requestUpdate();
  }

  add(chosen: Iterable<File>): void {
    for (const file of chosen) {
      const key = (this.next += 1);
      const error = this.refusalOf(file);
      if (error !== undefined) {
        this.entries = [...this.entries, { key, name: file.name, size: file.size, state: 'error', progress: 0, error }];
        continue;
      }
      const playable = isPlayableFile(file);
      if (playable) this.sources.set(key, file);
      this.entries = [...this.entries, { key, name: file.name, size: file.size, state: 'uploading', progress: 0, ...(playable ? { playable: true as const } : {}) }];
      void this.upload(key, file);
    }
    this.host.requestUpdate();
  }

  remove(key: number): void {
    this.uploads.get(key)?.abort();
    this.uploads.delete(key);
    this.entries = this.entries.filter((file) => file.key !== key);
    this.release();
    this.host.requestUpdate();
  }

  /**
   * Forgets the files a message just carried (`attachmentIds`, as it was sent). A file chosen or still uploading meanwhile stays: it belongs to the next
   * message, not to the one that left without it.
   */
  forget(attachmentIds: readonly string[]): void {
    this.entries = this.entries.filter((file) => file.attachmentId === undefined || !attachmentIds.includes(file.attachmentId));
    this.release();
    this.host.requestUpdate();
  }

  /** Forgets every file (a view left, or another request named): an upload on its way is cancelled. */
  clear(): void {
    for (const upload of this.uploads.values()) upload.abort();
    this.uploads.clear();
    this.entries = [];
    this.release();
    this.host.requestUpdate();
  }

  /** Lets go of the bytes and addresses of the files no longer in the draft. */
  private release(): void {
    const kept = new Set(this.entries.map((file) => file.key));
    for (const key of [...this.sources.keys()]) if (!kept.has(key)) this.sources.delete(key);
    for (const [key, url] of this.previews) if (!kept.has(key)) URL.revokeObjectURL(url);
    this.previews = new Map([...this.previews].filter(([key]) => kept.has(key)));
  }

  /** What the widget refuses at once, before uploading anything (ADR-0111 §6); the files already refused do not count. */
  private refusalOf(file: File): MessageKey | undefined {
    // A name without an extension claims no type: the API reads it from the content, so the widget lets it through (only the API decides, ADR-0111 §6).
    const extension = customerAttachmentExtensionOf(file.name);
    if (extension !== undefined && !(RULES.extensions as readonly string[]).includes(extension)) return 'attachments.typeNotAllowed';
    if (file.size > RULES.maxFileBytes) return 'attachments.tooLarge';
    const kept = this.entries.filter((entry) => entry.state !== 'error');
    if (kept.length >= RULES.maxFilesPerMessage) return 'attachments.tooMany';
    if (kept.reduce((total, entry) => total + entry.size, file.size) > RULES.maxMessageBytes) return 'attachments.totalTooLarge';
    return undefined;
  }

  private async upload(key: number, file: File): Promise<void> {
    const api = this.host.api;
    if (api === undefined) {
      this.change(key, { state: 'error', error: 'errors.CONFIG' });
      return;
    }
    const controller = new AbortController();
    this.uploads.set(key, controller);
    try {
      const uploaded = await api.uploadAttachment(file, (fraction) => this.change(key, { progress: Math.round(fraction * 100) }), controller.signal);
      this.change(key, { state: 'ready', progress: 100, attachmentId: uploaded.id });
    } catch (error) {
      if (controller.signal.aborted) return; // removed by the customer: nothing to say
      this.change(key, { state: 'error', error: error instanceof TasukeApiError ? (UPLOAD_ERROR[error.code] ?? errorKeyOf(error)) : errorKeyOf(error) });
    } finally {
      this.uploads.delete(key);
    }
  }

  private change(key: number, update: Partial<Omit<DraftFile, 'key' | 'name' | 'size'>>): void {
    if (!this.entries.some((file) => file.key === key)) return;
    this.entries = this.entries.map((file) => (file.key === key ? { ...file, ...update } : file));
    this.host.requestUpdate();
  }
}

/** What the picker needs of the element that draws it: its copy and its language. */
export interface AttachmentPickerHost {
  t(key: MessageKey, params?: Readonly<Record<string, string>>): string;
  readonly language: Locale;
}

/** The limits the hint under the picker states, as the customer reads them. */
const limitsOf = (language: Locale): Readonly<Record<string, string>> => ({
  count: String(RULES.maxFilesPerMessage),
  size: formatBytes(RULES.maxFileBytes, language),
  total: formatBytes(RULES.maxMessageBytes, language),
});

/** The copy of a refusal, with the limit it names. */
const errorText = (host: AttachmentPickerHost, key: MessageKey): string => host.t(key, limitsOf(host.language));

/**
 * The picker and the list of a draft (ADR-0111 §6), drawn in the shadow root of the view that holds it (`prefix` keeps its ids apart): a labelled «Adjuntar
 * archivos» button that opens the file dialog, a hint with the limits, and one row per file with its name, size, progress (`role="progressbar"`), a status read
 * out politely (uploading, ready, error), its error tied to the file by `aria-describedby`, and «Quitar» naming it. Parts: `attachments`, `attach`,
 * `attachments-hint`, `attachment-list`, `attachment`, `attachment-name`, `attachment-size`, `attachment-progress`, `attachment-status`, `attachment-error`,
 * `attachment-remove`. `locked` (while the message is on its way) keeps new files out: they would miss the message that is leaving.
 *
 * Where the browser can share the screen (not on phones), a «Capturar pantalla» button (part `capture`) next to it adds one frame of what the customer
 * shares as a PNG (ADR-0122); it is disabled while `locked` and while a capture is in progress, and a failure other than a cancelled prompt is read out
 * politely under the hint (part `capture-error`).
 *
 * Where the browser can also record it (ADR-0123), a «Grabar pantalla» button (part `record`) follows, with an «Incluir mi voz» switch (part `record-voice`,
 * off). While it records the same button reads «Detener» (part `record-stop`, so focus stays on it) next to the time recorded (part `record-timer`,
 * `role="timer"`: read out only at the start, every 15 seconds and at the end, through a hidden polite status); the panel is not hidden. A failure other
 * than a cancelled prompt is read out under the hint (part `record-error`), and so is a refused microphone (part `record-notice`). A clip joins the list
 * like a chosen file; a webm or mp4 of the list offers «Reproducir video» (part `attachment-play`), which plays it from the page in a
 * `<video controls>` (part `attachment-video`). Screenshot and recording wait for each other, and new ones wait while `locked`.
 */
export function renderAttachmentPicker(host: AttachmentPickerHost, draft: AttachmentDraft, prefix: string, options: { readonly locked?: boolean } = {}): TemplateResult {
  const locked = options.locked === true;
  const inputId = `${prefix}-files`;
  const hintId = `${prefix}-files-hint`;
  const open = (event: Event): void => {
    if (locked) return;
    const root = (event.currentTarget as HTMLElement).getRootNode() as ParentNode;
    root.querySelector<HTMLInputElement>(`#${inputId}`)?.click();
  };
  const capturing = draft.capturing;
  const recording = draft.recording;
  const capture = (event: Event): void => {
    if (locked || capturing || recording !== undefined) return;
    void draft.capture(event.currentTarget as HTMLElement, (at) => host.t('attachments.captureFile', { stamp: screenshotStamp(at) }));
  };
  const chosen = (event: Event): void => {
    const input = event.target as HTMLInputElement;
    draft.add([...(input.files ?? [])]);
    input.value = ''; // the same file may be chosen again after it was removed
  };
  return html`<div class="attachments" part="attachments">
    <input id=${inputId} type="file" multiple hidden accept=${ACCEPT} ?disabled=${locked} @change=${chosen} />
    <div class="attach-actions">
      <button type="button" class="secondary attach" part="attach" aria-describedby=${hintId} aria-disabled=${locked ? 'true' : 'false'} @click=${open}>${host.t('attachments.attach')}</button>
      ${canCaptureScreen()
        ? html`<button
            type="button"
            class="secondary capture"
            part="capture"
            aria-disabled=${locked || capturing || recording !== undefined ? 'true' : 'false'}
            aria-busy=${capturing ? 'true' : nothing}
            @click=${capture}
          >${host.t('attachments.capture')}</button>`
        : nothing}
      ${canRecordScreen() ? renderRecorder(host, draft, prefix, locked) : nothing}
    </div>
    <p class="hint" id=${hintId} part="attachments-hint">${host.t('attachments.hint', limitsOf(host.language))}</p>
    ${draft.captureError === undefined ? nothing : html`<p class="field-error capture-error" part="capture-error" role="status">${host.t(draft.captureError)}</p>`}
    ${draft.recordError === undefined ? nothing : html`<p class="field-error record-error" part="record-error" role="status">${host.t(draft.recordError)}</p>`}
    ${draft.recordNotice === undefined ? nothing : html`<p class="hint record-notice" part="record-notice" role="status">${host.t(draft.recordNotice)}</p>`}
    ${draft.files.length === 0
      ? nothing
      : html`<ul class="attachment-list" part="attachment-list" aria-label=${host.t('attachments.list')}>
          ${draft.files.map((file) => renderRow(host, draft, file, prefix))}
        </ul>`}
  </div>`;
}

const MAX_CLOCK = formatClock(RECORDING_MAX_SECONDS);

/** «Grabar pantalla» / «Detener» (one button, so focus stays on it), the time recorded and «Incluir mi voz» (ADR-0123 §2–§3). */
function renderRecorder(host: AttachmentPickerHost, draft: AttachmentDraft, prefix: string, locked: boolean): TemplateResult {
  const phase = draft.recording;
  const active = phase === 'recording';
  const blocked = !active && (locked || draft.capturing || phase === 'asking');
  const press = (): void => {
    if (active) {
      draft.stopRecording();
      return;
    }
    if (blocked) return;
    void draft.record((at, extension) => host.t('attachments.recordFile', { stamp: screenshotStamp(at), extension }));
  };
  const elapsed = formatClock(draft.recordedSeconds);
  const announced = draft.recordAnnouncement;
  const announcement =
    announced === undefined
      ? ''
      : announced.key === 'attachments.recordElapsed'
        ? host.t(announced.key, { elapsed: formatClock(announced.seconds), max: MAX_CLOCK })
        : host.t(announced.key, { max: MAX_CLOCK });
  const voiceId = `${prefix}-record-voice`;
  return html`<button
      type="button"
      class="secondary record ${active ? 'recording' : ''}"
      part=${active ? 'record-stop' : 'record'}
      aria-disabled=${blocked ? 'true' : 'false'}
      aria-busy=${phase === 'asking' ? 'true' : nothing}
      @click=${press}
    >${active ? host.t('attachments.recordStop') : host.t('attachments.record')}</button>
    ${active
      ? html`<span class="record-timer" part="record-timer" role="timer" aria-label=${host.t('attachments.recordTimerLabel', { elapsed, max: MAX_CLOCK })}
          >${host.t('attachments.recordTimer', { elapsed, max: MAX_CLOCK })}</span
        >`
      : nothing}
    <label class="record-voice" for=${voiceId}
      ><input
        id=${voiceId}
        type="checkbox"
        role="switch"
        part="record-voice"
        .checked=${draft.withVoice}
        ?disabled=${locked || phase !== undefined}
        @change=${(event: Event) => (draft.withVoice = (event.target as HTMLInputElement).checked)}
      />${host.t('attachments.recordVoice')}</label
    >
    <span class="visually-hidden record-announcement" role="status">${announcement}</span>`;
}

function renderRow(host: AttachmentPickerHost, draft: AttachmentDraft, file: DraftFile, prefix: string): TemplateResult {
  const remove = (): void => draft.remove(file.key);
  const preview = file.playable === true && file.state !== 'error' ? draft.previewOf(file.key) : undefined;
  const errorId = `${prefix}-file-${file.key}-error`;
  const status = file.state === 'uploading' ? host.t('attachments.uploading') : file.state === 'ready' ? host.t('attachments.ready') : host.t('attachments.failed');
  return html`<li class="attachment ${file.state}" part="attachment">
    <span class="attachment-name" part="attachment-name">${file.name}</span>
    <span class="attachment-size" part="attachment-size">${formatBytes(file.size, host.language)}</span>
    <span class="attachment-status" part="attachment-status" aria-live="polite">${status}</span>
    ${file.state === 'uploading'
      ? html`<div
          class="attachment-progress"
          part="attachment-progress"
          role="progressbar"
          aria-label=${host.t('attachments.uploadingName', { name: file.name })}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow=${file.progress}
        ><span style="width: ${file.progress}%"></span></div>`
      : nothing}
    ${file.error === undefined ? nothing : html`<p class="field-error attachment-error" id=${errorId} part="attachment-error">${errorText(host, file.error)}</p>`}
    ${file.playable !== true || file.state === 'error'
      ? nothing
      : preview === undefined
        ? html`<button type="button" class="attachment-play" part="attachment-play" aria-label=${host.t('attachments.playName', { name: file.name })} @click=${() => draft.play(file.key)}>
            ${host.t('attachments.play')}
          </button>`
        : html`<video class="attachment-video" part="attachment-video" controls preload="metadata" src=${preview} aria-label=${file.name}></video>`}
    <button
      type="button"
      class="attachment-remove"
      part="attachment-remove"
      aria-label=${host.t('attachments.remove', { name: file.name })}
      aria-describedby=${file.error === undefined ? nothing : errorId}
      @click=${remove}
    >${host.t('attachments.removeShort')}</button>
  </li>`;
}

/** The look of the picker and its list, with the design tokens of the theme (ADR-0107: B′). */
export const attachmentStyles = css`
  .attachments {
    display: grid;
    gap: var(--_space-2);
  }
  .attach-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-2);
  }
  .capture-error,
  .record-error,
  .record-notice {
    margin: 0;
  }
  .record-timer {
    align-self: center;
    font-variant-numeric: tabular-nums;
    color: var(--_muted);
    font-size: 0.875rem;
  }
  .record-voice {
    display: inline-flex;
    align-items: center;
    gap: var(--_space-1);
    min-height: var(--_tap);
    font-size: 0.875rem;
  }
  .attachment-play {
    justify-self: start;
    min-height: var(--_tap);
    padding: 0 var(--_space-2);
    border: 0;
    border-radius: var(--_radius-sm);
    background: none;
    color: var(--_accent);
    font: inherit;
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
  }
  .attachment-play:hover {
    background: var(--_hover);
  }
  .attachment-play,
  .attachment-video {
    grid-column: 1 / -1;
  }
  .attachment-video {
    width: 100%;
    max-height: 16rem;
    border-radius: var(--_radius-sm);
    background: var(--_sunken);
  }
  .attachment-list {
    display: grid;
    gap: var(--_space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .attachment {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    column-gap: var(--_space-2);
    row-gap: var(--_space-1);
    padding: var(--_space-2) var(--_space-3);
    border: 1px solid var(--_line);
    border-radius: var(--_radius-control);
    background: var(--_sunken);
  }
  .attachment.error {
    border-color: var(--_danger);
  }
  .attachment-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
  }
  .attachment-size,
  .attachment-status {
    color: var(--_muted);
    font-size: 0.8125rem;
  }
  .attachment-progress,
  .attachment-error {
    grid-column: 1 / -1;
  }
  .attachment-progress {
    height: 0.25rem;
    overflow: hidden;
    border-radius: var(--_radius-sm);
    background: var(--_line);
  }
  .attachment-progress > span {
    display: block;
    height: 100%;
    background: var(--_accent);
    transition: width 120ms var(--_ease);
  }
  .attachment-error {
    margin: 0;
  }
  .attachment-remove {
    grid-row: 1;
    grid-column: 3;
    min-height: var(--_tap);
    padding: 0 var(--_space-2);
    border: 0;
    border-radius: var(--_radius-sm);
    background: none;
    color: var(--_accent);
    font: inherit;
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
  }
  .attachment-remove:hover {
    background: var(--_hover);
  }
  .attachment-status {
    grid-row: 1;
    grid-column: 2;
  }
  .attachment-size {
    grid-column: 1;
  }
`;
