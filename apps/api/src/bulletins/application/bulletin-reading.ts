import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { PageQuery } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { BulletinNotAllowedError, BulletinNotFoundError } from '../domain/bulletin.errors.js';
import type { BulletinKind, BulletinSnapshot, BulletinStage, BulletinUpdateSnapshot, ComponentImpact } from '../domain/bulletin.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';
import type { Schedule } from '../domain/schedule.js';
import { ServiceCatalog } from '../domain/service-catalog.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import { StatusPages } from '../domain/status-pages.js';
import type { StatusPagesRepository } from '../domain/status-pages.repository.js';
import { isSeenIn } from '../domain/visibility.js';
import { BulletinAlerts } from './alert-reading.js';
import type { AlertReadingDeps, BulletinAlertsRow, BulletinAlertsView } from './alert-reading.js';
import type { BulletinPolicy } from './bulletin.policy.js';
import { findBulletin } from './find-bulletin.js';
import type { BulletinAgentNames } from './ports/bulletin-agent-names.js';
import type { BulletinCompanies, BulletinCompany } from './ports/bulletin-companies.js';
import type { BulletinCustomers } from './ports/bulletin-customers.js';
import type { BulletinHelpDesk } from './ports/bulletin-help-desk.js';
import type { BulletinProducts } from './ports/bulletin-products.js';
import type { BulletinTickets, LinkedProductTickets } from './ports/bulletin-tickets.js';
import type { BulletinReader, PastBulletins } from './ports/bulletin.reader.js';
import type { BulletinWidget, WidgetDirectory } from './ports/widget.directory.js';
import { statusPagesOf } from './status-page-content.js';
import type { StatusPageOfBulletin } from './status-page-content.js';

export interface BulletinReadingDeps extends AlertReadingDeps {
  readonly bulletins: Pick<BulletinRepository, 'findById'>;
  readonly reader: BulletinReader;
  readonly catalogs: ServiceCatalogRepository;
  readonly widgets: WidgetDirectory;
  readonly pages: Pick<StatusPagesRepository, 'findByTenant'>;
  readonly agents: BulletinAgentNames;
  readonly companies: Pick<BulletinCompanies, 'page' | 'namesOf'>;
  readonly customers: Pick<BulletinCustomers, 'affectedCounts' | 'affectedOf'>;
  readonly tickets: BulletinTickets;
  readonly products: BulletinProducts;
  readonly helpDesk: BulletinHelpDesk;
  readonly policy: BulletinPolicy;
}

/** Somebody of the team; the name is `null` when the organization no longer has them. */
export interface BulletinPerson {
  readonly agentId: string;
  readonly displayName: string | null;
}

export interface AffectedComponentView {
  readonly id: string;
  readonly name: string;
  readonly groupName: string | null;
  /** `null` in a maintenance, and in a draft while nobody chose it. */
  readonly impact: ComponentImpact | null;
  /** It cannot be named any more: a draft that names it is not published until it leaves. */
  readonly archived: boolean;
}

export interface BulletinUpdateView {
  readonly id: string;
  readonly stage: BulletinStage;
  readonly text: string;
  readonly at: Date;
  readonly author: BulletinPerson;
  readonly editedAt: Date | null;
}

