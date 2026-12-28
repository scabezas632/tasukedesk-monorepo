import type { Clock } from '../../shared/kernel/clock.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import { publicPageLocaleOf } from '../../shared/kernel/public-page-locale.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import type { StatusPagesRepository } from '../domain/status-pages.repository.js';
import type { StatusPages } from '../domain/status-pages.js';
import type { BulletinReader } from './ports/bulletin.reader.js';
import type { StatusPageAppearanceDirectory } from './ports/status-page-appearance.js';
import type { StatusPageLinks } from './ports/status-page-links.js';
import { statusPageContent, toldToEverybody } from './status-page-content.js';
import type { StatusPageContent } from './status-page-content.js';

export interface StatusPageReadingDeps {
  readonly pages: Pick<StatusPagesRepository, 'findByTenant'>;
  readonly catalogs: Pick<ServiceCatalogRepository, 'findByTenant'>;
  readonly reader: Pick<BulletinReader, 'openInFull' | 'closedSince'>;
  readonly appearances: StatusPageAppearanceDirectory;
  readonly links: StatusPageLinks;
  readonly clock: Clock;
}

/** The hours of a page without a zone: whoever turned it on had none to say. */
const NO_ZONE = 'UTC';

/** A page that is there. */
export interface ShownStatusPage {
  readonly kind: 'PAGE';
  readonly locale: CustomerLanguage;
  readonly content: StatusPageContent;
  /** With the zone that its hours are written in. */
  readonly appearance: PublicPageAppearance;
  /** When it was read. */
  readonly now: Date;
}

export type StatusPageView =
  /** With its whole address. */
  | (ShownStatusPage & { readonly url: string })
  /** It answers at another address, this one. */
  | { readonly kind: 'MOVED'; readonly url: string }
  /** Off, never there or badly written: it does not say which. */
  | { readonly kind: 'UNAVAILABLE'; readonly locale: CustomerLanguage };

export interface GetStatusPageQuery {
  /** `undefined` when the link names no organization. */
  readonly tenantId: string | undefined;
  /** What the link ends in. */
  readonly slug: string;
  readonly acceptLanguage: string | undefined;
}

/** What a page of the organization shows, on or not; `undefined` without a component to show. */
export async function readStatusPage(deps: Omit<StatusPageReadingDeps, 'pages' | 'links'>, tenantId: string, pages: StatusPages, groupId: string | null, locale: CustomerLanguage): Promise<ShownStatusPage | undefined> {
  const catalog = await deps.catalogs.findByTenant(tenantId);
  if (catalog.isNone()) return undefined;
  const now = deps.clock.now();
  const content = statusPageContent({ pages, catalog: catalog.unwrap().toSnapshot(), told: await toldToEverybody(deps.reader, now) }, groupId);
  if (content === undefined) return undefined;
  const look = await deps.appearances.appearanceOf(tenantId);
  return { kind: 'PAGE', locale, content, appearance: { ...look, timeZone: pages.timeZone ?? NO_ZONE }, now };
}

/** ADR-0173 §8: the public status page of an address, for anybody who has it. It collects nothing of who reads it, and nobody signs in: what is not there never says why. */
export class GetStatusPage {
  constructor(private readonly deps: StatusPageReadingDeps) {}

  async execute({ tenantId, slug, acceptLanguage }: GetStatusPageQuery): Promise<StatusPageView> {
    const locale = publicPageLocaleOf(acceptLanguage);
    const unavailable: StatusPageView = { kind: 'UNAVAILABLE', locale };
    if (tenantId === undefined) return unavailable;
    const pages = await this.deps.pages.findByTenant(tenantId);
    const page = pages.isNone() ? undefined : pages.unwrap().find(slug);
    if (page === undefined) return unavailable;
    const url = `${await this.deps.links.baseOf(tenantId)}${page.slug}`;
    if (page.slug !== slug) return { kind: 'MOVED', url };
    const shown = await readStatusPage(this.deps, tenantId, pages.unwrap(), page.groupId, locale);
    return shown === undefined ? unavailable : { ...shown, url };
  }
}
