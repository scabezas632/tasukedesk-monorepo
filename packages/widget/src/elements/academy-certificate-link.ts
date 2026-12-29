import type { CustomerCertificate } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { formatMonth } from '../format/dates.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import type { AcademyHost } from './academy-courses.js';
import { check, chevron } from './icons.js';

export const certificateLinkStyles = css`
  .share {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-3);
    padding: var(--_space-4);
    overflow-wrap: anywhere;
  }
  /* Under the header of the product, when the focus brings it into sight. */
  .share h3 {
    scroll-margin-block-start: calc(6rem + var(--tasuke-academy-top, 0px));
    font-size: 1.25rem;
  }
  .share-steps {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* A number in a circle, and a line that goes on to the next. */
  .share-step {
    position: relative;
    display: grid;
    grid-template-columns: 1.75rem minmax(0, 1fr);
    column-gap: var(--_space-3);
    padding-bottom: var(--_space-4);
  }
  .share-step:last-child {
    padding-bottom: 0;
  }
  .share-step:not(:last-child)::after {
    content: '';
    position: absolute;
    inset-block: calc(1.75rem + var(--_space-1)) var(--_space-1);
    inset-inline-start: calc(0.875rem - 1px);
    width: 2px;
    background: var(--_line);
  }
  .share-mark {
    display: grid;
    place-content: center;
    width: 1.75rem;
    height: 1.75rem;
    border: 1.5px solid var(--_edge);
    border-radius: 50%;
    font-size: 0.8125rem;
    font-weight: 700;
  }
  .share-content {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-2);
    min-width: 0;
  }
  .share-content h4 {
    margin: 0;
    padding-top: 0.125rem;
    font-size: 1rem;
  }
  .switch {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-1) var(--_space-3);
    min-height: var(--_tap);
    font-weight: 700;
    cursor: pointer;
  }
  /* Beside the track, which breaks into lines first; under it when a word does not fit. */
  .switch span {
    flex: 1 1 8rem;
    overflow-wrap: anywhere;
  }
  .switch input {
    appearance: none;
    flex: none;
    width: 2.75rem;
    height: 1.5rem;
    margin: 0;
    border: 1px solid var(--_edge);
    border-radius: 999px;
    background: var(--_surface);
    cursor: inherit;
    transition: background-color 150ms var(--_ease);
  }
  .switch input::before {
    content: '';
    display: block;
    width: 1rem;
    height: 1rem;
    margin: calc(0.25rem - 1px);
    border-radius: 50%;
    background: var(--_edge);
    transition: translate 150ms var(--_ease);
  }
  .switch input:checked {
    border-color: var(--_accent);
    background: var(--_accent);
  }
  .switch input:checked::before {
    background: var(--_accent-ink);
    translate: 1.25rem;
  }
  .switch input[aria-disabled='true'] {
    cursor: progress;
    opacity: 0.72;
  }
  /* Drawn by the system where it picks the colours: a fill of ours would not be there. */
  @media (forced-colors: active) {
    .switch input {
      appearance: auto;
    }
    .switch input::before {
      content: none;
    }
  }
  /* The address and its button in one box; the button goes under it where they do not fit. */
  .link-box {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--_space-1);
    padding: 1px;
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
  }
  .link-box textarea {
    flex: 1 1 10rem;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    min-height: var(--_tap);
    padding: 0.625rem var(--_space-3);
    border: 0;
    border-radius: var(--_radius-control);
    background: transparent;
    line-height: 1.5;
    white-space: nowrap;
    overflow: hidden;
    resize: none;
  }
  /* Whole while they are in it. */
  .link-box textarea:focus {
    white-space: normal;
    word-break: break-all;
  }
  .link-box .secondary {
    flex: none;
  }
  .share a.secondary {
    text-align: center;
    text-decoration: none;
  }
  .share-ways {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-2);
  }
  .share-news {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .profile summary {
    list-style: none;
  }
  .profile summary::-webkit-details-marker {
    display: none;
  }
  .profile summary svg {
    flex: none;
    transition: rotate 150ms var(--_ease);
  }
  .profile[open] summary svg {
    rotate: 90deg;
  }
  .profile dl {
    margin: var(--_space-2) 0 0;
  }
  .profile-datum {
    padding-block: var(--_space-2);
    border-top: 1px solid var(--_line);
  }
  .profile-datum dt {
    color: var(--_muted);
    font-size: 0.8125rem;
  }
  .profile-datum dd span {
    flex: 1 1 6rem;
    min-width: 0;
  }
  .profile-datum dd {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--_space-3);
    margin: 0;
    overflow-wrap: anywhere;
  }
  .profile-datum .quiet {
    flex: none;
    margin-inline-end: calc(-1 * var(--_space-2));
  }
`;

/** What is said of the link: what became of it, or which of its data was copied. */
export interface LinkNews {
  readonly key: AcademyKey;
  readonly of?: AcademyKey;
}

/** How the link of the open certificate is now. */
export interface LinkState {
  /** Something of the certificate is being changed: one thing at a time. */
  readonly busy: boolean;
  /** Whether that is this. */
  readonly turning: boolean;
  /** Why it could not be, when trying again may do. */
  readonly problem: AcademyKey | undefined;
  readonly news: LinkNews | undefined;
}

export interface LinkActions {
  readonly share: (shared: boolean) => void;
  readonly copy: (value: string, of: AcademyKey) => void;
}

/** The page of LinkedIn that shares an address: they open it, and nothing is sent to it before. It reads the words and the picture from the page of the certificate. */
const linkedInShareOf = (url: string): string => `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`;

