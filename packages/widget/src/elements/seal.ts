import { html } from 'lit';
import type { TemplateResult } from 'lit';
import { SEAL_FONT_WOFF2 } from '../brand/seal-font.js';

/** The family the seal's kanji is drawn with: Klee One, its slice for 済 only, under a name of its own so it can never stand in for a font of the host page. */
export const SEAL_FONT_FAMILY = 'Tasuke Seal';
let fontRegistered = false;

/**
 * Registers the seal's font with the document once. A `@font-face` rule inside a shadow root is ignored by browsers, so the face is added through the FontFace API; it
 * covers one character (U+6E08) and has a name no page uses, so it changes nothing outside the seal. Where fonts cannot be added (a strict policy, a test DOM), the kanji
 * falls back to a serif face.
 */
function registerSealFont(): void {
  if (fontRegistered || typeof FontFace === 'undefined' || typeof document === 'undefined' || !('fonts' in document)) return;
  fontRegistered = true;
  try {
    const bytes = Uint8Array.from(atob(SEAL_FONT_WOFF2), (char) => char.charCodeAt(0));
    const face = new FontFace(SEAL_FONT_FAMILY, bytes, { weight: '600', unicodeRange: 'U+6E08', display: 'block' });
    document.fonts.add(face);
    void face.load().catch(() => undefined);
  } catch {
    // no seal font: the fallback face draws the kanji
  }
}

/**
 * The one stamp of the system (brand layer, apps/admin DESIGN.md): the vermilion hanko with 済, tilted, in the header of a SOLVED request only. Decorative: the status label
 * beside it says «Resuelto» in words, so the seal is hidden from assistive technology.
 */
export function renderSeal(): TemplateResult {
  registerSealFont();
  return html`<span class="seal" part="seal" aria-hidden="true">済</span>`;
}
