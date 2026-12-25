import { TasukeApiError } from '@tasuke/sdk';
import type { CustomerCertificate, OfferedCertificate } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { correctCertificate, openCertificate, shareCertificate } from '../api/academy-api.js';
import type { WidgetApi } from '../api/widget-api.js';
import { formatDay } from '../format/dates.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { certificateLinkStyles, renderCertificateLink } from './academy-certificate-link.js';
import type { LinkNews } from './academy-certificate-link.js';
import { Overlay } from './academy-overlay.js';
import type { AcademyHost } from './academy-paths.js';
import { isGone, LatestRead, LOADING, reasonOf } from './academy-read.js';
import type { Read } from './academy-read.js';
import { check, chevron, info } from './icons.js';
import { renderState } from './state-view.js';

export const certificateStyles = css`
  ${certificateLinkStyles}
  /* The one card with the brand of the product: the band and the logo of the panel's header, which are drawn for each other. */
  .article-view > .certificate {
    gap: 0;
    padding: 0;
    overflow: hidden;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .certificate-brand {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: var(--_space-2) var(--_space-3);
    padding: var(--_space-3) var(--_space-4);
    background: var(--_header-bg);
    color: var(--_header-ink);
    font-family: var(--_font-heading);
    font-weight: 800;
  }
  .certificate-logo {
    display: flex;
    max-width: 10rem;
  }
  .certificate-logo img {
    width: auto;
    height: auto;
    max-width: 100%;
    max-height: 2rem;
    object-fit: contain;
  }
  .certificate-logo .logo-light {
    display: var(--_logo-light);
  }
  .certificate-logo .logo-dark {
    display: var(--_logo-dark);
  }
  .certificate-words {
    display: grid;
    gap: var(--_space-1);
    padding: var(--_space-5) var(--_space-4);
  }
  .certificate-words p {
    color: var(--_muted);
    font-size: 0.8125rem;
  }
  .certificate-words :is(.certificate-name, .certificate-title) {
    color: var(--_ink);
    font-family: var(--_font-heading);
    font-weight: 800;
    line-height: 1.25;
    text-wrap: balance;
  }
  .certificate-words .certificate-name {
    margin-block: var(--_space-2) var(--_space-3);
    font-size: 1.5rem;
  }
  .certificate-words .certificate-title {
    margin-block-end: var(--_space-3);
    font-size: 1.0625rem;
  }
  .annulled,
  .name-changed {
    overflow-wrap: anywhere;
  }
  .annulled-title {
    font-weight: 700;
  }
  .certificate-news {
    font-weight: 600;
  }
`;

/** The certificate open, in place of what it was opened from. */
export interface OpenCertificate {
  /** That of its article or its path. */
  readonly id: string;
  readonly content: Read<CustomerCertificate>;
  /** What is being changed of it, one thing at a time. */
  readonly changing: Change | undefined;
  /** Why it could not be, when trying again may do. */
  readonly problem: { readonly of: Change; readonly reason: AcademyKey } | undefined;
  /** What has just become of it. */
  readonly news: AcademyKey | undefined;
  /** And of its link, which is said beside it. */
  readonly linkNews: LinkNews | undefined;
}

/** Its name, which issues it again with the one their account has now, or whether it is public. */
type Change = 'NAME' | 'LINK';

const QUIET = { changing: undefined, problem: undefined, news: undefined, linkNews: undefined } as const;
/** What a certificate cannot be changed for any more: it is opened again, which shows how it is, and what that does not say by itself. */
const CHANGED = new Map<string, AcademyKey | undefined>([
  ['CERTIFICATE_ANNULLED', undefined],
  ['CERTIFICATE_NOT_FOUND', undefined],
  ['CERTIFICATE_LINK_NOT_OFFERED', 'academy.linksNotOffered'],
]);
const NEWS = '[part~="certificate-news"]';

/** The certificate a customer looks at (ADR-0170 §7). The API issues it the first time it is opened, with the name their product sends. */
export class CertificateViewer extends Overlay<OpenCertificate> {
  private readonly read = new LatestRead();

  see(id: string): void {
    this.show({ ...QUIET, id, content: LOADING });
    void this.load();
  }

  /** Opens it again, after a failure. */
  retry(): void {
    if (this.open !== undefined) this.see(this.open.id);
  }

  close(): void {
    this.read.drop();
    this.show(undefined);
  }

  /** The name was corrected in the product: it is issued again with it. */
  correct(): Promise<void> {
    return this.change('NAME', correctCertificate, () => ({ news: 'academy.nameCorrected' }));
  }

