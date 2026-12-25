import { css, html, nothing, svg } from 'lit';
import type { TemplateResult } from 'lit';

/**
 * A certificate as a sheet of paper, drawn in markup and SVG of our own: a band with the colour of the brand, a frame, the words and a medal. Its paper stays white in the dark theme, as
 * what is printed is. It is a picture: whoever draws it says in words what it shows. Part `certificate-sheet`.
 */
export const sheetStyles = css`
  .sheet {
    --_paper: white;
    --_paper-ink: color-mix(in srgb, black 88%, white);
    --_paper-muted: color-mix(in srgb, black 62%, white);
    display: block;
    padding: var(--_space-2);
    border-radius: var(--_radius-sm);
    background: var(--_paper);
    box-shadow: var(--_elevation-raised);
    color: var(--_paper-ink);
    text-align: center;
    overflow-wrap: anywhere;
  }
  .sheet span {
    display: block;
  }
  .sheet .sheet-frame {
    position: relative;
    overflow: hidden;
    padding: 0.3125rem;
    border: 1px solid var(--_header-bg);
  }
  /* The notched corners of a diploma. */
  .sheet .sheet-corner {
    position: absolute;
    z-index: 1;
    width: 1.5rem;
    height: 1.5rem;
    border: 1px solid var(--_header-bg);
    border-radius: 50%;
    background: var(--_paper);
    inset: -0.8125rem auto auto -0.8125rem;
  }
  .sheet .sheet-corner:nth-child(2) {
    inset: -0.8125rem -0.8125rem auto auto;
  }
  .sheet .sheet-corner:nth-child(3) {
    inset: auto auto -0.8125rem -0.8125rem;
  }
  .sheet .sheet-corner:nth-child(4) {
    inset: auto -0.8125rem -0.8125rem auto;
  }
  .sheet .sheet-inner {
    padding-bottom: var(--_space-2);
    border: 1px solid color-mix(in srgb, var(--_header-bg) 45%, var(--_paper));
  }
  .sheet .sheet-band {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: var(--_space-2);
    padding: var(--_space-3);
    background: var(--_header-bg);
    color: var(--_header-ink);
    font-family: var(--_font-heading);
    font-size: 1.0625rem;
    font-weight: 800;
  }
  .sheet-band img {
    max-width: 8rem;
    max-height: 1.875rem;
    object-fit: contain;
  }
  .sheet-band .logo-light {
    display: var(--_logo-light);
  }
  .sheet-band .logo-dark {
    display: var(--_logo-dark);
  }
  .sheet .sheet-kind,
  .sheet .sheet-date {
    color: var(--_paper-muted);
    font-size: 0.8125rem;
  }
  .sheet .sheet-kind {
    margin-top: var(--_space-3);
  }
  .sheet .sheet-name {
    font-family: Georgia, 'Times New Roman', serif;
    font-size: 1.3125rem;
    font-weight: 700;
  }
  .sheet .sheet-title {
    margin-top: var(--_space-1);
    padding-inline: var(--_space-2);
    font-weight: 600;
  }
  .sheet svg {
    display: block;
    width: 3rem;
    height: 3.5rem;
    margin: var(--_space-2) auto 0;
    color: var(--_header-bg);
  }
`;

export interface CertificateSheet {
  /** The logo of the brand when it is known, and the name beside it, or in its place. */
  readonly logo: { readonly light: string; readonly dark: string } | undefined;
  readonly brand: string | undefined;
  /** «Certificado». */
  readonly kind: string;
  /** Whose it is; nothing while it is not known. */
  readonly name: string | undefined;
  readonly title: string;
  readonly date: string;
}

/** The rosette with its ribbons and a star. */
const medal = svg`<path fill="currentColor" d="M16 30l-6 22 7-2 4 6 5-20zM32 30l6 22-7-2-4 6-5-20z" />
  <circle cx="24" cy="22" r="17" fill="currentColor" stroke="currentColor" stroke-width="5" stroke-dasharray="0.1 6.66" stroke-linecap="round" />
  <circle cx="24" cy="22" r="12.5" fill="none" stroke="white" stroke-width="1.25" />
  <path fill="white" d="M24 13.5l2.5 5.2 5.7.7-4.2 3.9 1.1 5.6-5.1-2.8-5.1 2.8 1.1-5.6-4.2-3.9 5.7-.7z" />`;

export function renderCertificateSheet({ logo, brand, kind, name, title, date }: CertificateSheet): TemplateResult {
  const pictures =
    logo === undefined
      ? nothing
      : logo.light === logo.dark
        ? html`<img src=${logo.light} alt="" />`
        : html`<img class="logo-light" src=${logo.light} alt="" /><img class="logo-dark" src=${logo.dark} alt="" />`;
  return html`<span class="sheet" part="certificate-sheet" aria-hidden="true">
    <span class="sheet-frame">
      <span class="sheet-corner"></span><span class="sheet-corner"></span><span class="sheet-corner"></span><span class="sheet-corner"></span>
      <span class="sheet-inner">
        <span class="sheet-band">${pictures}${brand === undefined ? nothing : html`<span>${brand}</span>`}</span>
        <span class="sheet-kind">${kind}</span>
        ${name === undefined ? nothing : html`<span class="sheet-name">${name}</span>`}
        <span class="sheet-title">${title}</span>
        <span class="sheet-date">${date}</span>
        <svg viewBox="0 0 48 56" aria-hidden="true" focusable="false">${medal}</svg>
      </span>
    </span>
  </span>`;
}
