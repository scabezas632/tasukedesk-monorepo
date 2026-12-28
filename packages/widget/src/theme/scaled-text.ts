import { CSSResult, unsafeCSS } from 'lit';
import type { CSSResultOrNative } from 'lit';

/** The size in a `font-size`, or in a `font` shorthand; never a custom property that ends in the same word. */
const FONT_SIZE = /(?<![-\w])(font(?:-size)?:[^;{}]*?)([\d.]+rem)/g;

const scaled = new WeakMap<CSSResult, CSSResult>();

/**
 * `style` with every size of a text multiplied by the one the customer chose (ADR-0175 §2). Done to the sheet as a whole, so a style written later grows too
 * without knowing of it; spaces, icons and targets keep their size. One sheet per shared style, as Lit has it.
 */
export function scaledText(style: CSSResultOrNative): CSSResultOrNative {
  if (!(style instanceof CSSResult)) return style;
  const known = scaled.get(style);
  if (known !== undefined) return known;
  const text = style.cssText.replace(FONT_SIZE, '$1calc($2 * var(--_text))');
  const result = text === style.cssText ? style : unsafeCSS(text);
  scaled.set(style, result);
  return result;
}

/** The rule that draws the text at `size` percent; nothing for the initial one, the theme's default. */
export const textSizeCss = (size: number): string => (size === 100 ? '' : `:host { --_text: ${size / 100}; }`);
