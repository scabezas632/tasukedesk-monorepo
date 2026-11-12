import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { InternalRequestTargetsReader } from './ports/internal-request-targets.reader.js';

export interface InternalRequestTargetTopic {
  readonly id: string;
  readonly name: string;
  readonly parentTopicId: string | null;
  readonly depth: number;
}

export interface InternalRequestTarget {
  readonly id: string;
  readonly name: string;
  readonly topics: readonly InternalRequestTargetTopic[];
}

export interface InternalRequestTargets {
  readonly items: readonly InternalRequestTarget[];
}

const byName = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * ADR-0110 §2: the products an agent may open an internal request in, to choose the target: the active products of the organization that receive them, by name, each
 * with its active topics by level and by name within a level (parents before their children, as the customer topics). Any agent of the organization reads them, even
 * one without a role in those products: they show what a target is called and how its topics are named, nothing of its tickets. Any other actor is refused. It writes
 * nothing.
 */
export class ListInternalRequestTargets {
  constructor(private readonly reader: InternalRequestTargetsReader) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<InternalRequestTargets, ProductAdministrationNotAllowedError>> {
    if (query.actor.type !== 'AGENT') return Err(new ProductAdministrationNotAllowedError('PRODUCT_MEMBER'));
    const rows = await this.reader.list();
    const items = [...rows]
      .sort((a, b) => byName.compare(a.name, b.name) || byId(a, b))
      .map((row) => ({
        id: row.id,
        name: row.name,
        topics: [...row.topics]
          .sort((a, b) => a.depth - b.depth || byName.compare(a.name, b.name) || byId(a, b))
          .map(({ id, name, parentTopicId, depth }) => ({ id, name, parentTopicId, depth })),
      }));
    return Ok({ items });
  }
}
