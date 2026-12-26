import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { isFor } from '../domain/audience.js';
import type { BulletinKind, BulletinSnapshot, ComponentImpact, IncidentStage } from '../domain/bulletin.js';
import type { ServiceCatalog } from '../domain/service-catalog.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import { isSeenIn } from '../domain/visibility.js';
import type { WidgetRef } from '../domain/visibility.js';
import type { BulletinCompanies } from './ports/bulletin-companies.js';
import type { BulletinReader } from './ports/bulletin.reader.js';

/** ADR-0173 §4: how long the customers go on seeing what was resolved. */
const RESOLVED_SHOWN_MS = 24 * 60 * 60 * 1000;

/** What a customer reads of a bulletin: never who wrote it, a widget or a product, nor that it is for some companies only. */
export interface CustomerBulletin {
  readonly id: string;
  readonly kind: BulletinKind;
  readonly title: string;
  readonly stage: IncidentStage;
  /** Only those their widget shows; `groupName` only when it shows more than one group. */
  readonly components: ReadonlyArray<{ readonly name: string; readonly groupName: string | null; readonly impact: ComponentImpact }>;
  readonly startedAt: Date;
  readonly publishedAt: Date;
  readonly closedAt: Date | null;
  /** Newest first. */
  readonly updates: ReadonlyArray<{ readonly id: string; readonly stage: IncidentStage; readonly text: string; readonly at: Date; readonly edited: boolean }>;
}

export interface CustomerBulletinDeps {
  readonly reader: Pick<BulletinReader, 'openInFull' | 'closedSince'>;
  readonly catalogs: Pick<ServiceCatalogRepository, 'findByTenant'>;
  readonly companies: Pick<BulletinCompanies, 'companyOf'>;
  readonly clock: Clock;
}

type Customer = Extract<ActorRef, { type: 'CONTACT' }>;

/** The widget the customer came through is the one of their token, and nothing the request says changes it. */
const widgetOf = (actor: Customer): WidgetRef => ('groupId' in actor ? { kind: 'PRODUCT_GROUP', id: actor.groupId } : { kind: 'PRODUCT', id: actor.productId });

function shownIn(bulletin: BulletinSnapshot, widget: WidgetRef, catalog: ServiceCatalog): CustomerBulletin | undefined {
  const { publishedAt, startedAt } = bulletin;
  const components = bulletin.components.flatMap(({ componentId, impact }) => {
    const [visibility, named] = [catalog.effectiveVisibility(componentId), catalog.describe(componentId)];
    return visibility !== undefined && named !== undefined && isSeenIn(visibility, widget) ? [{ name: named.name, groupName: named.groupName, impact }] : [];
  });
  const updates = bulletin.updates.map(({ id, stage, text, at, editedAt }) => ({ id, stage, text, at, edited: editedAt !== null })).reverse();
  const [last] = updates;
  if (components.length === 0 || last === undefined || publishedAt === null || startedAt === null) return undefined;
  return { id: bulletin.id, kind: bulletin.kind, title: bulletin.title, stage: last.stage, components, startedAt, publishedAt, closedAt: bulletin.closedAt, updates };
}

/**
 * ADR-0173 §3, §4: the bulletins a customer sees in their widget, the open ones first and then those resolved in the last 24 hours, each newest first. The customers of a
 * system must never read those of another: a bulletin comes only when the widget of the token shows one of its components, and it names only those. One for some companies comes
 * only to a contact that Tasuke has in one of them, whatever the token or the request says.
 */
export class ListCustomerBulletins {
  constructor(private readonly deps: CustomerBulletinDeps) {}

  async execute({ actor }: { readonly actor: Customer }): Promise<readonly CustomerBulletin[]> {
    const { reader, catalogs, companies, clock } = this.deps;
    // One after the other: a bulletin resolved between the two readings is in both, never in neither, and what counts is that it was resolved.
    const listed = await reader.openInFull();
    const resolved = await reader.closedSince(new Date(clock.now().getTime() - RESOLVED_SHOWN_MS));
    const open = listed.filter((bulletin) => !resolved.some((other) => other.id === bulletin.id));
    if (open.length + resolved.length === 0) return []; // most of the time: nothing else is read
    const catalog = await catalogs.findByTenant(actor.tenantId);
    if (catalog.isNone()) return [];
    const widget = widgetOf(actor);
    const told = [...open, ...resolved];
    const companyId = told.some(({ audience }) => audience.kind === 'SOME') ? await companies.companyOf(actor.contactId) : null;
    const shown = told.filter(({ audience }) => isFor(audience, companyId)).flatMap((bulletin) => shownIn(bulletin, widget, catalog.unwrap()) ?? []);
    // With one group its name says nothing. One archived since counts while a bulletin still names what it had.
    const groups = new Set([...catalog.unwrap().groupsSeenIn(widget), ...shown.flatMap((bulletin) => bulletin.components.flatMap(({ groupName }) => groupName ?? []))]);
    return groups.size > 1 ? shown : shown.map((bulletin) => ({ ...bulletin, components: bulletin.components.map((component) => ({ ...component, groupName: null })) }));
  }
}
