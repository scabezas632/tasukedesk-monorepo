import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { MessageKey } from '../i18n/messages.js';

/** What the question needs of the element that draws it: its copy, its updates and its shadow root. */
export interface UnscannedDownloadHost {
  t(key: MessageKey, values?: Record<string, string>): string;
  requestUpdate(): void;
  readonly updateComplete: Promise<boolean>;
  readonly renderRoot: HTMLElement | DocumentFragment;
}

/**
 * ADR-0195 §2: a file the antivirus could not look into (one with a password, for example) is downloaded only once the customer says so, in a modal dialog that names
 * it. The one place that asks: every download of the request starts here. The copy never speaks of an antivirus nor of a virus. Parts: `download-question`,
 * `download-question-title`, `download-question-text`, `download-cancel`, `download-go`.
 */
export class UnscannedDownload {
  private asking: { readonly name: string; readonly save: () => void } | undefined;

  constructor(private readonly host: UnscannedDownloadHost) {}

  /** Runs `save` now, or once the customer says so for a file nobody could check. */
  start(file: { readonly name: string; readonly unscannable: boolean }, save: () => void): void {
    if (!file.unscannable) {
      save();
      return;
    }
    this.asking = { name: file.name, save };
    this.host.requestUpdate();
    void this.host.updateComplete.then(() => {
      const dialog = this.dialog;
      if (this.asking !== undefined && dialog !== null && !dialog.open) dialog.showModal();
    });
  }

  /** Closes the question, if one is open, and downloads nothing; focus returns to the file. */
  cancel(): void {
    this.asking = undefined;
    this.dialog?.close();
  }

  private get dialog(): HTMLDialogElement | null {
    return this.host.renderRoot.querySelector<HTMLDialogElement>('dialog.download-question');
  }

  private confirm(): void {
    const save = this.asking?.save;
    this.cancel();
    save?.();
  }

  /** The dialog is always there, closed and empty while nothing is asked, so that closing it gives the focus back. */
  render(): TemplateResult {
    const { asking, host } = this;
    return html`<dialog class="download-question" part="download-question" aria-labelledby="download-question-title" aria-describedby="download-question-text" @close=${() => (this.asking = undefined)}>
      ${asking === undefined
        ? nothing
        : html`<h2 id="download-question-title" part="download-question-title">${host.t('attachments.unscanned.title')}</h2>
            <p id="download-question-text" part="download-question-text">${host.t('attachments.unscanned.text', { name: asking.name })}</p>
            <div class="download-question-actions">
              <button type="button" class="secondary" part="download-cancel" @click=${() => this.cancel()}>${host.t('attachments.unscanned.cancel')}</button>
              <button type="button" class="action" part="download-go" @click=${() => this.confirm()}>${host.t('attachments.unscanned.go')}</button>
            </div>`}
    </dialog>`;
  }
}

export const unscannedDownloadStyles = css`
  .download-question {
    box-sizing: border-box;
    width: min(25rem, calc(100vw - 2 * var(--_space-4)));
    max-height: calc(100dvh - 2 * var(--_space-4));
    padding: var(--_space-4);
    overflow: auto;
    border: 1px solid var(--_line);
    border-radius: var(--_radius-card);
    background: var(--_card);
    color: var(--_ink);
    box-shadow: var(--_shadow);
  }
  .download-question[open] {
    display: grid;
    gap: var(--_space-3);
  }
  /* An engine that does not inherit the theme's tokens here (before 2024) dims nothing; the page behind is inert all the same. */
  .download-question::backdrop {
    background: var(--_scrim);
  }
  .download-question h2 {
    font-size: 1.0625rem;
  }
  .download-question p {
    overflow-wrap: anywhere;
  }
  .download-question-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-2);
  }
  /* Side by side, or one over the other as wide as the question when they do not fit. */
  .download-question-actions > button {
    flex: 1 1 auto;
  }
`;
