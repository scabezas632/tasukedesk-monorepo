import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidTopicDataError, TopicArchivedError } from './topic.errors.js';

export interface TopicSnapshot {
  id: string;
  version: number;
  productId: string;
  /** Free text chosen by a product admin ("Facturación", "Acceso"): never in events or logs. */
  name: string;
  /** A topic in use is archived, never deleted: tickets keep pointing at it. */
  archived: boolean;
}

export interface CreateTopicInput {
  readonly productId: string;
  readonly name: string;
}

export const TOPIC_ADDED = 'products.topic-added';
export const TOPIC_RENAMED = 'products.topic-renamed';
export const TOPIC_ARCHIVED = 'products.topic-archived';

const MAX_NAME = 100;

/** What makes two names "the same topic": letter case, surrounding blanks and the Unicode form of accents do not count. */
export const topicNameKey = (name: string): string => cleanName(name).toLowerCase();

/** A name as it is kept and measured: no surrounding blanks, in one Unicode form, so 100 characters are 100 characters however the accents were typed. */
const cleanName = (name: string): string => name.trim().normalize('NFC');

/**
 * A subject of a product's tickets (ADR-0020: `Topic`, `topicId`, optional when a ticket is created; the word "category"
 * stays reserved for `StatusCategory`). A flat list, so each topic is its own aggregate: the only rule across topics
 * (two active topics of a product never share a name) is backed by a unique index, not by loading the list. Events carry
 * ids only.
 */
export class Topic extends AggregateRoot<string> {
  private constructor(private state: TopicSnapshot) {
    super(state.id, state.version);
  }

  static create(input: CreateTopicInput, ctx: DomainContext): Result<Topic, InvalidTopicDataError> {
    const name = cleanName(input.name);
    if (!isCanonicalUuid(input.productId)) return Err(new InvalidTopicDataError('productId'));
    if (name === '' || name.length > MAX_NAME) return Err(new InvalidTopicDataError('name'));
    const topic = new Topic({ id: ctx.nextId(), version: 0, productId: input.productId, name, archived: false });
    topic.emit(TOPIC_ADDED, ctx);
    return Ok(topic);
  }

  static fromSnapshot(snapshot: TopicSnapshot): Topic {
    return new Topic({ ...snapshot });
  }

  get productId(): string {
    return this.state.productId;
  }

  /** Idempotent: the name it already has changes nothing and records nothing. Whether another active topic has the name is the repository's call. */
  rename(newName: string, ctx: DomainContext): Result<void, InvalidTopicDataError | TopicArchivedError> {
    const name = cleanName(newName);
    if (name === '' || name.length > MAX_NAME) return Err(new InvalidTopicDataError('name'));
    if (this.state.archived) return Err(new TopicArchivedError());
    if (name === this.state.name) return Ok(undefined);
    this.state = { ...this.state, name };
    this.emit(TOPIC_RENAMED, ctx);
    return Ok(undefined);
  }

  /** Idempotent. */
  archive(ctx: DomainContext): Result<void, never> {
    if (this.state.archived) return Ok(undefined);
    this.state = { ...this.state, archived: true };
    this.emit(TOPIC_ARCHIVED, ctx);
    return Ok(undefined);
  }

  toSnapshot(): TopicSnapshot {
    return { ...this.state, version: this.version };
  }

  private emit(type: string, ctx: DomainContext): void {
    const { productId } = this.state;
    this.record(eventOf(type, { type: 'Topic', id: this.id, productId }, { productId, topicId: this.id }, ctx));
  }
}
