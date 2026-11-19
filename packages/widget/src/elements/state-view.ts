import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { TASU_ART } from '../brand/tasu-art.js';
import type { TasuPose } from '../brand/tasu-art.js';
import type { MessageKey } from '../i18n/messages.js';
import type { TasukeElement } from './tasuke-element.js';

/** The outline a skeleton draws while a view loads (ADR-0107 point 9): the home's card and rows, a list's rows, or plain lines for the other views. */
export type SkeletonShape = 'home' | 'list' | 'lines';

export type StateView =
  | { readonly kind: 'loading'; readonly shape?: SkeletonShape }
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

const bones = (shape: SkeletonShape): TemplateResult => {
  switch (shape) {
    case 'home':
      // The home as it renders (my-tickets `renderHome`): the raised card with «Nueva consulta», then the recent requests under their title.
      return html`<span class="bone-card raised"><span class="bone-tap"></span></span>
        <span class="bone-recent"><span class="bone-line"></span><span class="bone-row"></span><span class="bone-row"></span><span class="bone-row"></span></span>`;
    case 'list':
      return html`<span class="bone-line"></span><span class="bone-row"></span><span class="bone-row"></span><span class="bone-row"></span>`;
    case 'lines':
      return html`<span class="bone-line"></span><span class="bone-row"></span><span class="bone-row"></span>`;
  }
};

/**
 * Loading, empty and error states. Loading is a skeleton with the shape of the view, hidden from assistive technology, which hears «Cargando…». Tasu appears only
 * in the empty and error states, and only with the brand layer and `tasu` on; the sentence always says the moment, so the art is decorative (`alt=""`).
 */
export function renderState(element: TasukeElement, view: StateView): TemplateResult {
  if (view.kind === 'loading') {
    const shape = view.shape ?? 'lines';
    return html`<div class="state-loading" part="state skeleton" role="status" data-shape=${shape}>
      <span class="visually-hidden">${element.t('common.loading')}</span>
      <div class="skeleton" aria-hidden="true">${bones(shape)}</div>
    </div>`;
  }
  const pose = element.tasuOn ? poseOf(view) : undefined;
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
    <p class="state-title">${element.t('errors.title')}</p>
    <p class="state-text">${element.t(view.textKey)}</p>
    ${view.retry === undefined ? nothing : html`<button type="button" class="action" @click=${view.retry}>${element.t('common.retry')}</button>`}
  </div>`;
}
