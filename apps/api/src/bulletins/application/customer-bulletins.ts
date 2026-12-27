import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { isFor } from '../domain/audience.js';
import { isShown } from '../domain/bulletin.js';
import type { BulletinKind, BulletinSnapshot, BulletinStage, ComponentImpact } from '../domain/bulletin.js';
import type { ServiceCatalog } from '../domain/service-catalog.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import { isSeenIn } from '../domain/visibility.js';
import type { WidgetRef } from '../domain/visibility.js';
import type { BulletinCustomers } from './ports/bulletin-customers.js';
import type { BulletinReader } from './ports/bulletin.reader.js';

/** ADR-0173 §4: how long the customers go on seeing what is over. */
const CLOSED_SHOWN_MS = 24 * 60 * 60 * 1000;

/** What a customer reads of a bulletin: never who wrote it, a widget or a product, nor that it is for some companies only or since when it is seen. */
export interface CustomerBulletin {
  readonly id: string;
  readonly kind: BulletinKind;
  readonly title: string;
  readonly stage: BulletinStage;
  /** Only those their widget shows; `groupName` only when it shows more than one group, and `impact` only in an incident. */
  readonly components: ReadonlyArray<{ readonly name: string; readonly groupName: string | null; readonly impact: ComponentImpact | null }>;
  /** Of an incident. */
  readonly startedAt: Date | null;
  /** Of a maintenance. */
  readonly schedule: { readonly startsAt: Date; readonly endsAt: Date } | null;
  readonly publishedAt: Date;
  readonly closedAt: Date | null;
  /** Whether they said «Me pasa lo mismo» of it: what the others said is not theirs to know. */
  readonly affected: boolean;
  /** Newest first. */
  readonly updates: ReadonlyArray<{ readonly id: string; readonly stage: BulletinStage; readonly text: string; readonly at: Date; readonly edited: boolean }>;
}

export interface CustomerBulletinDeps {
  readonly reader: Pick<BulletinReader, 'openInFull' | 'closedSince'>;
  readonly catalogs: Pick<ServiceCatalogRepository, 'findByTenant'>;
  readonly customers: Pick<BulletinCustomers, 'factsOf'>;
  readonly clock: Clock;
}

type Customer = Extract<ActorRef, { type: 'CONTACT' }>;

/** The widget the customer came through is the one of their token, and nothing the request says changes it. */
const widgetOf = (actor: Customer): WidgetRef => ('groupId' in actor ? { kind: 'PRODUCT_GROUP', id: actor.groupId } : { kind: 'PRODUCT', id: actor.productId });

function shownIn(bulletin: BulletinSnapshot, widget: WidgetRef, catalog: ServiceCatalog): Omit<CustomerBulletin, 'affected'> | undefined {
  const { id, kind, title, startedAt, publishedAt, closedAt } = bulletin;
  const components = bulletin.components.flatMap(({ componentId, impact }) => {
    const [visibility, named] = [catalog.effectiveVisibility(componentId), catalog.describe(componentId)];
    return visibility !== undefined && named !== undefined && isSeenIn(visibility, widget) ? [{ name: named.name, groupName: named.groupName, impact }] : [];
  });
  const updates = bulletin.updates.map(({ id, stage, text, at, editedAt }) => ({ id, stage, text, at, edited: editedAt !== null })).reverse();
  const [last] = updates;
  if (components.length === 0 || last === undefined || publishedAt === null) return undefined;
  const { startsAt, endsAt } = bulletin.schedule ?? { startsAt: null, endsAt: null };
  return { id, kind, title, stage: last.stage, components, startedAt, schedule: startsAt === null || endsAt === null ? null : { startsAt, endsAt }, publishedAt, closedAt, updates };
}

/** ADR-0173 §4: the incidents before the maintenances, and what is over after what is not. Of the maintenances to come, the one that starts first. */
const turn = ({ kind, closedAt }: Pick<CustomerBulletin, 'kind' | 'closedAt'>): number => (kind === 'INCIDENT' ? 0 : 2) + (closedAt === null ? 0 : 1);
const inTurn = (a: CustomerBulletin, b: CustomerBulletin): number =>
  turn(a) - turn(b) || (a.closedAt === null && a.schedule !== null && b.schedule !== null ? a.schedule.startsAt.getTime() - b.schedule.startsAt.getTime() : 0);

/**
 * ADR-0173 §2, §3, §4: the bulletins a customer sees in their widget, with those closed in the last 24 hours. The customers of a system must never read those of another: a
 * bulletin comes only when the widget of the token shows one of its components, and it names only those. One for some companies comes only to a contact that Tasuke has in one of
 * them (ADR-0032), whatever the request says. A maintenance comes from the day that was chosen on.
 */
export class ListCustomerBulletins {
  constructor(private readonly deps: CustomerBulletinDeps) {}

  async execute({ actor }: { readonly actor: Customer }): Promise<readonly CustomerBulletin[]> {
    const { reader, catalogs, customers, clock } = this.deps;
    const now = clock.now();
    // One after the other: a bulletin closed between the two readings is in both, never in neither, and what counts is that it was closed.
    const open = await reader.openInFull();
    const closed = await reader.closedSince(new Date(now.getTime() - CLOSED_SHOWN_MS));
    const told = [...open.filter((bulletin) => !closed.some((other) => other.id === bulletin.id)), ...closed].filter((bulletin) => isShown(bulletin, now));
    if (told.length === 0) return []; // most of the time: nothing else is read
    const catalog = await catalogs.findByTenant(actor.tenantId);
    if (catalog.isNone()) return [];
    const widget = widgetOf(actor);
    const { companyId, affectedBy } = await customers.factsOf(actor.contactId);
    const shown = told
      .filter(({ audience }) => isFor(audience, companyId))
      .flatMap((bulletin) => shownIn(bulletin, widget, catalog.unwrap()) ?? [])
      .map((bulletin): CustomerBulletin => ({ ...bulletin, affected: affectedBy.has(bulletin.id) }))
      .sort(inTurn);
    // With one group its name says nothing. One archived since counts while a bulletin still names what it had.
    const groups = new Set([...catalog.unwrap().groupsSeenIn(widget), ...shown.flatMap((bulletin) => bulletin.components.flatMap(({ groupName }) => groupName ?? []))]);
    return groups.size > 1 ? shown : shown.map((bulletin) => ({ ...bulletin, components: bulletin.components.map((component) => ({ ...component, groupName: null })) }));
  }
}