export interface BulletinRow {
  readonly id: string;
  readonly version: number;
  readonly kind: BulletinKind;
  readonly title: string;
  readonly stage: BulletinStage;
  readonly components: readonly AffectedComponentView[];
  readonly startedAt: Date | null;
  readonly schedule: Schedule | null;
  readonly createdAt: Date;
  /** `null`: the monitoring prepared it (§6). */
  readonly createdBy: BulletinPerson | null;
  /** The monitoring prepared it and nobody saved it since. */
  readonly untouched: boolean;
  /** `null`: a draft, which only the panel sees. */
  readonly publishedAt: Date | null;
  readonly closedAt: Date | null;
  /** When a draft was discarded and by whom (`null`: by nobody); `null` of what was not. `into`: the incident that it was joined to, where its alerts are now. */
  readonly discarded: { readonly at: Date; readonly by: BulletinPerson | null; readonly into: string | null } | null;
  /** How many customers said «Me pasa lo mismo»; `null` of what nobody can say it of: a draft and a maintenance. */
  readonly affectedCount: number | null;
  /** How many tickets are linked to it (§5), for whoever reads it: which ones, only Desk says, to who sees them (§9). `null` in a draft. */
  readonly linkedTicketCount: number | null;
  /** How many companies it is for; `null`: every one. */
  readonly companyCount: number | null;
  readonly lastUpdate: BulletinUpdateView | null;
  /** What the monitoring said of it (§6), for whoever reads it here; `null`: no alert is of it. */
  readonly alerts: BulletinAlertsRow | null;
}

/** What a row and a page say alike. */
type CommonView = Omit<BulletinRow, 'companyCount' | 'lastUpdate' | 'alerts'>;

export interface BulletinView extends CommonView {
  /** The companies it is for, by their name; `null`: every one. */
  readonly companies: readonly BulletinCompany[] | null;
  /** The first message of a draft; `null` once it is published, when it is the first update. */
  readonly draftText: string | null;
  /** In the order they were published. */
  readonly updates: readonly BulletinUpdateView[];
  /** Whether the reader may ask who said that it happens to them too (`ListAffectedCustomers`), and there still is somebody to know of. */
  readonly canSeeAffected: boolean;
  /** The products of the tickets linked to it (§5), the one with the most first; none in a draft. */
  readonly linkedProducts: ReadonlyArray<LinkedProductTickets & { readonly productName: string }>;
  /** Every widget of the organization with the components of this bulletin that it shows: with none, its customers do not see it. */
  readonly widgets: ReadonlyArray<BulletinWidget & { readonly componentIds: readonly string[] }>;
  /** The public pages that are on (§8), where whoever has a link reads it. */
  readonly statusPages: readonly StatusPageOfBulletin[];
  readonly alerts: BulletinAlertsView | null;
}

export interface BulletinListView {
  readonly open: readonly BulletinRow[];
  readonly drafts: readonly BulletinRow[];
  readonly closedCount: number;
  readonly discardedCount: number;
}

type Asking = { readonly actor: ActorRef };

/** Published, and the names of who said that it happens to them too are still kept: they are counted. */
const isCounted = ({ kind, publishedAt, affectedTotal }: BulletinSnapshot): boolean => kind === 'INCIDENT' && publishedAt !== null && affectedTotal === null;

/** Puts what is kept elsewhere into the bulletins: the names of the components and of the people, how many customers each one happens to, how many tickets it has and its alerts. */
class BulletinNames {
  private constructor(
    private readonly catalog: ServiceCatalog,
    private readonly people: ReadonlyMap<string, string>,
    private readonly affected: ReadonlyMap<string, number>,
    private readonly linked: ReadonlyMap<string, number>,
    private readonly alerts: BulletinAlerts,
  ) {}

  static async of(deps: BulletinReadingDeps, tenantId: string, bulletins: readonly BulletinSnapshot[]): Promise<BulletinNames> {
    const agentIds = new Set(bulletins.flatMap((b) => [b.createdBy, b.discarded?.by, ...b.updates.map((u) => u.authorId)]).filter((id) => typeof id === 'string'));
    const counted = bulletins.filter(isCounted).map((b) => b.id);
    const published = bulletins.filter((b) => b.publishedAt !== null).map((b) => b.id);
    const [catalog, people, affected, linked, alerts] = await Promise.all([
      deps.catalogs.findByTenant(tenantId),
      agentIds.size === 0 ? new Map<string, string>() : deps.agents.displayNamesOf([...agentIds]),
      counted.length === 0 ? new Map<string, number>() : deps.customers.affectedCounts(counted),
      published.length === 0 ? new Map<string, number>() : deps.tickets.linkedCounts(published),
      BulletinAlerts.of(deps, bulletins.map((b) => b.id)),
    ]);
    return new BulletinNames(catalog.isSome() ? catalog.unwrap() : ServiceCatalog.open(tenantId), people, affected, linked, alerts);
  }

