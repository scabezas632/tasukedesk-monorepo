import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { TASU_ART } from '../brand/tasu-art.js';
import type { TasuPose } from '../brand/tasu-art.js';
import type { MessageKey } from '../i18n/messages.js';
import type { TasukeElement } from './tasuke-element.js';

export type StateView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'empty'; readonly titleKey: MessageKey; readonly textKey: MessageKey }
  | { readonly kind: 'error'; readonly textKey: MessageKey; readonly retry?: (() => void) | undefined };

const poseOf = (view: StateView): TasuPose | undefined => {
  switch (view.kind) {
    case 'loading':
      return undefined;
    case 'empty':
      return 'inboxZero';
    case 'error':
      return view.textKey === 'errors.TICKET_NOT_FOUND' ? 'searching' : 'fixing';
  }
};

/**
 * Loading, empty and error states. Tasu appears only here, at these moments, and only with the brand layer on; the sentence
 * always says the moment, so the art is decorative (`alt=""`).
 */
export function renderState(element: TasukeElement, view: StateView): TemplateResult {
  if (view.kind === 'loading') {
    return html`<p class="state state-loading" part="state" role="status">${element.t('common.loading')}</p>`;
  }
  const pose = element.brandOn ? poseOf(view) : undefined;
  const art = pose === undefined ? nothing : html`<img part="tasu" class="tasu" src=${TASU_ART[pose]} alt="" width="96" height="96" />`;
  if (view.kind === 'empty') {
    return html`<div class="state" part="state">
      ${art}
      <p class="state-title">${element.t(view.titleKey)}</p>
      <p class="state-text">${element.t(view.textKey)}</p>
    </div>`;
  }
  return html`<div class="state state-error" part="state error" role="alert">
    ${art}
    <p class="state-title">${element.t(view.textKey)}</p>
    ${view.retry === undefined ? nothing : html`<button type="button" class="quiet" @click=${view.retry}>${element.t('common.retry')}</button>`}
  </div>`;
}
