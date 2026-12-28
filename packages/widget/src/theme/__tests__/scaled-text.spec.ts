import { css, unsafeCSS } from 'lit';
import type { CSSResult } from 'lit';
import { describe, expect, it } from 'vitest';
import '../../index.js';
import '../../academy.js';
import { scaledText } from '../scaled-text.js';

const scaled = (text: string): string => (scaledText(unsafeCSS(text)) as CSSResult).cssText;

/** ADR-0175 §2: every text of the widget grows with the choice, and nothing else does. */
describe('the text of a sheet', () => {
  it('is multiplied by the size the customer chose', () => {
    expect(scaled('p { font-size: 0.875rem; }')).toBe('p { font-size: calc(0.875rem * var(--_text)); }');
    expect(scaled('p { font: 700 1.0625rem/1.25 Georgia, serif; }')).toBe('p { font: 700 calc(1.0625rem * var(--_text))/1.25 Georgia, serif; }');
  });

  it('leaves what is no size of a text, and what already follows one', () => {
    const rest = 'p { font: inherit; font-size: inherit; padding: 1rem; font-weight: 700; --_font: serif; } code { font-size: 0.875em; } @container (width < 30rem) { p { gap: 1rem; } }';
    expect(scaled(rest)).toBe(rest);
  });

  it('is the same sheet for every element that shares one', () => {
    const shared = css`p { font-size: 1rem; }`;
    expect(scaledText(shared)).toBe(scaledText(shared));
  });

  it.each(['tasuke-launcher', 'tasuke-new-ticket', 'tasuke-my-tickets', 'tasuke-ticket-thread', 'tasuke-academy'])('has no size of its own left in <%s>', (tag) => {
    const { elementStyles } = customElements.get(tag) as unknown as { readonly elementStyles: readonly CSSResult[] };
    const text = elementStyles.map(({ cssText }) => cssText).join('\n');
    expect(text).toContain('font-size: calc(');
    expect(text.match(/font(?:-size)?:[^;}]*(?<![\d.]|calc\()[\d.]+(?:rem|px)[^;}]*/g) ?? []).toEqual([]);
  });
});
