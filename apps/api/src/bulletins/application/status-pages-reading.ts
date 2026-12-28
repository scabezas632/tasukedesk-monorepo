import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { publicPageLocaleOf } from '../../shared/kernel/public-page-locale.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { worstState } from '../domain/component-state.js';
import type { ComponentState } from '../domain/component-state.js';
import { ComponentGroupNotFoundError } from '../domain/service-catalog.errors.js';
import type { ServiceCatalogNotAllowedError } from '../domain/service-catalog.errors.js';
import type { ServiceCatalogSnapshot } from '../domain/service-catalog.js';
import { addressAt, GENERAL_STATUS_PAGE, StatusPages } from '../domain/status-pages.js';
import type { StatusPageHistory, StatusPageOf, StatusPagePlace } from '../domain/status-pages.js';
import { readStatusPage } from './get-status-page.js';
import type { ShownStatusPage, StatusPageReadingDeps } from './get-status-page.js';
import type { MonitoringConnectionReader } from './ports/monitoring-connection.reader.js';
import type { ServiceCatalogPolicy } from './service-catalog.policy.js';
import { statusPageContent, toldToEverybody } from './status-page-content.js';

export type StatusPagesReadingDeps = StatusPageReadingDeps & { readonly policy: Pick<ServiceCatalogPolicy, 'mayRead'>; readonly connections: Pick<MonitoringConnectionReader, 'list'> };

/** Where it is, or will be when it is turned on, and what it shows, or would. */
export interface StatusPageSummary extends StatusPagePlace {
  readonly on: boolean;
  readonly url: string;
  /** The names of the components it shows, or would: without any there is no page. */
  readonly components: readonly string[];
  /** The worst of them, by what the page tells. */
  readonly state: ComponentState;
  /** The bulletins it shows: the open ones, those to come too, and those of the last 90 days. */
  readonly openCount: number;
  readonly closedCount: number;
}

export interface StatusPagesView {
  /** What the address of a page without a domain begins with. */
  readonly baseUrl: string;
  /** The names of the domains that a page may have, in the order of the installation. */
  readonly domains: readonly string[];
  readonly timeZone: string | null;
  readonly history: StatusPageHistory;
  /** Whether a monitoring is connected: with one the bars are worth it, since what fails does not wait for somebody to notice it. */
  readonly monitored: boolean;
  readonly general: StatusPageSummary;
  /** In the order of the catalog. */
  readonly groups: ReadonlyArray<StatusPageSummary & { readonly id: string; readonly name: string }>;
  readonly ungrouped: { readonly shown: boolean; readonly components: readonly string[] };
}

type Groups = ReadonlyArray<{ readonly id: string; readonly name: string }>;
const NO_CATALOG: Pick<ServiceCatalogSnapshot, 'groups' | 'components'> = { groups: [], components: [] };

/** The groups that may have a page: an archived one is there only for what named it. */
export const groupsOf = (catalog: Pick<ServiceCatalogSnapshot, 'groups'>): Groups => catalog.groups.filter(({ archived }) => !archived);

/** The page of a group, or the general one (`null`). An id arrives as text: any spelling of it finds its group. */
export function statusPageOf(groupId: string | null, groups: Groups): Result<StatusPageOf, ComponentGroupNotFoundError> {
  if (groupId === null) return Ok(GENERAL_STATUS_PAGE);
  const group = groups.find(({ id }) => id === canonicalUuid(groupId));
  return group === undefined ? Err(new ComponentGroupNotFoundError()) : Ok({ groupId: group.id, name: group.name });
}

/** The catalog of an organization and its pages, those of the groups that are there. */
async function loaded({ pages, catalogs }: Pick<StatusPageReadingDeps, 'pages' | 'catalogs'>, tenantId: string) {
  const [stored, catalog] = await Promise.all([pages.findByTenant(tenantId), catalogs.findByTenant(tenantId)]);
  const found = stored.isSome() ? stored.unwrap() : StatusPages.open(tenantId);
  const facts = { pages: found, catalog: catalog.isSome() ? catalog.unwrap().toSnapshot() : NO_CATALOG };
  found.keepOnly(new Set(groupsOf(facts.catalog).map(({ id }) => id)));
  return facts;
}

/** ADR-0173 §8, §9: the pages of the organization, on or not, with what each one shows or would: for whoever reads the components. */
export class GetStatusPages {
  constructor(private readonly deps: StatusPagesReadingDeps) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<Result<StatusPagesView, ServiceCatalogNotAllowedError>> {
    const allowed = this.deps.policy.mayRead(actor);
    if (allowed.isErr()) return allowed;
    const { reader, connections: monitoring, links } = this.deps;
    const now = this.deps.clock.now();
    const baseOf = (domain: string | null) => links.baseOf(actor.tenantId, domain);
    const [{ pages, catalog }, told, connections, baseUrl, atDomains] = await Promise.all([loaded(this.deps, actor.tenantId), toldToEverybody(reader, now), monitoring.list(), baseOf(null), Promise.all(links.domains.map(baseOf))]);
    const urlOf = (place: StatusPagePlace): string => {
      const { domain, slug } = addressAt(place);
      return `${domain === null ? baseUrl : atDomains[links.domains.indexOf(domain)]}${slug ?? ''}`;
    };
    const summaryOf = (page: StatusPageOf): StatusPageSummary => {
      const content = statusPageContent({ pages, catalog, told, now }, page.groupId);
      const components = content?.systems.flatMap((system) => system.components) ?? [];
      const place = pages.placeOf(page, links.domains);
      return {
        on: pages.isOn(page.groupId), ...place, url: urlOf(place),
        components: components.map(({ name }) => name), state: worstState(components.map(({ state }) => state)),
        openCount: (content?.open.length ?? 0) + (content?.scheduled.length ?? 0), closedCount: content?.past.length ?? 0,
      };
    };
    return Ok({
      baseUrl,
      domains: links.domains,
      timeZone: pages.timeZone,
      history: pages.history,
      monitored: connections.some(({ revokedAt }) => revokedAt === null),
      general: summaryOf(GENERAL_STATUS_PAGE),
      groups: groupsOf(catalog).map(({ id, name }) => ({ id, name, ...summaryOf({ groupId: id, name }) })),
      ungrouped: { shown: pages.showsUngrouped, components: catalog.components.filter(({ archived, groupId }) => !archived && groupId === null).map(({ name }) => name) },
    });
  }
}

export interface PreviewStatusPageQuery {
  readonly actor: ActorRef;
  /** `null`: the general one. */
  readonly groupId: string | null;
  readonly acceptLanguage: string | undefined;
}

/** How a page looks, on or not, before anybody has its link: `undefined` without a component to show, which is when nobody would see it. */
export class PreviewStatusPage {
  constructor(private readonly deps: StatusPagesReadingDeps) {}

  async execute({ actor, groupId, acceptLanguage }: PreviewStatusPageQuery): Promise<Result<{ readonly locale: CustomerLanguage; readonly shown: ShownStatusPage | undefined }, ServiceCatalogNotAllowedError | ComponentGroupNotFoundError>> {
    const allowed = this.deps.policy.mayRead(actor);
    if (allowed.isErr()) return allowed;
    const { pages, catalog } = await loaded(this.deps, actor.tenantId);
    const page = statusPageOf(groupId, groupsOf(catalog));
    if (page.isErr()) return page;
    const locale = publicPageLocaleOf(acceptLanguage);
    const reading = await readStatusPage(this.deps, actor.tenantId, pages, page.unwrap().groupId);
    return Ok({ locale, shown: reading && { kind: 'PAGE', locale, ...reading } });
  }
}
