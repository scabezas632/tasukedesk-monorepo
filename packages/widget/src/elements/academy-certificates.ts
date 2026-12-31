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
import type { AcademyHost } from './academy-courses.js';
import { LatestRead, LOADING, reasonOf, renderUnread } from './academy-read.js';
import type { Read } from './academy-read.js';
import { eye, info, lock } from './icons.js';
import { WIDE } from './academy-menu.js';
import { renderBigSheet, renderSmallSheet } from './certificate-sheet.js';
import { renderState } from './state-view.js';

export const certificateStyles = css`
  ${certificateLinkStyles}
  /* Two in a row where each has 17rem, one otherwise. */
  .certificates {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, max(17rem, (100% - 2rem) / 2)), 1fr));
    gap: 2rem;
    max-width: 45rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .certificate-item {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 1fr auto;
    gap: var(--_space-3);
    min-width: 0;
  }
  .certificate-picture {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    cursor: pointer;
  }
  .certificate-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--_space-1);
    min-height: var(--_tap);
  }
  .certificate-actions button {
    min-width: var(--_tap);
  }
  .certificate-state {
    display: flex;
    align-items: center;
    gap: var(--_space-1);
    margin-inline-end: auto;
    color: var(--_muted);
    font-weight: 600;
  }
  .certificate-state svg {
    flex: none;
  }
  /* The sheet, and beside it from 52rem what there is to do with it; without that, the sheet in the middle. */
  .view.certificate-view {
    width: 100%;
    max-width: calc(47.5rem + 29rem + 2 * var(--_space-4));
    margin-inline: auto;
  }
  .certificate-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    gap: var(--_space-5) 2rem;
  }
  .certificate-main {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-3);
  }
  @container ${WIDE} {
    .certificate-layout.with-aside {
      grid-template-columns: minmax(0, 1fr) 27rem;
    }
  }
  .certificate-main > .card {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-3);
    padding: var(--_space-4);
  }
  .annulled,
  .name-changed {
    overflow-wrap: anywhere;
  }
  .certificate-news {
    font-weight: 600;
  }
`;

/** The certificate open, in place of what it was opened from. */
export interface OpenCertificate {
  /** That of its article or its course. */
  readonly id: string;
  /** What it is given for, as what it was opened from says it, until it is read. */
  readonly title: string;
  /** Opened to be shared: once read, the focus goes to what shares it. */
  readonly toShare: boolean;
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
const SHARE = '.share h3';

/** The certificate a customer looks at (ADR-0170 §7). The API issues it the first time it is opened, with the name their product sends. */
export class CertificateViewer extends Overlay<OpenCertificate> {
  private readonly read = new LatestRead();

  see(id: string, title: string, toShare = false): void {
    this.show({ ...QUIET, id, title, toShare, content: LOADING });
    void this.load();
  }

  /** Opens it again, after a failure. */
  retry(): void {
    if (this.open !== undefined) this.see(this.open.id, this.open.title, this.open.toShare);
  }

  close(): void {
    this.read.drop();
    this.show(undefined);
  }

  /** The name was corrected in the product: it is issued again with it. */
  correct(): Promise<void> {
    return this.change('NAME', correctCertificate, () => ({ news: 'academy.nameCorrected' }));
  }

  /** «Es público», or private again. */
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
    else if (open.toShare && content.kind === 'ready' && content.value.publicLink !== null) this.moveTo(SHARE);
    this.show({ ...QUIET, news, id: open.id, title: open.title, toShare: open.toShare, content });
  }
}

/** The way to a certificate. Part `see-certificate`. */
export const renderSeeCertificate = (host: AcademyHost, weight: 'action' | 'secondary', see: (origin: Element) => void, key: AcademyKey = 'academy.seeCertificate'): TemplateResult =>
  html`<button type="button" class=${weight} part="see-certificate" @click=${(event: Event) => see(event.currentTarget as Element)}>${host.t(key)}</button>`;

/** The day something was earned, which the API says as it was where the product is: it is not moved to where it is read. */
export const dayOf = (host: AcademyHost, earnedOn: string): string => formatDay(earnedOn, host.language, 'UTC');

export interface CertificateWays {
  readonly see: (id: string, title: string, origin: Element) => void;
  readonly share: (id: string, title: string, origin: Element) => void;
}

/**
 * «Mis certificados»: those they have, also before they open them. Parts `certificates`, `certificate-item`, `certificate-state`, `certificate-button` and `share-certificate`, and that of the
 * small sheet (`certificate-sheet.ts`).
 */
export function renderCertificateList(host: AcademyHost, items: readonly OfferedCertificate[], ways: CertificateWays): TemplateResult {
  if (items.length === 0) return renderState<AcademyKey>(host, { kind: 'empty', titleKey: 'academy.noCertificatesTitle', textKey: 'academy.noCertificatesText' });
  const severalAcademies = new Set(items.map(({ academyName }) => academyName)).size > 1;
  return html`<ul class="certificates" part="certificates" aria-label=${host.t('academy.myCertificates')}>
    ${items.map((item) => renderItem(host, item, severalAcademies, ways))}
  </ul>`;
}

/** Whether there is one that its person may still make public. */
export const mayBeShared = (items: readonly OfferedCertificate[]): boolean => items.some(({ publicLink, annulledAt }) => publicLink !== null && !publicLink.shared && annulledAt === null);

