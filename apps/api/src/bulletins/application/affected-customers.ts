import { instantPageBounds, instantPageOf } from '../../shared/application/page-query.js';
import type { PageQuery } from '../../shared/application/page-query.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { FROZEN_PERSON, frozenMarkOf, isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import type { FrozenMark } from '../../shared/kernel/frozen-data.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { BulletinClosedError, BulletinNotAllowedError, BulletinNotAnIncidentError, BulletinNotFoundError } from '../domain/bulletin.errors.js';
import type { Bulletin } from '../domain/bulletin.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';
import type { BulletinReadingDeps } from './bulletin-reading.js';
import type { ListCustomerBulletins } from './customer-bulletins.js';
import { findBulletin } from './find-bulletin.js';
import type { BulletinCustomers } from './ports/bulletin-customers.js';

/** The scheduled task that forgets who said «Me pasa lo mismo» of an incident (ADR-0173 §10). */
export const FORGET_AFFECTED_TASK = 'bulletins.forget-affected';

/** Plans it for a bulletin that was just saved, in the same unit of work: once, however many times it is corrected before that day. */
export async function planForgetting(scheduler: Pick<Scheduler, 'schedule'>, bulletin: Bulletin): Promise<void> {
  const runAt = bulletin.forgetsAffectedAt;
  if (runAt !== null) await scheduler.schedule({ type: FORGET_AFFECTED_TASK, payload: { bulletinId: bulletin.id }, runAt, dedupeKey: `${FORGET_AFFECTED_TASK}:${bulletin.id}` });
}

export interface MarkAffectedDeps {
  readonly bulletins: Pick<ListCustomerBulletins, 'execute'>;
  readonly customers: Pick<BulletinCustomers, 'markAffected'>;
  readonly clock: Clock;
}

/**
 * ADR-0173 §4: «Me pasa lo mismo», which counts a contact once in an open incident. What they can say it of is what their widget shows them, decided by the same reading: anything
 * else, though it exists, is not there. It promises no answer, and it is no event: neither the outbox nor the audit is ever purged (§10).
 */
export class MarkAffected {
  constructor(private readonly deps: MarkAffectedDeps) {}

  async execute({ actor, bulletinId }: { readonly actor: Extract<ActorRef, { type: 'CONTACT' }>; readonly bulletinId: string }): Promise<Result<void, BulletinNotFoundError | BulletinNotAnIncidentError | BulletinClosedError>> {
    const { bulletins, customers, clock } = this.deps;
    const id = canonicalUuid(bulletinId);
    const bulletin = (await bulletins.execute({ actor })).find((shown) => shown.id === id);
    if (bulletin === undefined) return Err(new BulletinNotFoundError());
    if (bulletin.kind !== 'INCIDENT') return Err(new BulletinNotAnIncidentError());
    if (bulletin.closedAt !== null) return Err(new BulletinClosedError());
    if (!bulletin.affected) await customers.markAffected({ contactId: actor.contactId, bulletinId: bulletin.id, at: clock.now() });
    return Ok(undefined);
  }
}

/** Never their address: whoever needs it opens the contact, where it has its own rule (ADR-0057). With their data frozen it does not say who they are (ADR-0191 §5). */
export interface AffectedCustomerView extends FrozenMark {
  readonly contactId: string;
  readonly displayName: string;
  readonly companyName: string | null;
  readonly at: Date;
}

export interface AffectedCustomersView {
  /** How many the actor may see in all the pages. */
  readonly total: number;
  /** How many more said it: those no product of theirs knows, and those already forgotten. */
  readonly others: number;
  readonly items: readonly AffectedCustomerView[];
  readonly nextCursor: string | null;
}

/** ADR-0173 §10: «Quiénes son lo ve solo la mesa de ayuda del producto que conoce a ese contacto; los demás ven la cantidad.» No role gives it, nor publishing. */
export class ListAffectedCustomers {
  constructor(private readonly deps: Pick<BulletinReadingDeps, 'bulletins' | 'companies' | 'customers' | 'helpDesk' | 'policy'>) {}

  async execute({ actor, bulletinId, ...page }: PageQuery & { readonly actor: ActorRef; readonly bulletinId: string }): Promise<Result<AffectedCustomersView, BulletinNotAllowedError | BulletinNotFoundError | InvalidListQueryError>> {
    const { bulletins, companies, customers, helpDesk, policy } = this.deps;
    const allowed = policy.mayRead(actor);
    if (allowed.isErr()) return allowed;
    const productIds = await helpDesk.productsOf(actor);
    if (productIds.length === 0) return Err(new BulletinNotAllowedError());
    const bounds = instantPageBounds(page);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const found = await findBulletin(bulletins, bulletinId);
    if (found.isErr()) return found;
    const { id, affectedTotal } = found.unwrap().toSnapshot();
    const { limit, after } = bounds;
    const known = await customers.affectedOf(id, { productIds, limit: limit + 1, ...(after === undefined ? {} : { after }) });
    const everybody = affectedTotal ?? (await customers.affectedCounts([id])).get(id) ?? 0;
    const { items, nextCursor } = instantPageOf(known.customers, limit);
    const shown = items.map((customer) => (isWithheldFrom(actor, customer) ? { ...customer, displayName: FROZEN_PERSON.displayName, companyId: null } : customer));
    const companyIds = [...new Set(shown.flatMap(({ companyId }) => companyId ?? []))];
    const names = companyIds.length === 0 ? new Map<string, string>() : await companies.namesOf(companyIds);
    return Ok({
      total: known.total,
      others: Math.max(0, everybody - known.total),
      items: shown.map(({ id: contactId, displayName, companyId, at, frozenAt }) => ({ contactId, displayName, companyName: (companyId === null ? undefined : names.get(companyId)) ?? null, at, ...frozenMarkOf(actor, { frozenAt }) })),
      nextCursor,
    });
  }
}

export interface ForgetAffectedDeps {
  readonly bulletins: Pick<BulletinRepository, 'findById' | 'save'>;
  readonly customers: Pick<BulletinCustomers, 'affectedCounts' | 'forgetAffected'>;
  readonly clock: Clock;
}

/**
 * ADR-0173 §10: «Se borra 90 días después del cierre.» How many they were is written on the bulletin first, and only then are they forgotten: cut in between, the next run goes on
 * with the number that was written. An open incident forgets nobody. Asked before that day, it forgets nobody either and answers which day it is.
 */
export class ForgetAffected {
  constructor(private readonly deps: ForgetAffectedDeps) {}

  async execute({ bulletinId }: { readonly bulletinId: string }): Promise<Result<Date | null, ConcurrencyError>> {
    const { bulletins, customers, clock } = this.deps;
    const found = await bulletins.findById(bulletinId);
    if (found.isNone()) return Ok(null);
    const bulletin = found.unwrap();
    const day = bulletin.forgetsAffectedAt;
    if (day !== null) {
      if (day > clock.now()) return Ok(day);
      bulletin.keepAffected((await customers.affectedCounts([bulletin.id])).get(bulletin.id) ?? 0);
      const saved = await bulletins.save(bulletin);
      if (saved.isErr()) return saved;
    }
    if (bulletin.toSnapshot().affectedTotal !== null) await customers.forgetAffected(bulletin.id);
    return Ok(null);
  }
}
