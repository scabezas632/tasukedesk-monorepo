import { CUSTOMER_ATTACHMENT_RULES, customerAttachmentExtensionOf, TasukeApiError } from '@tasuke/sdk';
import type { CustomerAttachmentRules } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { ReactiveController, ReactiveControllerHost, TemplateResult } from 'lit';
import { errorKeyOf } from '../api/error-copy.js';
import type { WidgetApi } from '../api/widget-api.js';
import { formatBytes } from '../format/bytes.js';
import { formatClock } from '../format/clock.js';
import type { Locale, MessageKey } from '../i18n/messages.js';
import { extensionsOfCategories } from './file-field.js';
import { camera, microphone, microphoneOff, paperclip, record, stop } from './icons.js';
import { ownStyles } from './own-styles.js';
import { canCaptureScreen, captureScreen, SCREEN_CAPTURE_EVENT, screenshotStamp } from './screen-capture.js';
import type { ScreenCaptureDetail } from './screen-capture.js';
import { canRecordScreen, RECORDING_MAX_SECONDS, recordScreen } from './screen-recording.js';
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
  /** The antivirus has not answered about it yet (ADR-0194): it is sent all the same. */
  readonly checking?: true;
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

/** What the installation takes from a customer (ADR-0162 §3); the default rules until the API says, and with an API that does not. */
type AttachmentRules = Readonly<Omit<CustomerAttachmentRules, 'extensions'>> & { readonly extensions: readonly string[] };

/** The refusals of an upload that have copy next to the file; anything else is the widget's generic copy for the code. */
const UPLOAD_ERROR: Readonly<Record<string, MessageKey>> = {
  ATTACHMENT_TOO_LARGE: 'attachments.tooLarge',
  ATTACHMENT_TYPE_NOT_ALLOWED: 'attachments.typeNotAllowed',
  TOO_MANY_ATTACHMENTS: 'attachments.pendingLimit',
  ATTACHMENT_REJECTED: 'attachments.rejected',
  ATTACHMENT_SCAN_UNAVAILABLE: 'attachments.scanUnavailable',
  ATTACHMENT_UPLOADS_BUSY: 'attachments.uploadsBusy',
  INVALID_ATTACHMENT: 'attachments.invalid',
};
/** ADR-0180 §3: a file refused for its macros says so, since the customer can put it right; any other refusal has the copy of its code. */
const uploadErrorOf = (error: unknown): MessageKey => {
  if (!(error instanceof TasukeApiError)) return errorKeyOf(error);
  return error.code === 'ATTACHMENT_TYPE_NOT_ALLOWED' && error.reason === 'MACROS' ? 'attachments.withMacros' : (UPLOAD_ERROR[error.code] ?? errorKeyOf(error));
};

/**
 * The files of a message being written (ADR-0111 §6): each chosen file is checked against the limits and types of the installation before anything is sent (a file too
 * large, one too many, the message too large together, a type off the list), then uploaded on its own with its progress, and kept with its pending upload's id
 * until the message is sent. A refused file stays in the list with its reason until the customer removes it; removing one that is uploading cancels it, and
 * removing one already uploaded only leaves it out of the message (the API's cleanup deletes it a day later).
 */
export class AttachmentDraft implements ReactiveController {
  /** The `FILE` custom field the draft is for (ADR-0143 §12, see `configure`): its most files and its categories. None: a message, with the installation's limits. */
  private field: { readonly maxFiles: number; readonly accepts: readonly string[] | undefined } | undefined;
  /** Choices that wait for the rules of the installation, and the times the draft was cleared: a choice made before is dropped. */
  private waiting = 0;
  private cleared = 0;
  /** The client whose rules were asked for. */
  private rulesFrom: WidgetApi | undefined;
  /** Files the field already keeps outside this draft (the customer's request view): they count against the limit but are not in the list. */
  private reserved = 0;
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

