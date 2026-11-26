import { CUSTOMER_ATTACHMENT_RULES, customerAttachmentExtensionOf, TasukeApiError } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { ReactiveController, ReactiveControllerHost, TemplateResult } from 'lit';
import { errorKeyOf } from '../api/error-copy.js';
import type { WidgetApi } from '../api/widget-api.js';
import { formatBytes } from '../format/bytes.js';
import type { Locale, MessageKey } from '../i18n/messages.js';
import { canCaptureScreen, captureScreen, SCREEN_CAPTURE_EVENT, screenshotStamp } from './screen-capture.js';
import type { ScreenCaptureDetail } from './screen-capture.js';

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
}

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

  constructor(private readonly host: AttachmentDraftHost) {
    host.addController(this);
  }

  hostConnected(): void {}

  /** A view that leaves the page takes its uploads with it. */
  hostDisconnected(): void {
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
   * Takes one screenshot (ADR-0122) and adds it like a chosen file. `from` fires `tasuke:screen-capture` around the frame, so the launcher hides its panel;
   * `name` gives the file its name for the moment it was taken. One at a time.
   */
  async capture(from: EventTarget, name: (at: Date) => string): Promise<void> {
    if (this.capturingNow) return;
    this.capturingNow = true;
    this.captureFailed = false;
    this.host.requestUpdate();
    const announce = (phase: ScreenCaptureDetail['phase']): void =>
      void from.dispatchEvent(new CustomEvent<ScreenCaptureDetail>(SCREEN_CAPTURE_EVENT, { detail: { phase }, bubbles: true, composed: true }));
    try {
      const result = await captureScreen({ name, announce });
      if (result.kind === 'captured') this.add([result.file]);
      this.captureFailed = result.kind === 'failed';
    } finally {
      this.capturingNow = false;
      this.host.requestUpdate();
    }
  }

  add(chosen: Iterable<File>): void {
    for (const file of chosen) {
      const key = (this.next += 1);
      const error = this.refusalOf(file);
      if (error !== undefined) {
        this.entries = [...this.entries, { key, name: file.name, size: file.size, state: 'error', progress: 0, error }];
        continue;
      }
      this.entries = [...this.entries, { key, name: file.name, size: file.size, state: 'uploading', progress: 0 }];
      void this.upload(key, file);
    }
    this.host.requestUpdate();
  }

  remove(key: number): void {
    this.uploads.get(key)?.abort();
    this.uploads.delete(key);
    this.entries = this.entries.filter((file) => file.key !== key);
    this.host.requestUpdate();
  }

  /**
   * Forgets the files a message just carried (`attachmentIds`, as it was sent). A file chosen or still uploading meanwhile stays: it belongs to the next
   * message, not to the one that left without it.
   */
  forget(attachmentIds: readonly string[]): void {
    this.entries = this.entries.filter((file) => file.attachmentId === undefined || !attachmentIds.includes(file.attachmentId));
    this.host.requestUpdate();
  }

  /** Forgets every file (a view left, or another request named): an upload on its way is cancelled. */
  clear(): void {
    for (const upload of this.uploads.values()) upload.abort();
    this.uploads.clear();
    this.entries = [];
    this.host.requestUpdate();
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
  const capture = (event: Event): void => {
    if (locked || capturing) return;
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
            aria-disabled=${locked || capturing ? 'true' : 'false'}
            aria-busy=${capturing ? 'true' : nothing}
            @click=${capture}
          >${host.t('attachments.capture')}</button>`
        : nothing}
    </div>
    <p class="hint" id=${hintId} part="attachments-hint">${host.t('attachments.hint', limitsOf(host.language))}</p>
    ${draft.captureError === undefined ? nothing : html`<p class="field-error capture-error" part="capture-error" role="status">${host.t(draft.captureError)}</p>`}
    ${draft.files.length === 0
      ? nothing
      : html`<ul class="attachment-list" part="attachment-list" aria-label=${host.t('attachments.list')}>
          ${draft.files.map((file) => renderRow(host, file, prefix, () => draft.remove(file.key)))}
        </ul>`}
  </div>`;
}

function renderRow(host: AttachmentPickerHost, file: DraftFile, prefix: string, remove: () => void): TemplateResult {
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
  .capture-error {
    margin: 0;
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
