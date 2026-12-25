import type { CustomerCertificate } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { formatMonth } from '../format/dates.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import type { AcademyHost } from './academy-paths.js';
import { chevron } from './icons.js';

export const certificateLinkStyles = css`
  .article-view > .share {
    gap: var(--_space-3);
  }
  .switch {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--_space-1) var(--_space-3);
    min-height: var(--_tap);
    font-weight: 700;
    cursor: pointer;
  }
  /* Beside its words, which break into lines first; under them when a word does not fit. */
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
  .share .hint {
    margin-block-start: calc(-1 * var(--_space-2));
  }
  .share-ways {
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-2);
  }
  .share a.secondary {
    text-align: center;
    text-decoration: none;
  }
  .share-news {
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .profile summary {
    display: flex;
    align-items: center;
    gap: var(--_space-1);
    min-height: var(--_tap);
    border-radius: var(--_radius-sm);
    color: var(--_accent);
    font-weight: 600;
    list-style: none;
    cursor: pointer;
  }
  .profile summary::-webkit-details-marker {
    display: none;
  }
  .profile summary svg {
    flex: none;
    margin-inline-start: calc(-1 * var(--_space-1));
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
  .profile-datum dd {
    display: flex;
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
 * «Hacer público mi certificado» (ADR-0170 §7), under the certificate: whether it is public, which its person decides, and once it is, its link and what the profile of LinkedIn asks for, which
 * LinkedIn does not fill in. Nothing while there is nothing to decide. Parts: `share`, `share-switch`, `share-hint`, `share-error`, `certificate-link`, `copy-link`, `share-linkedin`,
 * `profile`, `profile-datum`, `copy-datum`, `share-news`.
 */
export function renderCertificateLink(host: AcademyHost, { publicLink, annulledAt, title, academyName, earnedOn }: CustomerCertificate, { busy, turning, problem, news }: LinkState, actions: LinkActions): TemplateResult | typeof nothing {
  if (publicLink === null) return nothing;
  const { shared, url } = publicLink;
  const hint: AcademyKey = !shared ? 'academy.shareHint' : url === null ? 'academy.linkOff' : annulledAt === null ? 'academy.shareHint' : 'academy.linkOfAnnulled';
  return html`<div class="card share" part="share">
    <label class="switch"
      ><span>${host.t('academy.share')}</span
      ><input
        type="checkbox"
        role="switch"
        part="share-switch"
        aria-describedby="share-hint"
        aria-disabled=${busy ? 'true' : 'false'}
        .checked=${live(turning ? !shared : shared)}
        @click=${(event: Event) => (busy ? event.preventDefault() : undefined)}
        @change=${() => actions.share(!shared)}
    /></label>
    <p class="hint" id="share-hint" part="share-hint">${host.t(hint)}</p>
    ${problem === undefined ? nothing : html`<p class="field-error" part="share-error" role="alert">${host.t(problem)}</p>`}
    ${url === null || annulledAt !== null ? nothing : renderWays(host, { url, title, academyName, earnedOn }, actions)}
    <p class="share-news" part="share-news" role="status">${news === undefined ? nothing : host.t(news.key, news.of === undefined ? {} : { what: host.t(news.of) })}</p>
  </div>`;
}

type Public = Pick<CustomerCertificate, 'title' | 'academyName' | 'earnedOn'> & { readonly url: string };

function renderWays(host: AcademyHost, { url, title, academyName, earnedOn }: Public, { copy }: LinkActions): TemplateResult {
  const datum = (label: AcademyKey, value: string, copied = true): TemplateResult =>
    html`<div class="profile-datum" part="profile-datum">
      <dt>${host.t(label)}</dt>
      <dd><span>${value}</span>${copied ? html`<button type="button" class="quiet" part="copy-datum" aria-label=${host.t('academy.copyOf', { what: host.t(label) })} @click=${() => copy(value, label)}>${host.t('academy.copy')}</button>` : nothing}</dd>
    </div>`;
  return html`<div class="field">
      <label for="certificate-link">${host.t('academy.certificateLink')}</label>
      <input id="certificate-link" part="certificate-link" type="text" readonly .value=${url} @focus=${(event: Event) => (event.target as HTMLInputElement).select()} />
    </div>
    <div class="share-ways">
      <button type="button" class="secondary" part="copy-link" @click=${() => copy(url, 'academy.certificateLink')}>${host.t('academy.copyLink')}</button>
      <a class="secondary" part="share-linkedin" href=${linkedInShareOf(url)} target="_blank" rel="noopener noreferrer">${host.t('academy.shareOnLinkedIn')}</a>
    </div>
    <details class="profile" part="profile">
      <summary>${chevron('')}${host.t('academy.addToProfile')}</summary>
      <p class="hint">${host.t('academy.profileHint')}</p>
      <dl>
        ${datum('academy.profileName', title)} ${datum('academy.profileIssuer', academyName)}
        ${datum('academy.profileDate', formatMonth(earnedOn, host.language, 'UTC'), false)} ${datum('academy.profileUrl', url)}
      </dl>
    </details>`;
}