  row(bulletin: BulletinSnapshot): BulletinRow {
    const last = bulletin.updates.at(-1);
    return {
      ...this.common(bulletin),
      companyCount: bulletin.audience.kind === 'ALL' ? null : bulletin.audience.companyIds.length,
      lastUpdate: last === undefined ? null : this.update(last),
      alerts: this.alerts.row(bulletin),
    };
  }

  view(bulletin: BulletinSnapshot, widgets: readonly BulletinWidget[], pages: StatusPages, companies: ReadonlyMap<string, string>): Omit<BulletinView, 'canSeeAffected' | 'linkedProducts' | 'alerts'> {
    const seenIn = (widget: BulletinWidget): string[] =>
      bulletin.components.flatMap(({ componentId }) => {
        const visibility = this.catalog.effectiveVisibility(componentId);
        return visibility !== undefined && isSeenIn(visibility, widget) ? [componentId] : [];
      });
    return {
      ...this.common(bulletin),
      companies: bulletin.audience.kind === 'ALL' ? null : bulletin.audience.companyIds.flatMap((id) => (companies.has(id) ? [{ id, name: companies.get(id) as string }] : [])),
      draftText: bulletin.draft?.text ?? null,
      updates: bulletin.updates.map((u) => this.update(u)),
      widgets: widgets.map((widget) => ({ ...widget, componentIds: seenIn(widget) })),
      statusPages: statusPagesOf({ pages, catalog: this.catalog.toSnapshot() }, bulletin),
    };
  }

  alertsOf(bulletin: BulletinSnapshot, deps: AlertReadingDeps): Promise<BulletinAlertsView | null> {
    return this.alerts.view(bulletin, this.catalog, deps);
  }

  private common({ id, version, kind, title, startedAt, schedule, createdAt, createdBy, untouched, publishedAt, closedAt, discarded, ...rest }: BulletinSnapshot): CommonView {
    const { stage } = (rest.updates.at(-1) ?? rest.draft) as { readonly stage: BulletinStage };
    const components = rest.components.flatMap(({ componentId, impact }) => {
      const named = this.catalog.describe(componentId);
      return named === undefined ? [] : [{ id: componentId, ...named, impact }];
    });
    const affectedCount = kind === 'MAINTENANCE' || publishedAt === null ? null : (rest.affectedTotal ?? this.affected.get(id) ?? 0);
    const linkedTicketCount = publishedAt === null ? null : (this.linked.get(id) ?? 0);
    return {
      ...{ id, version, kind, title, stage, components, startedAt, schedule, createdAt, untouched, publishedAt, closedAt, affectedCount, linkedTicketCount },
      createdBy: createdBy === null ? null : this.person(createdBy),
      discarded: discarded === null ? null : { at: discarded.at, by: discarded.by === null ? null : this.person(discarded.by), into: discarded.into },
    };
  }

  private update({ authorId, ...update }: BulletinUpdateSnapshot): BulletinUpdateView {
    return { ...update, author: this.person(authorId) };
  }

  private person(agentId: string): BulletinPerson {
    return { agentId, displayName: this.people.get(agentId) ?? null };
  }
}

/** ADR-0173 §9: what any role in Desk reads of the bulletins, drafts included. The closed and the discarded ones are only counted: they have their own pages. */
export class ListBulletins {
  constructor(private readonly deps: BulletinReadingDeps) {}

  async execute({ actor }: Asking): Promise<Result<BulletinListView, BulletinNotAllowedError>> {
    const allowed = this.deps.policy.mayRead(actor);
    if (allowed.isErr()) return allowed;
    const { reader } = this.deps;
    const [open, drafts, closedCount, discardedCount] = await Promise.all([reader.open(), reader.drafts(), reader.countPast('CLOSED'), reader.countPast('DISCARDED')]);
    const names = await BulletinNames.of(this.deps, actor.tenantId, [...open, ...drafts]);
    return Ok({ open: open.map((b) => names.row(b)), drafts: drafts.map((b) => names.row(b)), closedCount, discardedCount });
  }
}