  /** «Hacer público mi certificado», or private again. */
  share(shared: boolean): Promise<void> {
    const key = shared ? 'academy.nowPublic' : 'academy.nowPrivate';
    return this.change(
      'LINK',
      (api, id) => shareCertificate(api, id, shared),
      ({ publicLink }) => (publicLink === null ? { news: key } : { linkNews: { key } }), // with nothing left to decide, what they pressed is gone
    );
  }

  /** Something of it, to the clipboard. Where the page may not, it stays in sight to be copied by hand. */
  async copy(value: string, of: AcademyKey): Promise<void> {
    const { open } = this;
    let key: AcademyKey = 'academy.copied';
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      key = 'academy.notCopied'; // the browser refused, or the page is not a secure one and has no clipboard
    }
    if (open === undefined || this.open !== open || open.changing !== undefined) return; // they went on with something that has its own to say
    this.show({ ...open, ...QUIET, linkNews: { key, of } });
  }

  private async change(changing: Change, ask: (api: WidgetApi, id: string) => Promise<CustomerCertificate>, done: (value: CustomerCertificate) => Partial<Pick<OpenCertificate, 'news' | 'linkNews'>>): Promise<void> {
    const [{ api }, { open }] = [this.host, this];
    if (api === undefined || open?.content.kind !== 'ready' || open.changing !== undefined) return;
    const sent: OpenCertificate = { ...open, ...QUIET, changing };
    this.show(sent);
    try {
      const value = await ask(api, open.id);
      if (this.open !== sent) return; // they left
      const said = done(value);
      if (said.news !== undefined) this.moveTo(NEWS);
      this.show({ ...sent, ...QUIET, ...said, content: { kind: 'ready', value } });
    } catch (error) {
      if (this.open !== sent) return;
      if (error instanceof TasukeApiError && CHANGED.has(error.code)) return this.load(CHANGED.get(error.code));
      this.show({ ...sent, ...QUIET, problem: { of: changing, reason: reasonOf(error) } });
    }
  }

  private async load(news?: AcademyKey): Promise<void> {
    const [{ api }, { open }] = [this.host, this];
    if (api === undefined || open === undefined) return;
    const content = await this.read.of(openCertificate(api, open.id));
    if (content === undefined) return; // they left
    if (open.changing !== undefined) this.moveTo(news === undefined ? 'h2' : NEWS);
    this.show({ ...QUIET, news, id: open.id, content });
  }
}

/** The way to a certificate. Part `see-certificate`. */
export const renderSeeCertificate = (host: AcademyHost, weight: 'action' | 'secondary', see: (origin: Element) => void, key: AcademyKey = 'academy.seeCertificate'): TemplateResult =>
  html`<button type="button" class=${weight} part="see-certificate" @click=${(event: Event) => see(event.currentTarget as Element)}>${host.t(key)}</button>`;

/** «Mis certificados»: those they have, also before they open them. Parts `certificates` and `certificate-button`. */
export function renderCertificateList(host: AcademyHost, items: readonly OfferedCertificate[], open: (id: string, row: Element) => void): TemplateResult {
  if (items.length === 0) return renderState<AcademyKey>(host, { kind: 'empty', titleKey: 'academy.noCertificatesTitle', textKey: 'academy.noCertificatesText' });
  const severalAcademies = new Set(items.map(({ academyName }) => academyName)).size > 1;
  return html`<section class="card articles untitled results" part="certificates" aria-label=${host.t('academy.myCertificates')}>
    <ul>
      ${items.map(
        ({ id, title, academyName, earnedOn, annulledAt }) =>
          html`<li>
            <button type="button" class="article-button" part="certificate-button" @click=${(event: Event) => open(id, event.currentTarget as Element)}>
              <span class="article-title">${title}</span> ${severalAcademies ? html`<span class="article-summary">${academyName}</span>` : nothing}
              <span class="article-mark">
                ${annulledAt === null ? html`${check('')}${host.t('academy.earnedOn', { date: dayOf(host, earnedOn) })}` : html`${info('')}${host.t('academy.annulledOn', { date: formatDay(annulledAt, host.language) })}`}
              </span>${chevron('')}
            </button>
          </li>`,
      )}
    </ul>
  </section>`;
}

/** The day something was earned, which the API says as it was where the product is: it is not moved to where it is read. */
const dayOf = (host: AcademyHost, earnedOn: string): string => formatDay(earnedOn, host.language, 'UTC');

/**
 * A certificate, in place of what it was opened from. Parts: `back`, `header`, `certificate`, `certificate-brand`, `certificate-logo`, `certificate-academy`, `certificate-name`,
 * `certificate-title`, `certificate-about`, `certificate-note`, `certificate-news`, `name-changed`, `correct-name`, `certificate-error`, `annulled`, and those of its link
 * (`academy-certificate-link.ts`).
 */
