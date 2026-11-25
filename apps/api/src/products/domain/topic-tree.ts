import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { isCustomFieldRule } from './custom-field-catalog.js';
import type { CustomFieldRule } from './custom-field-catalog.js';
import {
  InvalidTopicDataError,
  TopicArchivedError,
  TopicDepthExceededError,
  TopicHasActiveChildrenError,
  TopicHasChildrenError,
  TopicMoveCycleError,
  TopicNameTakenError,
  TopicNotFoundError,
  TopicParentArchivedError,
  TopicParentNotAvailableError,
} from './topic.errors.js';

/** ADR-0042: a topic tree has at most three levels (two recommended: service and problem). A platform constant, not configurable per product. */
export const MAX_TOPIC_DEPTH = 3;

export interface TopicSnapshot {
  id: string;
  /** `null` for a root topic. A topic of the same tree: a parent belongs to the same product. */
  parentTopicId: string | null;
  /** Free text chosen by a product admin ("Aplicación Mobile", "Problema de Login"): never in events or logs. */
  name: string;
  /** A topic in use is archived, never deleted: tickets keep pointing at it (ADR-0115 deletes only one no ticket has). */
  archived: boolean;
  /**
   * ADR-0118 §4: the rules this topic fixes for custom fields of the product, one per field; a field it does not name inherits from the nearest ancestor
   * that does, else takes its `defaultRule`. Absent when the topic fixes none (every document written before ADR-0118 reads that way).
   */
  fieldRules?: TopicFieldRule[];
}

/** The rule a topic fixes for one custom field (ADR-0118 §4). Which fields exist is the catalog's: the use case checks the field before setting a rule. */
export interface TopicFieldRule {
  fieldId: string;
  rule: CustomFieldRule;
}

export interface TopicTreeSnapshot {
  /** The product id: a product has exactly one topic tree. */
  id: string;
  version: number;
  /** In the order they were added. */
  topics: TopicSnapshot[];
}

/** A topic as it is read: where it sits in the tree (1 for a root). */
export interface TopicView extends TopicSnapshot {
  readonly depth: number;
}

export interface AddTopicInput {
  readonly name: string;
  /** `null` for a root topic. */
  readonly parentTopicId: string | null;
}

export const TOPIC_ADDED = 'products.topic-added';
export const TOPIC_RENAMED = 'products.topic-renamed';
export const TOPIC_MOVED = 'products.topic-moved';
export const TOPIC_ARCHIVED = 'products.topic-archived';
export const TOPIC_RESTORED = 'products.topic-restored';
export const TOPIC_DELETED = 'products.topic-deleted';
export const TOPIC_FIELD_RULE_SET = 'products.topic-field-rule-set';
export const TOPIC_FIELD_RULE_CLEARED = 'products.topic-field-rule-cleared';
export const TOPIC_FIELD_RULES_DROPPED = 'products.topic-field-rules-dropped';

const MAX_NAME = 100;

/** A name as it is kept and measured: no surrounding blanks, in one Unicode form, so 100 characters are 100 characters however the accents were typed. */
const cleanName = (name: string): string => name.trim().normalize('NFC');

/** What makes two names "the same topic": letter case, surrounding blanks and the Unicode form of accents do not count. */
export const topicNameKey = (name: string): string => cleanName(name).toLowerCase();

/**
 * The depth of every topic of a list (1 for a root), or `undefined` when the list is not a tree: a parent outside it or a cycle. Pure, so a reader computes
 * the depth the same way the aggregate does.
 */
export function topicDepths(topics: readonly Pick<TopicSnapshot, 'id' | 'parentTopicId'>[]): Map<string, number> | undefined {
  const parents = new Map(topics.map((t) => [t.id, t.parentTopicId]));
  const depths = new Map<string, number>();
  for (const topic of topics) {
    const path: string[] = [];
    let current: string | null = topic.id;
    while (current !== null && !depths.has(current)) {
      if (path.includes(current) || !parents.has(current)) return undefined;
      path.push(current);
      current = parents.get(current) ?? null;
    }
    const base = current === null ? 0 : (depths.get(current) ?? 0);
    path.reverse().forEach((id, index) => depths.set(id, base + index + 1));
  }
  return depths;
}