  /**
   * ADR-0143 §12: makes this draft the picker of one `FILE` custom field: at most `maxFiles` files of the categories it accepts (empty: any the installation allows),
   * checked before uploading, counting the `kept` files the field already holds besides this draft's. Called on every render, so a form that changes its field is
   * followed.
   */
  configure(field: { readonly maxFiles: number; readonly accepts: readonly string[] | undefined; readonly kept?: number }): void {
    this.field = field;
    this.reserved = field.kept ?? 0;
  }

  get rules(): AttachmentRules {
    return this.host.api?.knownAttachmentRules ?? CUSTOMER_ATTACHMENT_RULES;
  }

  /** The most files the draft holds: a field's (the draft's own and those it keeps), or a message's. */
  get maxFiles(): number {
    return this.field?.maxFiles ?? this.rules.maxFilesPerMessage;
  }

  private get extensions(): readonly string[] {
    return extensionsOfCategories(this.field?.accepts, this.rules.extensions);
  }

  /** The `accept` of the file dialog: a help only, the API decides (ADR-0111 §6). */
  get accept(): string {
    return this.extensions.map((extension) => `.${extension}`).join(',');
  }

  /** The files the field keeps already take every place it has: nothing more can be added until one is removed. */
  get full(): boolean {
    return this.field !== undefined && this.reserved >= this.field.maxFiles;
  }

  hostConnected(): void {}

  /** Reads the rules of the installation once the host has its client, and draws them; without an answer the default ones stay. */
  hostUpdated(): void {
    const api = this.host.api;
    if (api === undefined || api === this.rulesFrom) return;
    this.rulesFrom = api;
    if (api.knownAttachmentRules !== undefined) return;
    api.attachmentRules().then(
      () => this.host.requestUpdate(),
      () => undefined,
    );
  }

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
    return this.waiting > 0 || this.entries.some((file) => file.state !== 'ready');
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

  /** Adds the chosen files. While the rules are not known (their read failed or is on its way), none is refused by the default ones before asking again. */
  add(files: Iterable<File>): void {
    const chosen = [...files];
    const api = this.host.api;
    if (api === undefined || api.knownAttachmentRules !== undefined || !chosen.some((file) => this.refusalOf(file) !== undefined)) {
      this.take(chosen);
      return;
    }
    const cleared = this.cleared;
    this.waiting += 1;
    this.host.requestUpdate();
    const go = (): void => {
      this.waiting -= 1;
      if (cleared === this.cleared) this.take(chosen);
      else this.host.requestUpdate();
    };
    api.attachmentRules().then(go, go);
  }

