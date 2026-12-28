import type { Clock } from '../../shared/kernel/clock.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import { publicPageLocaleOf } from '../../shared/kernel/public-page-locale.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import type { StatusPagesRepository } from '../domain/status-pages.repository.js';
import type { StatusPageAddress, StatusPages } from '../domain/status-pages.js';
import type { BulletinReader } from './ports/bulletin.reader.js';
import type { StatusPageAppearanceDirectory } from './ports/status-page-appearance.js';
import type { StatusPageLinks } from './ports/status-page-links.js';
import { statusPageContent, toldToEverybody, zoneOf } from './status-page-content.js';
import type { StatusPageContent } from './status-page-content.js';

export interface StatusPageReadingDeps {
  readonly pages: Pick<StatusPagesRepository, 'findByTenant'>;
  readonly catalogs: Pick<ServiceCatalogRepository, 'findByTenant'>;
  readonly reader: Pick<BulletinReader, 'openInFull' | 'closedSince'>;
  readonly appearances: StatusPageAppearanceDirectory;
  readonly links: StatusPageLinks;
  readonly clock: Clock;
}

/** What a page shows, whoever reads it: the language is each one's. */
export interface StatusPageReading {
  readonly content: StatusPageContent;
  /** With the zone that its hours are written in. */
  readonly appearance: PublicPageAppearance;
  /** When it was read. */
  readonly now: Date;
}

/** A page that is there. */
export interface ShownStatusPage extends StatusPageReading {
  readonly kind: 'PAGE';
  readonly locale: CustomerLanguage;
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
  readonly address: StatusPageAddress;
  readonly acceptLanguage: string | undefined;
}

/** What a page of the organization shows, on or not; `undefined` without a component to show. `base`: that of the look (`StatusPageAppearanceDirectory`). */
export async function readStatusPage(deps: Omit<StatusPageReadingDeps, 'pages' | 'links'>, tenantId: string, pages: StatusPages, groupId: string | null, base?: string): Promise<StatusPageReading | undefined> {
  const catalog = await deps.catalogs.findByTenant(tenantId);
  if (catalog.isNone()) return undefined;
  const now = deps.clock.now();
  const content = statusPageContent({ pages, catalog: catalog.unwrap().toSnapshot(), told: await toldToEverybody(deps.reader, now), now }, groupId);
  if (content === undefined) return undefined;
  const look = await deps.appearances.appearanceOf(tenantId, base);
  return { content, appearance: { ...look, timeZone: zoneOf(pages) }, now };
}

/** What is at an address: a page, with the address it has. */
interface Found {
  readonly url: string;
  /** The address that was asked for is not that one. */
  readonly moved: boolean;
  readonly reading: StatusPageReading;
}

/** ADR-0173 §8: the public status page of an address, for anybody who has it. It collects nothing of who reads it, and nobody signs in: what is not there never says why. */
export class GetStatusPage {
  /** The readings under way, by address: when something goes down everybody opens the same page at once, and one reading serves them all. None is kept once it ends. */
  private readonly underWay = new Map<string, Promise<Found | undefined>>();

  constructor(private readonly deps: StatusPageReadingDeps) {}

  async execute({ tenantId, address, acceptLanguage }: GetStatusPageQuery): Promise<StatusPageView> {
    const locale = publicPageLocaleOf(acceptLanguage);
    const found = tenantId === undefined ? undefined : await this.shared(tenantId, address);
    if (found === undefined) return { kind: 'UNAVAILABLE', locale };
    const { url, moved, reading } = found;
    return moved ? { kind: 'MOVED', url } : { kind: 'PAGE', locale, url, ...reading };
  }

  private shared(tenantId: string, address: StatusPageAddress): Promise<Found | undefined> {
    const key = JSON.stringify([tenantId, address.domain, address.slug]);
    const underWay = this.underWay.get(key);
    if (underWay !== undefined) return underWay;
    const reading = this.read(tenantId, address).finally(() => this.underWay.delete(key));
    this.underWay.set(key, reading);
    return reading;
  }

  private async read(tenantId: string, asked: StatusPageAddress): Promise<Found | undefined> {
    const { links } = this.deps;
    const pages = await this.deps.pages.findByTenant(tenantId);
    const page = pages.isNone() ? undefined : pages.unwrap().find(asked, links.domains);
    if (page === undefined) return undefined;
    const { domain, slug } = page.address;
    const base = await links.baseOf(tenantId, domain);
    const reading = await readStatusPage(this.deps, tenantId, pages.unwrap(), page.groupId, domain === null ? undefined : base);
    return reading && { url: `${base}${slug ?? ''}`, moved: domain !== asked.domain || slug !== asked.slug, reading };
  }
}