/** What is over, the published ones or the discarded drafts, a page at a time. */
export class ListPastBulletins {
  constructor(private readonly deps: BulletinReadingDeps) {}

  async execute({ actor, state, ...page }: Asking & PageQuery & { readonly state: PastBulletins }): Promise<Result<{ readonly items: readonly BulletinRow[]; readonly nextCursor: string | null }, BulletinNotAllowedError | InvalidListQueryError>> {
    const allowed = this.deps.policy.mayRead(actor);
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds(page);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const { limit, after } = bounds;
    const { items, nextCursor } = pageOf(await this.deps.reader.pastPage(state, { limit: limit + 1, ...(after === undefined ? {} : { after }) }), limit);
    const names = await BulletinNames.of(this.deps, actor.tenantId, items);
    return Ok({ items: items.map((b) => names.row(b)), nextCursor });
  }
}

export class GetBulletin {
  constructor(private readonly deps: BulletinReadingDeps) {}

  async execute({ actor, bulletinId }: Asking & { readonly bulletinId: string }): Promise<Result<BulletinView, BulletinNotAllowedError | BulletinNotFoundError>> {
    const allowed = this.deps.policy.mayRead(actor);
    if (allowed.isErr()) return allowed;
    const found = await findBulletin(this.deps.bulletins, bulletinId);
    if (found.isErr()) return found;
    const bulletin = found.unwrap().toSnapshot();
    const { audience } = bulletin;
    const [names, widgets, pages, companies] = await Promise.all([
      BulletinNames.of(this.deps, actor.tenantId, [bulletin]),
      this.deps.widgets.widgets(),
      this.deps.pages.findByTenant(actor.tenantId),
      audience.kind === 'ALL' ? new Map<string, string>() : this.deps.companies.namesOf(audience.companyIds),
    ]);
    const view = names.view(bulletin, widgets, pages.unwrapOr(StatusPages.open(actor.tenantId)), companies);
    const somebodyToKnow = isCounted(bulletin) && (view.affectedCount ?? 0) > 0;
    const canSeeAffected = somebodyToKnow && (await this.deps.helpDesk.productsOf(actor)).length > 0;
    const [linkedProducts, alerts] = await Promise.all([bulletin.publishedAt === null ? [] : this.linkedProducts(bulletin.id), names.alertsOf(bulletin, this.deps)]);
    return Ok({ ...view, canSeeAffected, linkedProducts, alerts });
  }

  private async linkedProducts(bulletinId: string): Promise<BulletinView['linkedProducts']> {
    const linked = await this.deps.tickets.linkedByProduct(bulletinId);
    const names = await this.deps.products.namesOf(linked.map(({ productId }) => productId));
    return linked
      .flatMap((product) => (names.has(product.productId) ? [{ ...product, productName: names.get(product.productId) as string }] : []))
      .sort((a, b) => b.count - a.count || a.productName.localeCompare(b.productName, 'es'));
  }
}

/** ADR-0173 §2, §9: whoever writes a bulletin chooses who it is for among the names of the companies. A Publicador alone does not read the registry of companies itself. */
export class ListBulletinCompanies {
  constructor(private readonly deps: BulletinReadingDeps) {}

  async execute({ actor, ...page }: Asking & PageQuery): Promise<Result<{ readonly items: readonly BulletinCompany[]; readonly nextCursor: string | null }, BulletinNotAllowedError | InvalidListQueryError>> {
    const allowed = this.deps.policy.mayDraft(actor);
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds(page);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const { limit, after } = bounds;
    return Ok(pageOf(await this.deps.companies.page({ limit: limit + 1, ...(after === undefined ? {} : { after }) }), limit));
  }
}