  private take(chosen: readonly File[]): void {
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
    this.cleared += 1;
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
    if (extension !== undefined && !this.extensions.includes(extension)) return 'attachments.typeNotAllowed';
    if (file.size > this.rules.maxFileBytes) return 'attachments.tooLarge';
    const kept = this.entries.filter((entry) => entry.state !== 'error');
    if (kept.length + this.reserved >= this.maxFiles) return this.field !== undefined ? (this.maxFiles === 1 ? 'customFields.file.tooManyOne' : 'customFields.file.tooMany') : 'attachments.tooMany';
    if (kept.reduce((total, entry) => total + entry.size, file.size) > this.rules.maxMessageBytes) return 'attachments.totalTooLarge';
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
      this.change(key, { state: 'ready', progress: 100, attachmentId: uploaded.id, ...(uploaded.scanStatus === 'PENDING' ? { checking: true } : {}) });
    } catch (error) {
      if (controller.signal.aborted) return; // removed by the customer: nothing to say
      this.change(key, { state: 'error', error: uploadErrorOf(error) });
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
const limitsOf = (language: Locale, rules: AttachmentRules, count: number = rules.maxFilesPerMessage): Readonly<Record<string, string>> => ({
  count: String(count),
  size: formatBytes(rules.maxFileBytes, language),
  total: formatBytes(rules.maxMessageBytes, language),
});

/** The copy of a refusal, with the limit it names. */
const errorText = (host: AttachmentPickerHost, key: MessageKey, draft: AttachmentDraft): string => host.t(key, limitsOf(host.language, draft.rules, draft.maxFiles));

/**
 * How a picker is drawn: `locked` keeps new files out; `field` makes it the picker of a `FILE` custom field (ADR-0143 §12): the dialog's `accept` from the field's
 * categories, its own hint («Hasta N archivos») and no capture or recording tools, which belong to the message.
 */
export interface PickerOptions {
  readonly locked?: boolean;
  readonly field?: { readonly accepts: readonly string[] | undefined };
}

/**
 * The picker and the list of a draft (ADR-0111 §6), drawn in the shadow root of the view that holds it (`prefix` keeps its ids apart): one row of icon buttons
 * (part `attachment-toolbar`), first a paperclip «Adjuntar archivos» (part `attach`, described by the limits hint) that opens the file dialog, then a hint with
 * the limits, and one row per file with its name, size, progress (`role="progressbar"`), a status read out politely (uploading, ready, error), its error tied to
 * the file by `aria-describedby`, and «Quitar» naming it. Parts: `attachments`, `attachment-toolbar`, `attach`, `attachments-hint`, `attachment-list`,
 * `attachment`, `attachment-name`, `attachment-size`, `attachment-progress`, `attachment-status`, `attachment-error`, `attachment-remove`. `locked` (while the
 * message is on its way) keeps new files out: they would miss the message that is leaving.
 *
 * A FILE custom field's picker (ADR-0143 §12, `field` given) is a labelled button instead, «Subir archivo» or «Subir archivos» by the field's maximum, with the
 * paperclip beside the words: inside a form an icon alone reads as a picture, and its tooltip never shows on touch.
 *
 * Every icon button is named by its own text, which is also its tooltip: drawn on hover and keyboard focus, aligned to the start of the first button and the end
 * of the last so the panel never clips it, still under reduced motion.
 *
 * Where the browser can share the screen (not on phones), a camera «Capturar pantalla» button (part `capture`) follows and adds one frame of what the customer
 * shares as a PNG (ADR-0122); it is disabled while `locked` and while a capture is in progress, and a failure other than a cancelled prompt is read out
 * politely under the hint (part `capture-error`).
 *
 * Where the browser can also record it (ADR-0123), a group (part `record-group`) joins a «Grabar pantalla» button (part `record`) and the microphone toggle
 * «Incluir mi voz» (part `record-voice`, `aria-pressed`, off; disabled while recording). While it records the same button is a red stop square named «Detener»
 * (part `record-stop`, so focus stays on it), and the time recorded follows the group in the same row (part `record-timer`, `role="timer"`: read out only at
 * the start, every 15 seconds and at the end, through a hidden polite status); the panel is not hidden. A failure other than a cancelled prompt is read out
 * under the hint (part `record-error`), and so is a refused microphone (part `record-notice`). A clip joins the list like a chosen file; a webm or mp4 of the
 * list offers «Reproducir video» (part `attachment-play`), which plays it from the page in a `<video controls>` (part `attachment-video`). Screenshot and
 * recording wait for each other, and new ones wait while `locked`.
 */
export function renderAttachmentPicker(host: AttachmentPickerHost, draft: AttachmentDraft, prefix: string, options: PickerOptions = {}): TemplateResult {
  const locked = options.locked === true;
  const field = options.field;
  const full = field !== undefined && draft.full;
  const inputId = `${prefix}-files`;
  const hintId = `${prefix}-files-hint`;
  const open = (event: Event): void => {
    if (locked || full) return;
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
  const recorder = field === undefined && canRecordScreen();
  const captureShown = field === undefined && canCaptureScreen();
  return html`<div class="attachments" part="attachments">
    <input id=${inputId} type="file" multiple hidden accept=${draft.accept} ?disabled=${locked} @change=${chosen} />
    <div class="attachment-toolbar" part="attachment-toolbar">
      ${field === undefined
        ? html`<button
            type="button"
            id=${`${prefix}-attach`}
            class="tool attach"
            part="attach"
            data-tip="start"
            aria-describedby=${hintId}
            aria-disabled=${locked ? 'true' : 'false'}
            @click=${open}
          >${paperclip('tool-icon')}${tip(host.t('attachments.attach'))}</button>`
        : html`<button
            type="button"
            id=${`${prefix}-attach`}
            class="secondary attach-field"
            part="attach"
            aria-describedby=${hintId}
            aria-disabled=${locked || full ? 'true' : 'false'}
            @click=${open}
          >${paperclip('attach-field-icon')}<span>${host.t(draft.maxFiles === 1 ? 'customFields.file.uploadOne' : 'customFields.file.upload')}</span></button>`}
      ${captureShown
        ? html`<button
            type="button"
            class="tool capture"
            part="capture"
            data-tip=${recorder ? 'center' : 'end'}
            aria-disabled=${locked || capturing || recording !== undefined ? 'true' : 'false'}
            aria-busy=${capturing ? 'true' : nothing}
            @click=${capture}
          >${camera('tool-icon')}${tip(host.t('attachments.capture'))}</button>`
        : nothing}
      ${recorder ? renderRecorder(host, draft, locked) : nothing}
    </div>
    <p class="hint" id=${hintId} part="attachments-hint">${field === undefined ? host.t('attachments.hint', limitsOf(host.language, draft.rules)) : host.t(full ? 'customFields.file.full' : draft.maxFiles === 1 ? 'customFields.file.limitOne' : 'customFields.file.limit', { count: String(draft.maxFiles) })}</p>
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

/** The name of an icon button, shown as its tooltip on hover and keyboard focus; transparent, not hidden, so it stays the button's accessible name. */
const tip = (name: string): TemplateResult => html`<span class="tip">${name}</span>`;

/**
 * The record group (ADR-0123 §2–§3): «Grabar pantalla» / «Detener» (one button, so focus stays on it) joined to the «Incluir mi voz» toggle, then the time
 * recorded in the same row while it records.
 */
function renderRecorder(host: AttachmentPickerHost, draft: AttachmentDraft, locked: boolean): TemplateResult {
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
  const voiceLocked = locked || phase !== undefined;
  const toggleVoice = (): void => {
    if (!voiceLocked) draft.withVoice = !draft.withVoice;
  };
  const elapsed = formatClock(draft.recordedSeconds);
  const announced = draft.recordAnnouncement;
  const announcement =
    announced === undefined
      ? ''
      : announced.key === 'attachments.recordElapsed'
        ? host.t(announced.key, { elapsed: formatClock(announced.seconds), max: MAX_CLOCK })
        : host.t(announced.key, { max: MAX_CLOCK });
  return html`<div class="record-group" part="record-group"
      ><button
        type="button"
        class="tool record ${active ? 'recording' : ''}"
        part=${active ? 'record-stop' : 'record'}
        data-tip="center"
        aria-disabled=${blocked ? 'true' : 'false'}
        aria-busy=${phase === 'asking' ? 'true' : nothing}
        @click=${press}
      >${active ? stop('tool-icon') : record('tool-icon')}${tip(active ? host.t('attachments.recordStop') : host.t('attachments.record'))}</button
      ><button
        type="button"
        class="tool voice"
        part="record-voice"
        data-tip="end"
        aria-pressed=${draft.withVoice ? 'true' : 'false'}
        aria-disabled=${voiceLocked ? 'true' : 'false'}
        @click=${toggleVoice}
      >${draft.withVoice ? microphone('tool-icon') : microphoneOff('tool-icon')}${tip(host.t('attachments.recordVoice'))}</button></div
    >${active
      ? html`<span class="record-timer" part="record-timer" role="timer" aria-label=${host.t('attachments.recordTimerLabel', { elapsed, max: MAX_CLOCK })}
          >${host.t('attachments.recordTimer', { elapsed, max: MAX_CLOCK })}</span
        >`
      : nothing}<span class="visually-hidden record-announcement" role="status">${announcement}</span>`;
}

/** How many characters of a long name always stay in view: the time and the extension of a screenshot or a clip (`-1305.webm`). */
const NAME_END = 10;

/**
 * A file name truncated in the middle: the start shrinks behind an ellipsis, the last characters stay; the whole name is the text read out and the title.
 * Characters are counted by code point, so an emoji is never cut in half.
 */
function renderName(name: string): TemplateResult {
  const characters = Array.from(name);
  if (characters.length <= NAME_END * 2) return html`<span class="attachment-name" part="attachment-name" title=${name}><span class="name-start">${name}</span></span>`;
  const start = characters.slice(0, -NAME_END).join('');
  const end = characters.slice(-NAME_END).join('');
  return html`<span class="attachment-name" part="attachment-name" title=${name}><span class="name-start">${start}</span><span class="name-end">${end}</span></span>`;
}

function renderRow(host: AttachmentPickerHost, draft: AttachmentDraft, file: DraftFile, prefix: string): TemplateResult {
  const remove = (): void => draft.remove(file.key);
  const preview = file.playable === true && file.state !== 'error' ? draft.previewOf(file.key) : undefined;
  const errorId = `${prefix}-file-${file.key}-error`;
  const ready = file.checking === true ? 'attachments.checkingGoOn' : 'attachments.ready';
  const status = host.t(file.state === 'uploading' ? 'attachments.uploading' : file.state === 'ready' ? ready : 'attachments.failed');
  return html`<li class="attachment ${file.state} ${file.checking === true ? 'checking' : ''}" part="attachment">
    ${renderName(file.name)}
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
        ><span ${ownStyles({ width: `${String(file.progress)}%` })}></span></div>`
      : nothing}
    ${file.error === undefined ? nothing : html`<p class="field-error attachment-error" id=${errorId} part="attachment-error">${errorText(host, file.error, draft)}</p>`}
    ${file.playable !== true || file.state === 'error'
      ? nothing
      : preview === undefined
        ? html`<button type="button" class="video-play attachment-play" part="attachment-play" aria-label=${host.t('attachments.playName', { name: file.name })} @click=${() => draft.play(file.key)}>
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
  /* One row of icon buttons (attach, capture, then record joined to the microphone, then the timer); it wraps only when the panel is very narrow. */
  .attachment-toolbar {
    container-type: inline-size;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-2);
  }
  .tool {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--_tap);
    height: var(--_tap);
    padding: 0;
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_card);
    color: var(--_ink);
    cursor: pointer;
    transition: background-color 150ms var(--_ease);
  }
  .tool:hover {
    background: var(--_hover);
  }
  .tool:focus-visible {
    z-index: 1;
  }
  .tool[aria-disabled='true'] {
    cursor: not-allowed;
    color: var(--_muted);
  }
  .tool[aria-busy='true'] {
    cursor: progress;
  }
  .tool-icon {
    flex: none;
  }
  /* Record and microphone read as one control: a shared edge and ground, a hairline between them. */
  .record-group {
    display: inline-flex;
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_card);
  }
  .record-group > .tool {
    border: 0;
    border-radius: 0;
    background: transparent;
  }
  .record-group > .tool:hover {
    background: var(--_hover);
  }
  .record-group > .tool:first-child {
    border-start-start-radius: calc(var(--_radius-control) - 1px);
    border-end-start-radius: calc(var(--_radius-control) - 1px);
  }
  .record-group > .tool:last-child {
    border-inline-start: 1px solid var(--_line);
    border-start-end-radius: calc(var(--_radius-control) - 1px);
    border-end-end-radius: calc(var(--_radius-control) - 1px);
  }
  .record.recording {
    color: var(--_danger);
  }
  /* «Incluir mi voz» on: the accent ground with its own ink (the theme's contrast pair), unmistakable next to the outlined off state; it stays solid while recording. */
  .record-group > .voice[aria-pressed='true'] {
    background: var(--_accent);
    color: var(--_accent-ink);
  }
  .record-group > .voice[aria-pressed='true']:hover {
    background: var(--_accent-hover);
  }
  .record-group > .voice[aria-pressed='true'][aria-disabled='true'] {
    background: var(--_accent);
  }
  /* The tooltip: the button's own name, transparent until hover or keyboard focus (never hidden, so it stays the accessible name). The first button aligns it
     to its start and the last to its end, so it never leaves the panel. */
  .tip {
    position: absolute;
    bottom: calc(100% + var(--_space-2));
    left: 50%;
    z-index: 2;
    padding: var(--_space-1) var(--_space-2);
    border-radius: var(--_radius-sm);
    background: var(--_ink);
    color: var(--_surface);
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.3;
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    transform: translate(-50%, 2px);
    transition:
      opacity 120ms var(--_ease),
      transform 120ms var(--_ease);
  }
  .tool[data-tip='start'] .tip {
    left: 0;
    transform: translateY(2px);
  }
  .tool[data-tip='end'] .tip {
    right: 0;
    left: auto;
    transform: translateY(2px);
  }
  .tool:hover .tip,
  .tool:focus-visible .tip {
    opacity: 1;
    transform: translate(-50%, 0);
  }
  .tool[data-tip='start']:hover .tip,
  .tool[data-tip='start']:focus-visible .tip,
  .tool[data-tip='end']:hover .tip,
  .tool[data-tip='end']:focus-visible .tip {
    transform: none;
  }
  /* Too narrow for the four buttons in one row (large text on a phone), the toolbar wraps the record group under the other two: «Capturar pantalla» then ends
     the first row and «Grabar pantalla» starts the second, so their tooltips align like the edge buttons' instead of running past the panel. The width is four
     buttons, the two gaps and the borders of the record group. */
  @container (width < calc(4 * 2.75rem + 2 * 0.5rem + 2px)) {
    .capture[data-tip='center'] .tip {
      right: 0;
      left: auto;
      transform: translateY(2px);
    }
    .record-group > .record .tip {
      left: 0;
      transform: translateY(2px);
    }
    .capture[data-tip='center']:hover .tip,
    .capture[data-tip='center']:focus-visible .tip,
    .record-group > .record:hover .tip,
    .record-group > .record:focus-visible .tip {
      transform: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .tip {
      transition: none;
    }
  }
  .capture-error,
  .record-error,
  .record-notice {
    margin: 0;
  }
  .record-timer {
    font-variant-numeric: tabular-nums;
    color: var(--_muted);
    font-size: 0.875rem;
  }
  /* ADR-0123 §5: «Reproducir video» looks the same in the draft and in the thread, like the other actions of a file: the accent, bold, no ground. */
  .video-play {
    padding: 0;
    border: 0;
    background: none;
    color: var(--_accent);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .video-play:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .attachment-play {
    justify-self: start;
    min-height: var(--_tap);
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
    display: flex;
    min-width: 0;
    white-space: nowrap;
    font-weight: 600;
  }
  .name-start {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .name-end {
    flex: none;
  }
  .attachment-size,
  .attachment-status {
    color: var(--_muted);
    font-size: 0.8125rem;
  }
  .attachment-progress,
  .attachment-error,
  .attachment.checking .attachment-status {
    grid-column: 1 / -1;
  }
  /* A sentence, not a word: under the name and the size, since beside the name it would leave it no room. */
  .attachment.checking .attachment-size {
    grid-row: 2;
  }
  .attachment.checking .attachment-status {
    grid-row: 3;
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
  /* The last file of a required field (ADR-0143 §7) stays: its «Quitar» looks unavailable, and the hint it points to says why. */
  .attachment-remove[aria-disabled='true'] {
    color: var(--_muted);
    cursor: not-allowed;
  }
  .attachment-remove[aria-disabled='true']:hover {
    background: none;
  }
  .attach-field-icon {
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
  }
  .attach-field[aria-disabled='true'] {
    color: var(--_muted);
    cursor: not-allowed;
  }
  .attachment-status {
    grid-row: 1;
    grid-column: 2;
  }
  .attachment-size {
    grid-column: 1;
  }
`;