/**
 * What a stored tree must satisfy to be a tree (ADR-0042). A document that does not is corruption (a bad write, a manual edit), never a business outcome,
 * so loading it throws instead of handing a use case an aggregate whose invariants no longer hold. The message names the rule and nothing of the data.
 */
function assertSnapshotInvariants(snapshot: TopicTreeSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The topic tree snapshot breaks its invariants: ${rule}`);
  };
  const { topics } = snapshot;
  const byId = new Map(topics.map((t) => [t.id, t]));
  if (byId.size !== topics.length) broken('duplicated topic id');
  if (topics.some((t) => t.parentTopicId !== null && !byId.has(t.parentTopicId))) broken('parent outside the tree');
  const depths = topicDepths(topics) ?? broken('cycle');
  if ([...depths.values()].some((d) => d > MAX_TOPIC_DEPTH)) broken(`a topic deeper than ${MAX_TOPIC_DEPTH} levels`);
  if (topics.some((t) => !t.archived && t.parentTopicId !== null && byId.get(t.parentTopicId)?.archived === true)) broken('an active topic under an archived parent');
  const keys = topics.filter((t) => !t.archived).map((t) => `${t.parentTopicId ?? ''}/${topicNameKey(t.name)}`);
  if (new Set(keys).size !== keys.length) broken('two active topics share a sibling name');
  for (const topic of topics) {
    const rules = topic.fieldRules ?? [];
    if (rules.length === 0 && topic.fieldRules !== undefined) broken('an empty list of field rules');
    if (new Set(rules.map((r) => r.fieldId)).size !== rules.length) broken('two rules of a topic for one field');
    if (!rules.every((r) => isCustomFieldRule(r.rule))) broken('a field rule outside the fixed set');
  }
}

const copyTopic = (t: TopicSnapshot): TopicSnapshot => (t.fieldRules === undefined ? { ...t } : { ...t, fieldRules: t.fieldRules.map((r) => ({ ...r })) });

/**
 * The topics of ONE product (ADR-0042, modifying the topics of ADR-0027): a single aggregate, because its rules span topics (at most three levels, no
 * cycle on a move, a name unique among active siblings, a parent is not archived under active children) and a single document under optimistic
 * concurrency is what keeps two admins from each moving "the other one" under theirs. Its id is the product's: one tree per product, by construction.
 * A topic in use is archived; only one no ticket has is deleted (ADR-0115, checked by the use case), and ids never change nor come back: tickets keep only `topicId`. Any topic of the tree can be a ticket's topic.
 * Events carry ids only.
 */
export class TopicTree extends AggregateRoot<string> {
  private constructor(private state: TopicTreeSnapshot) {
    super(state.id, state.version);
  }

  /** The tree of a product that has no topic yet: version 0, nothing recorded (the first topic added is what stores it). */
  static plant(productId: string): Result<TopicTree, InvalidTopicDataError> {
    if (!isCanonicalUuid(productId)) return Err(new InvalidTopicDataError('productId'));
    return Ok(new TopicTree({ id: productId, version: 0, topics: [] }));
  }

  static fromSnapshot(snapshot: TopicTreeSnapshot): TopicTree {
    assertSnapshotInvariants(snapshot);
    return new TopicTree({ ...snapshot, topics: snapshot.topics.map(copyTopic) });
  }

  get productId(): string {
    return this.id;
  }

  /** A copy of a topic of the tree, archived or not; `undefined` for one that is not of this tree. */
  topic(topicId: string): TopicSnapshot | undefined {
    const topic = this.find(topicId);
    return topic === undefined ? undefined : copyTopic(topic);
  }

  /** The level of a topic (1 for a root); `undefined` for one that is not of this tree. */
  depthOf(topicId: string): number | undefined {
    if (this.find(topicId) === undefined) return undefined;
    let depth = 0;
    for (let current: string | null = topicId; current !== null; current = this.find(current)?.parentTopicId ?? null) depth += 1;
    return depth;
  }

  /** Every topic with its depth, archived ones included, in the order they were added. */
  topics(): TopicView[] {
    return this.state.topics.map((t) => ({ ...copyTopic(t), depth: this.depthOf(t.id) ?? 1 }));
  }

  /** Whether the topic is an ACTIVE topic of this tree: what a ticket may take. */
  isActive(topicId: string): boolean {
    return this.find(topicId)?.archived === false;
  }

  /** The topic and every descendant, archived ones included, the topic first; empty for one that is not of this tree. */
  subtreeOf(topicId: string): string[] {
    if (this.find(topicId) === undefined) return [];
    const ids = [topicId];
    for (let i = 0; i < ids.length; i += 1) ids.push(...this.childrenOf(ids[i] ?? '').map((c) => c.id));
    return ids;
  }

  addTopic(input: AddTopicInput, ctx: DomainContext): Result<string, InvalidTopicDataError | TopicParentNotAvailableError | TopicDepthExceededError | TopicNameTakenError> {
    const name = cleanName(input.name);
    if (name === '' || characterCount(name) > MAX_NAME) return Err(new InvalidTopicDataError('name'));
    const { parentTopicId } = input;
    if (parentTopicId !== null && !this.isActive(parentTopicId)) return Err(new TopicParentNotAvailableError());
    if ((parentTopicId === null ? 0 : (this.depthOf(parentTopicId) ?? 0)) + 1 > MAX_TOPIC_DEPTH) return Err(new TopicDepthExceededError(MAX_TOPIC_DEPTH));
    if (this.siblingNamed(parentTopicId, name) !== undefined) return Err(new TopicNameTakenError());
    const topic: TopicSnapshot = { id: ctx.nextId(), parentTopicId, name, archived: false };
    this.state = { ...this.state, topics: [...this.state.topics, topic] };
    this.emit(TOPIC_ADDED, { topicId: topic.id, parentTopicId }, ctx);
    return Ok(topic.id);
  }

  /** Idempotent: the name it already has changes nothing and records nothing. A change of letter case alone is a rename. */
  renameTopic(topicId: string, newName: string, ctx: DomainContext): Result<void, TopicNotFoundError | InvalidTopicDataError | TopicArchivedError | TopicNameTakenError> {
    const topic = this.find(topicId);
    if (topic === undefined) return Err(new TopicNotFoundError());
    const name = cleanName(newName);
    if (name === '' || characterCount(name) > MAX_NAME) return Err(new InvalidTopicDataError('name'));
    if (topic.archived) return Err(new TopicArchivedError());
    if (name === topic.name) return Ok(undefined);
    const holder = this.siblingNamed(topic.parentTopicId, name);
    if (holder !== undefined && holder.id !== topicId) return Err(new TopicNameTakenError());
    this.replace(topicId, { name });
    this.emit(TOPIC_RENAMED, { topicId }, ctx);
    return Ok(undefined);
  }

  /**
   * Changes the parent of a topic (`null`: a root); its whole subtree moves with it and keeps its ids. Refused when it would make a cycle or leave any
   * topic of the subtree deeper than `MAX_TOPIC_DEPTH`, archived descendants included (restoring them later must not break the limit). Idempotent.
   */
  moveTopic(
    topicId: string,
    parentTopicId: string | null,
    ctx: DomainContext,
  ): Result<void, TopicNotFoundError | TopicArchivedError | TopicParentNotAvailableError | TopicMoveCycleError | TopicDepthExceededError | TopicNameTakenError> {
    const topic = this.find(topicId);
    if (topic === undefined) return Err(new TopicNotFoundError());
    if (topic.archived) return Err(new TopicArchivedError());
    if (topic.parentTopicId === parentTopicId) return Ok(undefined);
    const subtree = this.subtreeOf(topicId);
    if (parentTopicId !== null && subtree.includes(parentTopicId)) return Err(new TopicMoveCycleError());
    if (parentTopicId !== null && !this.isActive(parentTopicId)) return Err(new TopicParentNotAvailableError());
    const height = Math.max(...subtree.map((id) => (this.depthOf(id) ?? 0) - (this.depthOf(topicId) ?? 0) + 1));
    const newDepth = (parentTopicId === null ? 0 : (this.depthOf(parentTopicId) ?? 0)) + 1;
    if (newDepth + height - 1 > MAX_TOPIC_DEPTH) return Err(new TopicDepthExceededError(MAX_TOPIC_DEPTH));
    if (this.siblingNamed(parentTopicId, topic.name) !== undefined) return Err(new TopicNameTakenError());
    const fromParentTopicId = topic.parentTopicId;
    this.replace(topicId, { parentTopicId });
    this.emit(TOPIC_MOVED, { topicId, fromParentTopicId, toParentTopicId: parentTopicId }, ctx);
    return Ok(undefined);
  }

  /** Idempotent. A topic with active children is refused: whoever administers archives or moves them first, and sees the impact. */
  archiveTopic(topicId: string, ctx: DomainContext): Result<void, TopicNotFoundError | TopicHasActiveChildrenError> {
    const topic = this.find(topicId);
    if (topic === undefined) return Err(new TopicNotFoundError());
    if (topic.archived) return Ok(undefined);
    if (this.childrenOf(topicId).some((c) => !c.archived)) return Err(new TopicHasActiveChildrenError());
    this.replace(topicId, { archived: true });
    this.emit(TOPIC_ARCHIVED, { topicId }, ctx);
    return Ok(undefined);
  }

  /** Idempotent. Needs an active parent, and its name must still be free among its active siblings. */
  restoreTopic(topicId: string, ctx: DomainContext): Result<void, TopicNotFoundError | TopicParentArchivedError | TopicNameTakenError> {
    const topic = this.find(topicId);
    if (topic === undefined) return Err(new TopicNotFoundError());
    if (!topic.archived) return Ok(undefined);
    if (topic.parentTopicId !== null && !this.isActive(topic.parentTopicId)) return Err(new TopicParentArchivedError());
    if (this.siblingNamed(topic.parentTopicId, topic.name) !== undefined) return Err(new TopicNameTakenError());
    this.replace(topicId, { archived: false });
    this.emit(TOPIC_RESTORED, { topicId }, ctx);
    return Ok(undefined);
  }

  /**
   * ADR-0115 §2: removes a topic, active or archived, that has no children (archived ones count: no cascade over a subtree). Whether a ticket has it is the use
   * case's check, in the same unit of work. Records the topic and the parent it hung from.
   */
  deleteTopic(topicId: string, ctx: DomainContext): Result<void, TopicNotFoundError | TopicHasChildrenError> {
    const topic = this.find(topicId);
    if (topic === undefined) return Err(new TopicNotFoundError());
    if (this.childrenOf(topicId).length > 0) return Err(new TopicHasChildrenError());
    this.state = { ...this.state, topics: this.state.topics.filter((t) => t.id !== topicId) };
    this.emit(TOPIC_DELETED, { topicId, parentTopicId: topic.parentTopicId }, ctx);
    return Ok(undefined);
  }

  /**
   * ADR-0118 §4: fixes the rule of a custom field on a topic, replacing the one it had. The topic is active (an archived one is history); whether the field is an
   * active MANUAL field of the product is the use case's check against the catalog. Idempotent.
   */
  setFieldRule(topicId: string, fieldId: string, rule: string, ctx: DomainContext): Result<void, TopicNotFoundError | TopicArchivedError | InvalidTopicDataError> {
    const topic = this.find(topicId);
    if (topic === undefined) return Err(new TopicNotFoundError());
    if (!isCustomFieldRule(rule)) return Err(new InvalidTopicDataError('rule'));
    if (topic.archived) return Err(new TopicArchivedError());
    const rules = topic.fieldRules ?? [];
    const from = rules.find((r) => r.fieldId === fieldId)?.rule ?? null;
    if (from === rule) return Ok(undefined);
    const fieldRules = rules.some((r) => r.fieldId === fieldId) ? rules.map((r) => (r.fieldId === fieldId ? { fieldId, rule } : r)) : [...rules, { fieldId, rule }];
    this.replace(topic.id, { fieldRules });
    this.emit(TOPIC_FIELD_RULE_SET, { topicId: topic.id, fieldId, from, to: rule }, ctx); // from/to: what the audit trail keeps
    return Ok(undefined);
  }

  /** ADR-0118 §9 «Volver a heredar»: the topic stops fixing the rule of a field, which inherits again. Idempotent; allowed on an archived topic too. */
  clearFieldRule(topicId: string, fieldId: string, ctx: DomainContext): Result<void, TopicNotFoundError> {
    const topic = this.find(topicId);
    if (topic === undefined) return Err(new TopicNotFoundError());
    const rules = topic.fieldRules ?? [];
    if (!rules.some((r) => r.fieldId === fieldId)) return Ok(undefined);
    this.replaceRules(topic.id, rules.filter((r) => r.fieldId !== fieldId));
    this.emit(TOPIC_FIELD_RULE_CLEARED, { topicId: topic.id, fieldId }, ctx);
    return Ok(undefined);
  }

  /** ADR-0118 §4: archiving a field drops its rules from every topic, archived ones included. Records how many, once; nothing when there were none. */
  dropFieldRules(fieldId: string, ctx: DomainContext): void {
    const holders = this.state.topics.filter((t) => (t.fieldRules ?? []).some((r) => r.fieldId === fieldId));
    if (holders.length === 0) return;
    for (const topic of holders) this.replaceRules(topic.id, (topic.fieldRules ?? []).filter((r) => r.fieldId !== fieldId));
    this.emit(TOPIC_FIELD_RULES_DROPPED, { fieldId, count: holders.length }, ctx);
  }

  /**
   * ADR-0120 §5 «Unificar»: the rules every topic (archived ones included) fixes for the field `from` become rules for `to`, keeping each topic's rule, so the
   * organization field that replaces a field of the product keeps the product's topic rules. A topic that already has a rule for `to` keeps that one. Answers how
   * many topics changed; records nothing (the unification records its counts). Idempotent: a second call changes nothing.
   */
  moveFieldRules(from: string, to: string): number {
    const holders = this.state.topics.filter((t) => (t.fieldRules ?? []).some((r) => r.fieldId === from));
    for (const topic of holders) {
      const rules = topic.fieldRules ?? [];
      const kept = rules.some((r) => r.fieldId === to);
      this.replaceRules(topic.id, kept ? rules.filter((r) => r.fieldId !== from) : rules.map((r) => (r.fieldId === from ? { fieldId: to, rule: r.rule } : r)));
    }
    return holders.length;
  }

  toSnapshot(): TopicTreeSnapshot {
    return { ...this.state, version: this.version, topics: this.state.topics.map(copyTopic) };
  }

  private find(topicId: string): TopicSnapshot | undefined {
    return this.state.topics.find((t) => t.id === topicId);
  }

  private childrenOf(topicId: string): TopicSnapshot[] {
    return this.state.topics.filter((t) => t.parentTopicId === topicId);
  }

  /** The ACTIVE topic under that parent (`null`: the roots) with that name, compared by `topicNameKey`. */
  private siblingNamed(parentTopicId: string | null, name: string): TopicSnapshot | undefined {
    const key = topicNameKey(name);
    return this.state.topics.find((t) => !t.archived && t.parentTopicId === parentTopicId && topicNameKey(t.name) === key);
  }

  private replace(topicId: string, change: Partial<TopicSnapshot>): void {
    this.state = { ...this.state, topics: this.state.topics.map((t) => (t.id === topicId ? { ...t, ...change } : t)) };
  }

  /** A topic with no rule left holds none: the key goes away, as in a document written before ADR-0118. */
  private replaceRules(topicId: string, fieldRules: TopicFieldRule[]): void {
    this.state = {
      ...this.state,
      topics: this.state.topics.map((t) => {
        if (t.id !== topicId) return t;
        const rest: TopicSnapshot = { id: t.id, parentTopicId: t.parentTopicId, name: t.name, archived: t.archived };
        return fieldRules.length === 0 ? rest : { ...rest, fieldRules };
      }),
    };
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'TopicTree', id: this.id, productId: this.id }, { productId: this.id, ...payload }, ctx));
  }
}
