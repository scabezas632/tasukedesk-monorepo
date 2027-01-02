import type { CustomerHeldFile } from '@tasuke/sdk';
import { html } from 'lit';
import type { TemplateResult } from 'lit';
import { formatBytes } from '../format/bytes.js';
import type { Locale, MessageKey } from '../i18n/messages.js';

/** What a held file needs of the element that draws it: its copy and its language. */
export interface HeldFileHost {
  t(key: MessageKey): string;
  readonly language: Locale;
}

/**
 * ADR-0194 §3: what the customer reads of a file of theirs that nobody may download: its name, its size and what happens to it. Never a link, and never that
 * the antivirus found something in it.
 */
export const renderHeldFile = (host: HeldFileHost, file: CustomerHeldFile): TemplateResult => html`<span class="file-name" part="file-name">${file.filename}</span>
  <span class="file-size" part="file-size">${formatBytes(file.size, host.language)}</span>
  <span class="file-held" part="file-held">${host.t(file.state === 'CHECKING' ? 'attachments.checking' : 'attachments.notAccepted')}</span>`;
