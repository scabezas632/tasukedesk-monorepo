import { html, nothing } from 'lit';
import type { LitElement, TemplateResult } from 'lit';
import { TASU_ART } from '../brand/tasu-art.js';
import type { TasuPose } from '../brand/tasu-art.js';
import type { MessageKey } from '../i18n/messages.js';

/** The outline a skeleton draws while a view loads (ADR-0107 point 9): the home's card and rows, a list's rows, or plain lines for the other views. */
export type SkeletonShape = 'home' | 'list' | 'lines';

/** `Key` is wider than the shared catalog for an element with texts of its own; `pose` is Tasu's when it is not the usual one of the state. */
export type StateView<Key extends string = MessageKey> =
  | { readonly kind: 'loading'; readonly shape?: SkeletonShape }
  | { readonly kind: 'empty'; readonly titleKey: Key; readonly textKey: Key; readonly pose?: TasuPose }
  | { readonly kind: 'error'; readonly textKey: Key; readonly retry?: (() => void) | undefined; readonly pose?: TasuPose };

/** The element a state is drawn in: its texts, whether Tasu shows and where its image is. */
interface StateHost<Key extends string> {
  readonly tasuOn: boolean;
  tasuImage(pose: TasuPose): string;
  t(key: Key | MessageKey): string;
}

const poseOf = (view: Exclude<StateView<string>, { kind: 'loading' }>): TasuPose => {
  if (view.pose !== undefined) return view.pose;
  if (view.kind === 'empty') return 'inboxZero';
  return view.textKey === 'errors.TICKET_NOT_FOUND' ? 'searching' : 'fixing';
};

/** An image that does not load gives its place to the one the widget carries: Tasu is General rather than a hole (ADR-0185 §4). */
const showOwn = (pose: TasuPose) => ({ currentTarget }: Event): void => {
  const image = currentTarget as HTMLImageElement;
  if (image.src !== TASU_ART[pose]) image.src = TASU_ART[pose];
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

/** Tasu beside what is said, where it shows: it is decorative, as the words always say the moment. Part `tasu`. */
export const renderTasu = (element: Pick<StateHost<never>, 'tasuOn' | 'tasuImage'>, pose: TasuPose): TemplateResult | typeof nothing =>
  element.tasuOn ? html`<img part="tasu" class="tasu" src=${element.tasuImage(pose)} alt="" width="96" height="96" @error=${showOwn(pose)} />` : nothing;

/**
 * Loading, empty and error states. Loading is a skeleton with the shape of the view, hidden from assistive technology, which hears «Cargando…». Tasu appears only
 * in the empty and error states, and only with the brand layer and `tasu` on; the sentence always says the moment, so the art is decorative (`alt=""`).
 */
export function renderState<Key extends string = MessageKey>(element: StateHost<Key>, view: StateView<Key>): TemplateResult {
  if (view.kind === 'loading') {
    const shape = view.shape ?? 'lines';
    return html`<div class="state-loading" part="state skeleton" role="status" data-shape=${shape}>
      <span class="visually-hidden">${element.t('common.loading')}</span>
      <div class="skeleton" aria-hidden="true">${bones(shape)}</div>
    </div>`;
  }
  const art = renderTasu(element, poseOf(view));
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

/**
 * Asks again for what could not be read. «Reintentar» goes once pressed, and the focus would go with it: `title` takes it, now if it is there or else with the answer, or the button does when it
 * fails again. Whoever went elsewhere meanwhile stays there.
 */
export async function askAgain(element: Pick<LitElement, 'renderRoot' | 'updateComplete'>, title: string, ask: () => Promise<void>): Promise<void> {
  const focus = (target: string): void => element.renderRoot.querySelector<HTMLElement>(target)?.focus();
  focus(title);
  await ask();
  await element.updateComplete;
  if (document.activeElement === null || document.activeElement === document.body) focus(`${title}, [part~="error"] button`);
}
