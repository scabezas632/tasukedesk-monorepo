import { actorSummary } from '../../shared/kernel/actor-ref.js';
import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import {
  BulletinClosedError,
  BulletinIncompleteError,
  BulletinNotPublishedError,
  BulletinPublishedError,
  BulletinUpdateLimitReachedError,
  BulletinUpdateNotFoundError,
  InvalidBulletinDataError,
} from './bulletin.errors.js';

export const BULLETIN_PUBLISHED = 'bulletins.bulletin-published';
export const BULLETIN_UPDATED = 'bulletins.bulletin-updated';
export const BULLETIN_UPDATE_CORRECTED = 'bulletins.update-corrected';
export const BULLETIN_CHANGED = 'bulletins.bulletin-changed';
export const BULLETIN_CLOSED = 'bulletins.bulletin-closed';

const MAX_TITLE = 150;
const MAX_TEXT = 2000;
export const MAX_BULLETIN_UPDATES = 200;

/** ADR-0173 §2: what a bulletin is about. Maintenances arrive with their own delivery. */
export type BulletinKind = 'INCIDENT';
/** In the usual order, which nothing imposes: one being watched may go back to being investigated. */
export type IncidentStage = 'INVESTIGATING' | 'IDENTIFIED' | 'MONITORING' | 'RESOLVED';
/** «Con problemas» or «Caído». */
export type ComponentImpact = 'DEGRADED' | 'DOWN';

export interface AffectedComponent {
  readonly componentId: string;
  readonly impact: ComponentImpact;
}

export interface BulletinUpdateSnapshot {
  readonly id: string;
  readonly stage: IncidentStage;
  /** What the customer reads: never in events or logs. */
  readonly text: string;
  readonly at: Date;
  readonly authorId: string;
  /** When its text was last corrected, once published. */
  readonly editedAt: Date | null;
}

export interface BulletinSnapshot {
  readonly id: string;
  readonly version: number;
  readonly kind: BulletinKind;
  readonly title: string;
  readonly components: readonly AffectedComponent[];
  /** When it started to fail; a draft may not say it. */
  readonly startedAt: Date | null;
  /** The first message, while it is not published. */
  readonly draft: { readonly stage: IncidentStage; readonly text: string } | null;
  /** In the order they were published. */
  readonly updates: readonly BulletinUpdateSnapshot[];
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly publishedAt: Date | null;
  readonly closedAt: Date | null;
}

export interface BulletinDescription {
  readonly title: string;
  readonly components: readonly AffectedComponent[];
}

export interface BulletinDraftInput extends BulletinDescription {
  readonly startedAt: Date | null;
  readonly stage: IncidentStage;
  readonly text: string;
}

export interface BulletinUpdateInput {
  readonly stage: IncidentStage;
  readonly text: string;
}

/** Whether a component can be named: one of the organization that is not archived. */
export type KnownComponent = (componentId: string) => boolean;

const clean = (text: string): string => text.trim().normalize('NFC');

function parseText(raw: string, required: boolean): Result<string, InvalidBulletinDataError> {
  const text = clean(raw);
  return characterCount(text) > MAX_TEXT || (required && text === '') ? Err(new InvalidBulletinDataError('text')) : Ok(text);
}

function parseDescription({ title: raw, components }: BulletinDescription, known: KnownComponent): Result<BulletinDescription, InvalidBulletinDataError> {
  const title = clean(raw);
  if (title === '' || characterCount(title) > MAX_TITLE) return Err(new InvalidBulletinDataError('title'));
  const ids = components.map((c) => c.componentId);
  if (new Set(ids).size !== ids.length || !ids.every(known)) return Err(new InvalidBulletinDataError('components'));
  return Ok({ title, components: components.map(({ componentId, impact }) => ({ componentId, impact })) });
}

function parseDraft(input: BulletinDraftInput, known: KnownComponent): Result<Pick<BulletinSnapshot, 'title' | 'components' | 'startedAt' | 'draft'>, InvalidBulletinDataError> {
  const described = parseDescription(input, known);
  if (described.isErr()) return described;
  if (input.stage === 'RESOLVED') return Err(new InvalidBulletinDataError('stage')); // nothing to tell anybody
  const text = parseText(input.text, false);
  if (text.isErr()) return text;
  return Ok({ ...described.unwrap(), startedAt: input.startedAt, draft: { stage: input.stage, text: text.unwrap() } });
}