/** Who listens is told in words what the picture shows. */
function renderItem(host: AcademyHost, item: OfferedCertificate, severalAcademies: boolean, ways: CertificateWays): TemplateResult {
  const { id, title, academyName, earnedOn, annulledAt, name } = item;
  const [heading, see, share] = [`certificate-title-${id}`, `certificate-see-${id}`, `certificate-share-${id}`];
  const said = [...(annulledAt === null ? [host.t('academy.earnedOn', { date: dayOf(host, earnedOn) })] : []), ...(severalAcademies ? [academyName] : [])];
  // The picture is pressed as «Ver» is, which is where the focus comes back to: the keyboard does not stop at it.
  const press = (event: Event): void => ways.see(id, title, (event.currentTarget as Element).parentElement?.querySelector('[part~="certificate-button"]') as Element);
  return html`<li class="certificate-item" part="certificate-item">
    <h3 class="visually-hidden" id=${heading}>${title}</h3>
    ${said.length === 0 ? nothing : html`<p class="visually-hidden">${said.join(' · ')}</p>`}
    <div class="certificate-picture" @click=${press}>
      ${renderSmallSheet(host, { ...item, name: name ?? undefined, date: dayOf(host, earnedOn), annulled: annulledAt !== null })}
    </div>
    <div class="certificate-actions">
      ${renderStateOf(host, item)}
      <button type="button" class="quiet" id=${see} part="certificate-button" aria-labelledby="${see} ${heading}" @click=${(event: Event) => ways.see(id, title, event.currentTarget as Element)}>${host.t('academy.see')}</button>
      ${annulledAt !== null || item.publicLink === null
        ? nothing
        : html`<button type="button" class="secondary" id=${share} part="share-certificate" aria-labelledby="${share} ${heading}" @click=${(event: Event) => ways.share(id, title, event.currentTarget as Element)}>${host.t('academy.shareIt')}</button>`}
    </div>
  </li>`;
}

/** Whether it is public, when there is that to decide, or since when it is not valid. */
export function renderStateOf(host: AcademyHost, { publicLink, annulledAt }: OfferedCertificate): TemplateResult | typeof nothing {
  const state = (icon: TemplateResult, text: string): TemplateResult => html`<p class="certificate-state" part="certificate-state">${icon}${text}</p>`;
  if (annulledAt !== null) return state(info(''), host.t('academy.annulledOn', { date: formatDay(annulledAt, host.language) }));
  if (publicLink === null) return nothing;
  return publicLink.shared ? state(eye(''), host.t('academy.isPublic')) : state(lock(''), host.t('academy.isPrivate'));
}

/**
 * A certificate, in place of what it was opened from, which `crumbs` leads back to. Parts: `header`, `certificate-note`, `certificate-news`, `name-changed`, `correct-name`,
 * `certificate-error`, `annulled`, those of the sheet (`certificate-sheet.ts`) and those of its link (`academy-certificate-link.ts`).
 */
export function renderCertificate(host: AcademyHost, viewer: CertificateViewer, open: OpenCertificate, crumbs: TemplateResult): TemplateResult {
  return html`<div class="view certificate-view">
    ${crumbs}
    <header class="head visually-hidden" part="header"><h2 tabindex="-1">${host.t('academy.yourCertificate')}</h2></header>
    <p class="certificate-news" part="certificate-news" role="status" tabindex="-1">${open.news === undefined ? nothing : host.t(open.news)}</p>
    ${renderContent(host, viewer, open)}
  </div>`;
}

function renderContent(host: AcademyHost, viewer: CertificateViewer, open: OpenCertificate): TemplateResult {
  const { content } = open;
  if (content.kind !== 'ready') return renderUnread(host, content, () => viewer.retry());
  const link = renderLink(host, viewer, open, content.value);
  return html`<div class=${link === nothing ? 'certificate-layout' : 'certificate-layout with-aside'}>
    <div class="certificate-main">${renderBigSheet(host, content.value)} ${renderUnder(host, viewer, open, content.value)}</div>
    ${link}
  </div>`;
}

function renderUnder(host: AcademyHost, viewer: CertificateViewer, open: OpenCertificate, { annulledAt, name, currentName }: CustomerCertificate): TemplateResult {
  if (annulledAt !== null) return html`<p class="annulled" part="annulled">${host.t('academy.annulledText', { date: formatDay(annulledAt, host.language) })}</p>`;
  return currentName !== null && currentName !== name ? renderNameChanged(host, viewer, open, currentName) : html`<p class="note" part="certificate-note">${host.t('academy.certificateNote')}</p>`;
}

const problemOf = ({ problem }: OpenCertificate, of: Change): AcademyKey | undefined => (problem?.of === of ? problem.reason : undefined);

const renderLink = (host: AcademyHost, viewer: CertificateViewer, open: OpenCertificate, certificate: CustomerCertificate): TemplateResult | typeof nothing =>
  renderCertificateLink(
    host,
    certificate,
    { busy: open.changing !== undefined, turning: open.changing === 'LINK', problem: problemOf(open, 'LINK'), news: open.linkNews },
    { share: (shared) => void viewer.share(shared), copy: (value, of) => void viewer.copy(value, of) },
  );

function renderNameChanged(host: AcademyHost, viewer: CertificateViewer, open: OpenCertificate, name: string): TemplateResult {
  const problem = problemOf(open, 'NAME');
  return html`<div class="card completion name-changed" part="name-changed">
    <p>${host.t('academy.nameChanged', { name })}</p>
    <button type="button" class="action" part="correct-name" aria-disabled=${open.changing === undefined ? 'false' : 'true'} @click=${() => void viewer.correct()}>${host.t(open.changing === 'NAME' ? 'academy.correctingName' : 'academy.correctName')}</button>
    ${problem === undefined ? nothing : html`<p class="field-error" part="certificate-error" role="alert">${host.t(problem)}</p>`}
  </div>`;
}