/**
 * «Compártelo» (ADR-0170 §7), beside the certificate: three steps, to make it public, which its person decides, to copy its link and to show it on LinkedIn, with what the profile of LinkedIn
 * asks for, which LinkedIn does not fill in. Only the first, to make it private, when its link leads nowhere worth sharing. Nothing while there is nothing to decide. Parts: `share`,
 * `share-switch`, `share-hint`, `share-error`, `certificate-link`, `copy-link`, `share-linkedin`, `profile`, `profile-datum`, `copy-datum`, `share-news`.
 */
export function renderCertificateLink(host: AcademyHost, certificate: CustomerCertificate, state: LinkState, actions: LinkActions): TemplateResult | typeof nothing {
  const { publicLink, annulledAt } = certificate;
  if (publicLink === null) return nothing;
  const { shared, url } = publicLink;
  const only = shared && (url === null || annulledAt !== null);
  const hint: AcademyKey = !only ? 'academy.shareHint' : url === null ? 'academy.linkOff' : 'academy.linkOfAnnulled';
  const address = only ? null : url;
  const later = html`<p class="hint">${host.t('academy.whenPublic')}</p>`;
  const copied = state.news?.of === 'academy.certificateLink' && state.news.key === 'academy.copied';
  const first = renderSwitch(host, shared, hint, state, actions);
  return html`<section class="card share" part="share" aria-labelledby="share-title">
    <h3 id="share-title" tabindex="-1">${host.t('academy.shareTitle')}</h3>
    ${only
      ? html`<div class="share-content"><h4>${host.t('academy.stepPublic')}</h4>${first}</div>`
      : html`<ol class="share-steps">
          ${[
            ['academy.stepPublic', first] as const,
            ['academy.stepCopy', address === null ? later : renderAddress(host, address, copied, actions)] as const,
            ['academy.stepLinkedIn', address === null ? later : renderLinkedIn(host, certificate, address, actions)] as const,
          ].map(
            ([title, content], index) => html`<li class="share-step">
              <span class="share-mark" aria-hidden="true">${index + 1}</span>
              <div class="share-content">
                <h4>${host.t(title)}</h4>
                ${content}
              </div>
            </li>`,
          )}
        </ol>`}
    <p class=${copied ? 'share-news visually-hidden' : 'share-news'} part="share-news" role="status">${state.news === undefined ? nothing : host.t(state.news.key, state.news.of === undefined ? {} : { what: host.t(state.news.of) })}</p>
  </section>`;
}

function renderSwitch(host: AcademyHost, shared: boolean, hint: AcademyKey, { busy, turning, problem }: LinkState, actions: LinkActions): TemplateResult {
  return html`<p class="hint" id="share-hint" part="share-hint">${host.t(hint)}</p>
    <label class="switch"
      ><input
        type="checkbox"
        role="switch"
        part="share-switch"
        aria-describedby="share-hint"
        aria-disabled=${busy ? 'true' : 'false'}
        .checked=${live(turning ? !shared : shared)}
        @click=${(event: Event) => (busy ? event.preventDefault() : undefined)}
        @change=${() => actions.share(!shared)}
      /><span>${host.t('academy.isShared')}</span></label
    >
    ${problem === undefined ? nothing : html`<p class="field-error" part="share-error" role="alert">${host.t(problem)}</p>`}`;
}

/** The field shows the whole address while they are in it, and selects it, to be copied by hand. */
function renderAddress(host: AcademyHost, url: string, copied: boolean, { copy }: LinkActions): TemplateResult {
  const whole = (event: Event): void => {
    const field = event.target as HTMLTextAreaElement;
    field.style.height = `${String(field.scrollHeight)}px`; // through the CSSOM, which a page that forbids inline styles allows
    field.select();
  };
  return html`<div class="field">
    <label for="certificate-link">${host.t('academy.certificateLink')}</label>
    <div class="link-box">
      <textarea id="certificate-link" part="certificate-link" rows="1" readonly .value=${url} @focus=${whole} @blur=${(event: Event) => ((event.target as HTMLTextAreaElement).style.height = '')}></textarea>
      <button type="button" class="secondary" part="copy-link" @click=${() => copy(url, 'academy.certificateLink')}>${copied ? html`${check('')}${host.t('academy.copiedShort')}` : host.t('academy.copy')}</button>
    </div>
  </div>`;
}

type Public = Pick<CustomerCertificate, 'title' | 'academyName' | 'earnedOn'>;

function renderLinkedIn(host: AcademyHost, { title, academyName, earnedOn }: Public, url: string, { copy }: LinkActions): TemplateResult {
  const datum = (label: AcademyKey, value: string, copied = true): TemplateResult =>
    html`<div class="profile-datum" part="profile-datum">
      <dt>${host.t(label)}</dt>
      <dd><span>${value}</span>${copied ? html`<button type="button" class="quiet" part="copy-datum" aria-label=${host.t('academy.copyOf', { what: host.t(label) })} @click=${() => copy(value, label)}>${host.t('academy.copy')}</button>` : nothing}</dd>
    </div>`;
  return html`<div class="share-ways">
    <a class="secondary" part="share-linkedin" href=${linkedInShareOf(url)} target="_blank" rel="noopener noreferrer">${host.t('academy.shareOnLinkedIn')}</a>
    <details class="profile" part="profile">
      <summary class="secondary">${chevron('')}${host.t('academy.addToProfile')}</summary>
      <p class="hint">${host.t('academy.profileHint')}</p>
      <dl>
        ${datum('academy.profileName', title)} ${datum('academy.profileIssuer', academyName)}
        ${datum('academy.profileDate', formatMonth(earnedOn, host.language, 'UTC'), false)} ${datum('academy.profileUrl', url)}
      </dl>
    </details>
  </div>`;
}