const sameComponents = (a: readonly AffectedComponent[], b: readonly AffectedComponent[]): boolean =>
  a.length === b.length && a.every(({ componentId, impact }, i) => b[i]?.componentId === componentId && b[i]?.impact === impact);

const copy = (s: BulletinSnapshot): BulletinSnapshot => ({
  ...s,
  components: s.components.map((c) => ({ ...c })),
  draft: s.draft === null ? null : { ...s.draft },
  updates: s.updates.map((u) => ({ ...u })),
});

/** A stored document that does not satisfy this is corruption, never a business outcome: loading it throws. The message names the rule and nothing of the data. */
function assertSnapshotInvariants({ draft, updates, publishedAt, closedAt }: BulletinSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The bulletin snapshot breaks its invariants: ${rule}`);
  };
  if ((draft === null) !== (publishedAt !== null)) broken('a draft that is published, or neither');
  if ((updates.length > 0) !== (publishedAt !== null)) broken('updates without being published, or none when it is');
  if ((closedAt !== null) !== (updates.at(-1)?.stage === 'RESOLVED')) broken('closed without being resolved, or the other way round');
}

/**
 * An incident told to the customers (ADR-0173 §2). It is born a draft, which only the panel sees; once published every update adds to the others and nothing is taken back: a
 * mistake is corrected, marked as edited, or the incident is closed. Resolving it closes it. Events carry ids and stages only.
 */
export class Bulletin extends AggregateRoot<string> {
  private constructor(private state: BulletinSnapshot) {
    super(state.id, state.version);
  }

  static draft(input: BulletinDraftInput, known: KnownComponent, ctx: DomainContext): Result<Bulletin, InvalidBulletinDataError> {
    const parsed = parseDraft(input, known);
    if (parsed.isErr()) return parsed;
    const author = actorSummary(ctx.actor).id;
    return Ok(new Bulletin({ id: ctx.nextId(), version: 0, kind: 'INCIDENT', ...parsed.unwrap(), updates: [], createdBy: author, createdAt: ctx.now, publishedAt: null, closedAt: null }));
  }

  static fromSnapshot(snapshot: BulletinSnapshot): Bulletin {
    assertSnapshotInvariants(snapshot);
    return new Bulletin(copy(snapshot));
  }

  toSnapshot(): BulletinSnapshot {
    return copy({ ...this.state, version: this.version });
  }

  get isOpen(): boolean {
    return this.state.publishedAt !== null && this.state.closedAt === null;
  }

  get stage(): IncidentStage {
    return (this.state.updates.at(-1) ?? (this.state.draft as BulletinUpdateInput)).stage;
  }

  changeDraft(input: BulletinDraftInput, known: KnownComponent): Result<void, InvalidBulletinDataError | BulletinPublishedError> {
    if (this.state.draft === null) return Err(new BulletinPublishedError());
    const parsed = parseDraft(input, this.keeping(known));
    if (parsed.isErr()) return parsed;
    this.state = { ...this.state, ...parsed.unwrap() };
    return Ok(undefined);
  }

  mayBeDiscarded(): Result<void, BulletinPublishedError> {
    return this.state.draft === null ? Err(new BulletinPublishedError()) : Ok(undefined);
  }

  publish(known: KnownComponent, ctx: DomainContext): Result<void, InvalidBulletinDataError | BulletinIncompleteError | BulletinPublishedError> {
    const { draft, components, kind } = this.state;
    if (draft === null) return Err(new BulletinPublishedError());
    const missing = [...(components.length === 0 ? ['components' as const] : []), ...(draft.text === '' ? ['text' as const] : [])];
    if (missing.length > 0) return Err(new BulletinIncompleteError(missing));
    if (!components.every((c) => known(c.componentId))) return Err(new InvalidBulletinDataError('components'));
    const startedAt = this.state.startedAt ?? ctx.now;
    if (startedAt > ctx.now) return Err(new InvalidBulletinDataError('startedAt'));
    this.state = { ...this.state, startedAt, draft: null, publishedAt: ctx.now, updates: [this.updateOf(draft, ctx)] };
    this.emit(BULLETIN_PUBLISHED, { kind, stage: draft.stage, componentIds: components.map((c) => c.componentId) }, ctx);
    return Ok(undefined);
  }

  /** One more update, which sets the stage. Resolving closes it. */
  post(input: BulletinUpdateInput, ctx: DomainContext): Result<void, InvalidBulletinDataError | BulletinNotPublishedError | BulletinClosedError | BulletinUpdateLimitReachedError> {
    const open = this.assertOpen();
    if (open.isErr()) return open;
    const text = parseText(input.text, true);
    if (text.isErr()) return text;
    // The last place is kept for resolving it: a bulletin that cannot be closed would stay with the customers.
    const limit = input.stage === 'RESOLVED' ? MAX_BULLETIN_UPDATES : MAX_BULLETIN_UPDATES - 1;
    if (this.state.updates.length >= limit) return Err(new BulletinUpdateLimitReachedError(MAX_BULLETIN_UPDATES));
    const update = this.updateOf({ stage: input.stage, text: text.unwrap() }, ctx);
    this.state = { ...this.state, updates: [...this.state.updates, update], closedAt: input.stage === 'RESOLVED' ? ctx.now : null };
    this.emit(BULLETIN_UPDATED, { updateId: update.id, stage: update.stage }, ctx);
    if (input.stage === 'RESOLVED') this.emit(BULLETIN_CLOSED, {}, ctx);
    return Ok(undefined);
  }

  /** The text of a published update, also once it is closed: the customer sees «Editada». */
  correct(updateId: string, raw: string, ctx: DomainContext): Result<void, InvalidBulletinDataError | BulletinUpdateNotFoundError> {
    const current = this.state.updates.find((u) => u.id === updateId);
    if (current === undefined) return Err(new BulletinUpdateNotFoundError());
    const text = parseText(raw, true);
    if (text.isErr()) return text;
    if (text.unwrap() === current.text) return Ok(undefined);
    this.state = { ...this.state, updates: this.state.updates.map((u) => (u.id === updateId ? { ...u, text: text.unwrap(), editedAt: ctx.now } : u)) };
    this.emit(BULLETIN_UPDATE_CORRECTED, { updateId }, ctx);
    return Ok(undefined);
  }

  /** The title and the components of an open one. Of a resolved one, which the customers still read for a day, only the title. */
  describe(input: BulletinDescription, known: KnownComponent, ctx: DomainContext): Result<void, InvalidBulletinDataError | BulletinNotPublishedError | BulletinClosedError> {
    const open = this.assertOpen();
    if (open.isErr() && !(open.unwrapErr() instanceof BulletinClosedError && sameComponents(input.components, this.state.components))) return open;
    if (input.components.length === 0) return Err(new InvalidBulletinDataError('components'));
    const parsed = parseDescription(input, this.keeping(known));
    if (parsed.isErr()) return parsed;
    const next = parsed.unwrap();
    if (next.title === this.state.title && sameComponents(next.components, this.state.components)) return Ok(undefined);
    this.state = { ...this.state, ...next };
    this.emit(BULLETIN_CHANGED, { componentIds: next.components.map((c) => c.componentId) }, ctx);
    return Ok(undefined);
  }

  private assertOpen(): Result<void, BulletinNotPublishedError | BulletinClosedError> {
    if (this.state.publishedAt === null) return Err(new BulletinNotPublishedError());
    return this.state.closedAt === null ? Ok(undefined) : Err(new BulletinClosedError());
  }

  /** What it already names stays, though it was archived meanwhile. */
  private keeping(known: KnownComponent): KnownComponent {
    return (id) => known(id) || this.state.components.some((c) => c.componentId === id);
  }

  private updateOf({ stage, text }: BulletinUpdateInput, ctx: DomainContext): BulletinUpdateSnapshot {
    return { id: ctx.nextId(), stage, text, at: ctx.now, authorId: actorSummary(ctx.actor).id, editedAt: null };
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'Bulletin', id: this.id, productId: null }, { bulletinId: this.id, ...payload }, ctx));
  }
}
