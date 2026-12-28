import { css, html } from 'lit';
import type { TemplateResult } from 'lit';
import type { TasukeElement } from './tasuke-element.js';
import { chooseTextSize, nextTextSize, textSizeOf } from './text-size.js';

/** In the ink of where it is: the header of the panel, or the page of the academy. */
export const textSizeStyles = css`
  .text-size {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--_space-1);
  }
  .text-size button {
    min-width: var(--_tap);
    min-height: var(--_tap);
    padding: 0 var(--_space-2);
    border: 1px solid color-mix(in srgb, currentColor 40%, transparent);
    border-radius: var(--_radius-control);
    background: none;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1;
    cursor: pointer;
  }
  .text-size button:hover {
    background: color-mix(in srgb, currentColor 10%, transparent);
  }
  .text-size button[aria-disabled='true'] {
    background: none;
    opacity: 0.5;
    cursor: default;
  }
  /* As wide as its longest value, so the buttons stay under the pointer from one step to the next. */
  .text-size [role='status'] {
    min-width: 3.5em;
    font-size: 0.875rem;
    font-weight: 600;
    text-align: center;
  }
`;

/**
 * The steps that make the text smaller and larger (ADR-0175 §1). At an end the button says so and stays in reach: `disabled` would drop the focus of whoever
 * got there with the keyboard. Parts `text-size`, `text-size-smaller`, `text-size-value` and `text-size-larger`.
 */
export function renderTextSize(element: TasukeElement): TemplateResult {
  const size = textSizeOf();
  const button = (step: 1 | -1, name: 'smaller' | 'larger', sign: string): TemplateResult => {
    const next = nextTextSize(size, step);
    return html`<button
      type="button"
      part=${`text-size-${name}`}
      aria-label=${element.t(`textSize.${name}`)}
      aria-disabled=${next === undefined ? 'true' : 'false'}
      @click=${() => next !== undefined && chooseTextSize(next)}
    >
      <span aria-hidden="true">${sign}</span>
    </button>`;
  };
  return html`<div class="text-size" part="text-size" role="group" aria-label=${element.t('textSize.name')}>
    ${button(-1, 'smaller', 'A−')}
    <span role="status" part="text-size-value"><span class="visually-hidden">${element.t('textSize.name')}: </span>${element.t('textSize.value', { size: String(size) })}</span>
    ${button(1, 'larger', 'A+')}
  </div>`;
}
