import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { MS_PER_DAY } from '../../shared/kernel/zoned-time.js';
import { InvalidDataRetentionError } from './privacy.errors.js';

/** ADR-0191 §6: from a month to ten years. There is no «keep forever». */
export const RETENTION_MONTHS = { min: 1, max: 120 } as const;
/** The periods nobody chooses. They start with the same confirmation as the others. */
export const FIXED_RETENTION = { discardedTicketDays: 90, contactMonths: 24, deliveredEventDays: 90 } as const;

export interface ProductRetention {
  readonly productId: string;
  readonly ticketMonths: number;
}

export interface RetentionTerms {
  /** Since the ticket was solved or closed. */
  readonly ticketMonths: number;
  /** Since the fact. Of the organization: the trail is not of a product. */
  readonly auditMonths: number;
  /** The products with a period of their own, by id. */
  readonly products: readonly ProductRetention[];
}

export interface DataRetentionSnapshot extends RetentionTerms {
  /** The organization's. */
  readonly id: string;
  readonly version: number;
  /** `null` while nobody saved it: until then nothing is deleted. */
  readonly configuredAt: Date | null;
  readonly configuredBy: string | null;
}

const PROPOSED: RetentionTerms = { ticketMonths: 24, auditMonths: 24, products: [] };

export interface TicketCuts {
  readonly solvedBefore: Date;
  readonly discardedBefore: Date;
  /** Instead of `solvedBefore`, for the products with a period of their own. */
  readonly products: ReadonlyArray<{ readonly productId: string; readonly solvedBefore: Date }>;
}

/** Whatever is older than this is over. */
export interface RetentionCuts {
  readonly tickets: TicketCuts;
  readonly contactsBefore: Date;
  readonly eventsBefore: Date;
  readonly auditBefore: Date;
}

/** The same day and time of an earlier month, or the last day of a shorter one. */
function monthsBefore(now: Date, months: number): Date {
  const [year, month] = [now.getUTCFullYear(), now.getUTCMonth() - months];
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const before = new Date(now);
  before.setUTCFullYear(year, month, Math.min(now.getUTCDate(), last));
  return before;
}
const daysBefore = (now: Date, days: number): Date => new Date(now.getTime() - days * MS_PER_DAY);

export const cutsOf = ({ ticketMonths, auditMonths, products }: RetentionTerms, now: Date): RetentionCuts => ({
  tickets: {
    solvedBefore: monthsBefore(now, ticketMonths),
    discardedBefore: daysBefore(now, FIXED_RETENTION.discardedTicketDays),
    products: products.map((product) => ({ productId: product.productId, solvedBefore: monthsBefore(now, product.ticketMonths) })),
  },
  contactsBefore: monthsBefore(now, FIXED_RETENTION.contactMonths),
  eventsBefore: daysBefore(now, FIXED_RETENTION.deliveredEventDays),
  auditBefore: monthsBefore(now, auditMonths),
});

const isPeriod = (months: number): boolean => Number.isInteger(months) && months >= RETENTION_MONTHS.min && months <= RETENTION_MONTHS.max;

/** The terms as they are kept, or the field that cannot be. The trail is the proof of what happened with the tickets, so it never lasts less than any of them. */
export function termsOf({ ticketMonths, auditMonths, products }: RetentionTerms): Result<RetentionTerms, InvalidDataRetentionError> {
  if (!isPeriod(ticketMonths)) return Err(new InvalidDataRetentionError('ticketMonths'));
  const own = new Map<string, number>();
  for (const product of products) {
    const productId = canonicalUuid(product.productId);
    if (productId === undefined || own.has(productId) || !isPeriod(product.ticketMonths)) return Err(new InvalidDataRetentionError('products'));
    own.set(productId, product.ticketMonths);
  }
  if (!isPeriod(auditMonths) || auditMonths < Math.max(ticketMonths, ...own.values())) return Err(new InvalidDataRetentionError('auditMonths'));
  const byId = [...own].sort(([a], [b]) => (a < b ? -1 : 1));
  return Ok({ ticketMonths, auditMonths, products: byId.map(([productId, months]) => ({ productId, ticketMonths: months })) });
}

/** ADR-0191 §6: how long an organization keeps its tickets and its audit trail. One for each organization, with its id. */
export class DataRetention extends AggregateRoot<string> {
  private constructor(private state: DataRetentionSnapshot) {
    super(state.id, state.version);
  }

  /** What is proposed to whoever never saved it. */
  static none(tenantId: string): DataRetention {
    return new DataRetention({ id: tenantId, version: 0, ...PROPOSED, configuredAt: null, configuredBy: null });
  }

  static fromSnapshot(snapshot: DataRetentionSnapshot): DataRetention {
    return new DataRetention({ ...snapshot });
  }

  get terms(): RetentionTerms {
    const { ticketMonths, auditMonths, products } = this.state;
    return { ticketMonths, auditMonths, products };
  }

  get configuredAt(): Date | null {
    return this.state.configuredAt;
  }

  /** `tickets`: how many it reaches today, as whoever saves it confirmed. `false` when it already was like that. */
  configure(asked: RetentionTerms, tickets: number, ctx: DomainContext): Result<boolean, InvalidDataRetentionError> {
    if (ctx.actor.type !== 'AGENT') throw new Error('Only an agent configures how long data is kept');
    const valid = termsOf(asked);
    if (valid.isErr()) return valid;
    const terms = valid.unwrap();
    const before = new Map(this.state.products.map((product) => [product.productId, product.ticketMonths]));
    const after = new Map(terms.products.map((product) => [product.productId, product.ticketMonths]));
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter((productId) => before.get(productId) !== after.get(productId)).sort();
    const same = changed.length === 0 && terms.ticketMonths === this.state.ticketMonths && terms.auditMonths === this.state.auditMonths;
    if (this.state.configuredAt !== null && same) return Ok(false);
    this.state = { ...this.state, ...terms, configuredAt: ctx.now, configuredBy: ctx.actor.agentId };
    const about = (productId: string | null) => ({ type: 'DataRetention', id: this.id, productId });
    this.record(eventOf('privacy.retention-configured', about(null), { ticketMonths: terms.ticketMonths, auditMonths: terms.auditMonths, tickets }, ctx));
    for (const productId of changed) this.record(eventOf('privacy.product-retention-configured', about(productId), { productId, ticketMonths: after.get(productId) ?? null }, ctx));
    return Ok(true);
  }

  toSnapshot(): DataRetentionSnapshot {
    return { ...this.state };
  }
}