export function renderCertificate(host: AcademyHost, viewer: CertificateViewer, open: OpenCertificate, { text, leave }: { readonly text: string; readonly leave: () => void }): TemplateResult {
  return html`<div class="view article-view">
    <button type="button" class="quiet back" part="back" @click=${leave}>${text}</button>
    <header class="head" part="header"><h2 tabindex="-1">${host.t('academy.yourCertificate')}</h2></header>
    <p class="certificate-news" part="certificate-news" role="status" tabindex="-1">${open.news === undefined ? nothing : host.t(open.news)}</p>
    ${renderContent(host, viewer, open)}
  </div>`;
}

function renderContent(host: AcademyHost, viewer: CertificateViewer, open: OpenCertificate): TemplateResult {
  const { content } = open;
  if (content.kind === 'loading') return renderState<AcademyKey>(host, { kind: 'loading', shape: 'list' });
  if (content.kind === 'error') return renderState<AcademyKey>(host, { kind: 'error', textKey: content.reason, ...(isGone(content.reason) ? { pose: 'searching' } : { retry: () => viewer.retry() }) });
  const { title, annulledAt, name, currentName } = content.value;
  const link = renderLink(host, viewer, open, content.value);
  if (annulledAt !== null) {
    return html`<div class="card annulled" part="annulled">
        <p class="annulled-title">${title}</p>
        <p>${host.t('academy.annulledText', { date: formatDay(annulledAt, host.language) })}</p>
      </div>
      ${link}`;
  }
  const renamed = currentName !== null && currentName !== name;
  return html`${renderCard(host, content.value)} ${renamed ? renderNameChanged(host, viewer, open, currentName) : html`<p class="note" part="certificate-note">${host.t('academy.certificateNote')}</p>`} ${link}`;
}

const problemOf = ({ problem }: OpenCertificate, of: Change): AcademyKey | undefined => (problem?.of === of ? problem.reason : undefined);

const renderLink = (host: AcademyHost, viewer: CertificateViewer, open: OpenCertificate, certificate: CustomerCertificate): TemplateResult | typeof nothing =>
  renderCertificateLink(
    host,
    certificate,
    { busy: open.changing !== undefined, turning: open.changing === 'LINK', problem: problemOf(open, 'LINK'), news: open.linkNews },
    { share: (shared) => void viewer.share(shared), copy: (value, of) => void viewer.copy(value, of) },
  );

/** What it says is said in this order too. */
function renderCard(host: AcademyHost, { academyName, name, title, examNumber, earnedOn, logo }: CustomerCertificate): TemplateResult {
  const about = [dayOf(host, earnedOn), ...(examNumber === null ? [] : [host.t('academy.examVersion', { number: String(examNumber) })])];
  return html`<section class="card certificate" part="certificate" aria-label=${host.t('academy.yourCertificate')}>
    <div class="certificate-brand" part="certificate-brand">
      ${renderLogo(logo)}
      <p part="certificate-academy">${academyName}</p>
    </div>
    <div class="certificate-words">
      <p>${host.t('academy.certificate')}</p>
      <p class="certificate-name" part="certificate-name">${name}</p>
      <p>${host.t(examNumber === null ? 'academy.hasCompleted' : 'academy.hasPassed')}</p>
      <p class="certificate-title" part="certificate-title">${title}</p>
      <p part="certificate-about">${about.join(' · ')}</p>
    </div>
  </section>`;
}

/** The logo of the product, for each theme. The name of the academy is beside it. */
function renderLogo({ light, dark }: CustomerCertificate['logo']): TemplateResult | typeof nothing {
  if (light === null || dark === null) return nothing;
  return html`<span class="certificate-logo" part="certificate-logo"
    >${light === dark ? html`<img src=${light} alt="" />` : html`<img class="logo-light" src=${light} alt="" /><img class="logo-dark" src=${dark} alt="" />`}</span
  >`;
}

function renderNameChanged(host: AcademyHost, viewer: CertificateViewer, open: OpenCertificate, name: string): TemplateResult {
  const problem = problemOf(open, 'NAME');
  return html`<div class="card completion name-changed" part="name-changed">
    <p>${host.t('academy.nameChanged', { name })}</p>
    <button type="button" class="action" part="correct-name" aria-disabled=${open.changing === undefined ? 'false' : 'true'} @click=${() => void viewer.correct()}>${host.t(open.changing === 'NAME' ? 'academy.correctingName' : 'academy.correctName')}</button>
    ${problem === undefined ? nothing : html`<p class="field-error" part="certificate-error" role="alert">${host.t(problem)}</p>`}
  </div>`;
}
