import { actorSummary } from '../../shared/kernel/actor-ref.js';
import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { copyAudience, MAX_AUDIENCE_COMPANIES, sameAudience } from './audience.js';
import type { Audience } from './audience.js';
import {
  BulletinClosedError,
  BulletinDiscardedError,
  BulletinIncompleteError,
  BulletinNotPublishedError,
  BulletinPublishedError,
  BulletinUpdateLimitReachedError,
  BulletinUpdateNotFoundError,
  InvalidBulletinDataError,
} from './bulletin.errors.js';
import { wordsForCustomers } from './prepared-draft.js';
import { copySchedule, sameSchedule, wrongHour } from './schedule.js';
import type { Schedule } from './schedule.js';

export const BULLETIN_PUBLISHED = 'bulletins.bulletin-published';
export const BULLETIN_UPDATED = 'bulletins.bulletin-updated';
export const BULLETIN_UPDATE_CORRECTED = 'bulletins.update-corrected';
export const BULLETIN_CHANGED = 'bulletins.bulletin-changed';
export const BULLETIN_CLOSED = 'bulletins.bulletin-closed';

const MAX_TITLE = 150;
const MAX_TEXT = 2000;
export const MAX_BULLETIN_UPDATES = 200;
/** ADR-0173 §10: how long it is known, once it is over, who said that it happens to them too. */
const AFFECTED_KEPT_MS = 90 * 24 * 60 * 60 * 1000;

/** ADR-0173 §2: something fails now, or it will stop for a while on purpose. */
export type BulletinKind = 'INCIDENT' | 'MAINTENANCE';
/** Of each kind, in the usual order, which nothing imposes: one being watched may go back to being investigated. The last one closes it. */
export type IncidentStage = 'INVESTIGATING' | 'IDENTIFIED' | 'MONITORING' | 'RESOLVED';
export type MaintenanceStage = 'SCHEDULED' | 'IN_PROGRESS' | 'FINISHED';
export type BulletinStage = IncidentStage | MaintenanceStage;
const STAGES: Readonly<Record<BulletinKind, readonly BulletinStage[]>> = { INCIDENT: ['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED'], MAINTENANCE: ['SCHEDULED', 'IN_PROGRESS', 'FINISHED'] };
const closes = (stage: BulletinStage): boolean => stage === 'RESOLVED' || stage === 'FINISHED';
/** «Con problemas» or «Caído». */
export type ComponentImpact = 'DEGRADED' | 'DOWN';

export interface AffectedComponent {
  readonly componentId: string;
  /** Only an incident says it: `null` in a maintenance, which stops what works, and in a draft while nobody chose it. */
  readonly impact: ComponentImpact | null;
}

export interface BulletinUpdateSnapshot {
  readonly id: string;
  readonly stage: BulletinStage;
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
  /** Empty only in the draft of an alert, while nobody wrote it. */
  readonly title: string;
  readonly components: readonly AffectedComponent[];
  readonly audience: Audience;
  /** When it started to fail: a draft may not say it, and a maintenance never does. */
  readonly startedAt: Date | null;
  /** Only of a maintenance, with both of its hours once it is published. */
  readonly schedule: Schedule | null;
  /** The first message, while it is not published: of a discarded one too. */
  readonly draft: { readonly stage: BulletinStage; readonly text: string } | null;
  /** In the order they were published. */
  readonly updates: readonly BulletinUpdateSnapshot[];
  /** `null`: the monitoring prepared it, and then it is an incident. */
  readonly createdBy: string | null;
  /** The monitoring prepared it and nobody saved it since: its alerts still write in it (ADR-0173 §6). */
  readonly untouched: boolean;
  readonly createdAt: Date;
  readonly publishedAt: Date | null;
  readonly closedAt: Date | null;
  /** How many customers said that it happens to them too, once it was forgotten who they are: `null` until then, when they are counted, and always of a maintenance. */
  readonly affectedTotal: number | null;
  /** When a draft was discarded and by whom: `null`, by nobody. It stays as it was (ADR-0173 §6). `into`: the incident it was joined to, `null` when nobody joined it. */
  readonly discarded: { readonly at: Date; readonly by: string | null; readonly into: string | null } | null;
}

interface Described {
  readonly title: string;
  readonly audience: Audience;
}

export interface IncidentDescription extends Described {
  readonly kind: 'INCIDENT';
  readonly components: ReadonlyArray<{ readonly componentId: string; readonly impact: ComponentImpact }>;
}

export interface MaintenanceDescription extends Described {
  readonly kind: 'MAINTENANCE';
  readonly components: ReadonlyArray<{ readonly componentId: string }>;
  readonly schedule: Schedule;
}

/** What a bulletin says besides its updates. */
export type BulletinDescription = IncidentDescription | MaintenanceDescription;

export interface IncidentDraftInput extends Described {
  readonly kind: 'INCIDENT';
  /** `impact`: `null` while nobody chose it. */
  readonly components: ReadonlyArray<{ readonly componentId: string; readonly impact: ComponentImpact | null }>;
  readonly startedAt: Date | null;
  readonly stage: IncidentStage;
  readonly text: string;
}

/** It is born «Programada». */
export interface MaintenanceDraftInput extends MaintenanceDescription {
  readonly text: string;
}

export type BulletinDraftInput = IncidentDraftInput | MaintenanceDraftInput;

/** The name of a component as the customers know it, or `undefined` once it is archived. */
export type NameOfComponent = (componentId: string) => string | undefined;

/** What is known of an incident by an alert (ADR-0173 §6). */
export interface IncidentToPrepare {
  /** None when no service of the alert has one. */
  readonly componentIds: readonly string[];
  readonly nameOf: NameOfComponent;
  /** When the alert fired. */
  readonly startedAt: Date;
}

export interface BulletinUpdateInput {
  readonly stage: BulletinStage;
  readonly text: string;
}

/** An hour of a maintenance at which somebody has to say what happened: that it began, or that it ended. */
export interface MaintenanceReminder {
  readonly moment: 'START' | 'END';
  readonly at: Date;
}

/** What a bulletin can name of the organization: a component that is not archived, and a company. */
export interface Nameable {
  readonly component: (componentId: string) => boolean;
  readonly company: (companyId: string) => boolean;
}

const clean = (text: string): string => text.trim().normalize('NFC');

function parseText(raw: string, required: boolean): Result<string, InvalidBulletinDataError> {
  const text = clean(raw);
  return characterCount(text) > MAX_TEXT || (required && text === '') ? Err(new InvalidBulletinDataError('text')) : Ok(text);
}

/** Each once, and all of them known. */
const nameable = (ids: readonly string[], known: (id: string) => boolean): boolean => new Set(ids).size === ids.length && ids.every(known);

type Description = Pick<BulletinSnapshot, 'kind' | 'title' | 'components' | 'audience' | 'schedule'>;

/** A description of either kind as a bulletin keeps it, not checked yet. */
const asKept = (input: BulletinDescription | BulletinDraftInput): Description => ({
  kind: input.kind,
  title: clean(input.title),
  components: input.kind === 'INCIDENT' ? input.components.map(({ componentId, impact }) => ({ componentId, impact })) : input.components.map(({ componentId }) => ({ componentId, impact: null })),
  audience: copyAudience(input.audience),
  schedule: input.kind === 'INCIDENT' ? null : copySchedule(input.schedule),
});

function check({ title, components, audience, schedule }: Description, known: Nameable, mayLackTitle = false): Result<void, InvalidBulletinDataError> {
  if ((title === '' && !mayLackTitle) || characterCount(title) > MAX_TITLE) return Err(new InvalidBulletinDataError('title'));
  if (!nameable(components.map((c) => c.componentId), known.component)) return Err(new InvalidBulletinDataError('components'));
  if (audience.kind === 'SOME' && (audience.companyIds.length > MAX_AUDIENCE_COMPANIES || !nameable(audience.companyIds, known.company))) return Err(new InvalidBulletinDataError('audience'));
  const wrong = schedule === null ? undefined : wrongHour(schedule);
  return wrong === undefined ? Ok(undefined) : Err(new InvalidBulletinDataError(wrong));
}

function parseDraft(input: BulletinDraftInput, known: Nameable, mayLackTitle = false): Result<Description & Pick<BulletinSnapshot, 'startedAt' | 'draft'>, InvalidBulletinDataError> {
  const description = asKept(input);
  const checked = check(description, known, mayLackTitle);
  if (checked.isErr()) return checked;
  const { stage, startedAt } = input.kind === 'INCIDENT' ? input : { stage: 'SCHEDULED' as const, startedAt: null };
  if (closes(stage)) return Err(new InvalidBulletinDataError('stage')); // nothing to tell anybody
  const text = parseText(input.text, false);
  if (text.isErr()) return text;
  return Ok({ ...description, startedAt, draft: { stage, text: text.unwrap() } });
}

/** What the monitoring writes of an incident. It does not say how bad each component is: an alert does not know it. */
function prepared(componentIds: readonly string[], nameOf: NameOfComponent): Pick<BulletinSnapshot, 'title' | 'components' | 'draft'> {
  const living = [...new Set(componentIds)].flatMap((componentId) => {
    const name = nameOf(componentId);
    return name === undefined ? [] : [{ componentId, name }];
  });
  const { title, text } = wordsForCustomers(living.map(({ name }) => name), MAX_TITLE);
  return { title, components: living.map(({ componentId }) => ({ componentId, impact: null })), draft: { stage: 'INVESTIGATING', text } };
}

const sameComponents = (a: readonly AffectedComponent[], b: readonly AffectedComponent[]): boolean =>
  a.length === b.length && a.every(({ componentId, impact }, i) => b[i]?.componentId === componentId && b[i]?.impact === impact);

/** How much a person worked on it: 2, they wrote it; 1, they saved what the monitoring prepared; 0, nobody did. */
const workOn = ({ createdBy, untouched }: BulletinSnapshot): 0 | 1 | 2 => (createdBy !== null ? 2 : untouched ? 0 : 1);

/** For some companies, and none was chosen. */
const isForNobody = (audience: Audience): boolean => audience.kind === 'SOME' && audience.companyIds.length === 0;

const copy = (s: BulletinSnapshot): BulletinSnapshot => ({
  ...s,
  components: s.components.map((c) => ({ ...c })),
  audience: copyAudience(s.audience),
  schedule: copySchedule(s.schedule),
  draft: s.draft === null ? null : { ...s.draft },
  updates: s.updates.map((u) => ({ ...u })),
  discarded: s.discarded === null ? null : { ...s.discarded },
});

/** A stored document that does not satisfy this is corruption, never a business outcome: loading it throws. The message names the rule and nothing of the data. */
function assertSnapshotInvariants({ kind, title, components, startedAt, schedule, draft, updates, createdBy, untouched, publishedAt, closedAt, affectedTotal, discarded }: BulletinSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The bulletin snapshot breaks its invariants: ${rule}`);
  };
  if ((draft === null) !== (publishedAt !== null)) broken('a draft that is published, or neither');
  if ((updates.length > 0) !== (publishedAt !== null)) broken('updates without being published, or none when it is');
  if ((closedAt !== null) !== updates.slice(-1).some(({ stage }) => closes(stage))) broken('closed without its last stage, or the other way round');
  const incident = kind === 'INCIDENT';
  if (incident !== (schedule === null) || (!incident && (startedAt !== null || createdBy === null || components.some(({ impact }) => impact !== null)))) broken('an incident with what a maintenance has, or the other way round');
  if (incident && draft === null && components.some(({ impact }) => impact === null)) broken('a published incident that does not say how bad a component is');
  if (title === '' && (createdBy !== null || draft === null)) broken('without a title, and it is not the draft of an alert');
  if (untouched && (createdBy !== null || draft === null)) broken('untouched, and it is not the draft of an alert');
  if ([...updates, ...(draft === null ? [] : [draft])].some(({ stage }) => !STAGES[kind].includes(stage))) broken('a stage of the other kind');
  if (publishedAt !== null && schedule !== null && (schedule.startsAt === null || schedule.endsAt === null)) broken('a published maintenance without its hours');
  if (affectedTotal !== null && (!incident || closedAt === null)) broken('the final number of affected customers of what is not a closed incident');
  if (discarded !== null && draft === null) broken('discarded, and it is no draft');
}

/**
 * ADR-0173 §2: whether its customers see it by `now`. A maintenance waits for the day that was chosen, unless it begins before; one that is over before anybody could see it is
 * never seen.
 */
export function isShown({ schedule, updates, publishedAt, closedAt }: Pick<BulletinSnapshot, 'schedule' | 'updates' | 'publishedAt' | 'closedAt'>, now: Date): boolean {
  if (publishedAt === null) return false;
  const until = closedAt ?? now;
  return (schedule?.visibleFrom ?? publishedAt) <= until || updates.some(({ stage }) => stage === 'IN_PROGRESS');
}

/** Since when an incident fails, or when a maintenance really began, whatever its hours said: `null` while nobody said so. */
export const beganAt = ({ startedAt, updates }: Pick<BulletinSnapshot, 'startedAt' | 'updates'>): Date | null => startedAt ?? updates.find(({ stage }) => stage === 'IN_PROGRESS')?.at ?? null;

/**
 * An incident or a maintenance told to the customers (ADR-0173 §2). It is born a draft, which only the panel sees and may be discarded; once published every update adds to the
 * others and nothing is taken back: a mistake is corrected, marked as edited, or the bulletin is closed, which its last stage does. No hour changes its stage: somebody says it.
 * Events carry ids, stages and the hours of a maintenance only.
 */
export class Bulletin extends AggregateRoot<string> {
  private constructor(private state: BulletinSnapshot) {
    super(state.id, state.version);
  }

  static draft(input: BulletinDraftInput, known: Nameable, ctx: DomainContext): Result<Bulletin, InvalidBulletinDataError> {
    const parsed = parseDraft(input, known);
    if (parsed.isErr()) return parsed;
    const author = actorSummary(ctx.actor).id;
    return Ok(new Bulletin({ ...parsed.unwrap(), ...Bulletin.unpublished(ctx), createdBy: author, untouched: false }));
  }

  /** ADR-0173 §6: the draft of an alert, for every customer who sees its components. Nobody wrote it, so nobody publishes it before saying what it lacks. */
  static prepare({ componentIds, nameOf, startedAt }: IncidentToPrepare, ctx: DomainContext): Bulletin {
    return new Bulletin({ ...prepared(componentIds, nameOf), ...Bulletin.unpublished(ctx), kind: 'INCIDENT', audience: { kind: 'ALL' }, startedAt, schedule: null, createdBy: null, untouched: true });
  }

  private static unpublished(ctx: DomainContext) {
    return { id: ctx.nextId(), version: 0, updates: [], createdAt: ctx.now, publishedAt: null, closedAt: null, affectedTotal: null, discarded: null };
  }

  static fromSnapshot(snapshot: BulletinSnapshot): Bulletin {
    assertSnapshotInvariants(snapshot);
    return new Bulletin(copy(snapshot));
  }

  toSnapshot(): BulletinSnapshot {
    return copy({ ...this.state, version: this.version });
  }

  get componentIds(): readonly string[] {
    return this.state.components.map((c) => c.componentId);
  }

  get isOpen(): boolean {
    return this.state.publishedAt !== null && this.state.closedAt === null;
  }

  get stage(): BulletinStage {
    return (this.state.updates.at(-1) ?? (this.state.draft as BulletinUpdateInput)).stage;
  }

  /** Who told the customers of it, whoever wrote it or updated it later: `null` of a draft. */
  get publishedBy(): string | null {
    return this.state.updates[0]?.authorId ?? null;
  }

  /** ADR-0173 §2: whoever publishes is reminded of its start while nobody said that it began, and of its end while it is open. */
  get reminders(): readonly MaintenanceReminder[] {
    const { startsAt = null, endsAt = null } = this.state.schedule ?? {};
    if (!this.isOpen || startsAt === null || endsAt === null) return [];
    const end: MaintenanceReminder = { moment: 'END', at: endsAt };
    return this.stage === 'SCHEDULED' ? [{ moment: 'START', at: startsAt }, end] : [end];
  }

  /** ADR-0173 §10: when to forget who said that it happens to them too. `null` of what is not a closed incident, and once they were forgotten. */
  get forgetsAffectedAt(): Date | null {
    const { kind, closedAt, affectedTotal } = this.state;
    return kind === 'INCIDENT' && closedAt !== null && affectedTotal === null ? new Date(closedAt.getTime() + AFFECTED_KEPT_MS) : null;
  }

  /** How many they were is nobody's data, and all that stays. Kept once: whoever counts them again, when they are gone, changes nothing. */
  keepAffected(total: number): void {
    if (this.forgetsAffectedAt !== null) this.state = { ...this.state, affectedTotal: total };
  }

  get isDiscarded(): boolean {
    return this.state.discarded !== null;
  }

  /** Neither published nor discarded. */
  get isDraft(): boolean {
    return this.state.draft !== null && !this.isDiscarded;
  }

  /** ADR-0173 §6: an incident that is not over, a draft of a person too. */
  get takesAlerts(): boolean {
    const { kind, closedAt, discarded } = this.state;
    return kind === 'INCIDENT' && closedAt === null && discarded === null;
  }

  /** ADR-0173 §6: a draft that the monitoring prepared, also once a person saved it, is discarded by itself when its alerts recovered long ago. */
  get discardsItself(): boolean {
    return this.isDraft && this.state.createdBy === null;
  }

  /**
   * What an alert adds to the draft that the monitoring prepared, while nobody saved it: from then on it is as the person left it, and the panel only suggests the components.
   * Answers whether it says something else now.
   */
  prepareAgain(alerted: readonly string[], nameOf: NameOfComponent): boolean {
    const { untouched, discarded, title, components, draft } = this.state;
    if (!untouched || discarded !== null) return false;
    const next = prepared([...components.map((c) => c.componentId), ...alerted], nameOf);
    if (next.title === title && next.draft?.text === draft?.text && sameComponents(next.components, components)) return false;
    this.state = { ...this.state, ...next };
    return true;
  }

  /** `alerted`: an alert is of it. Then it stays an incident: a maintenance takes no alerts, and nothing would say that this one recovered. */
  changeDraft(input: BulletinDraftInput, known: Nameable, alerted = false): Result<void, InvalidBulletinDataError | BulletinPublishedError | BulletinDiscardedError> {
    const draft = this.assertDraft();
    if (draft.isErr()) return draft;
    const ofAnAlert = this.state.createdBy === null;
    if ((ofAnAlert || alerted) && input.kind !== 'INCIDENT') return Err(new InvalidBulletinDataError('kind'));
    const parsed = parseDraft(input, this.keeping(known), ofAnAlert);
    if (parsed.isErr()) return parsed;
    this.state = { ...this.state, ...parsed.unwrap(), untouched: false };
    return Ok(undefined);
  }

  /** It was not worth telling. Nobody changes it any more, and no event says it: no customer ever saw it (ADR-0173 §9). */
  discard(ctx: DomainContext): Result<void, BulletinPublishedError | BulletinDiscardedError> {
    return this.leave(ctx, null);
  }

  /** ADR-0173 §6: it is part of that incident from now on, which takes it in (`takeIn`). It stays as it was, as one that is discarded, and no event says it either. */
  joinInto(bulletinId: string, ctx: DomainContext): Result<void, InvalidBulletinDataError | BulletinPublishedError | BulletinDiscardedError> {
    return this.state.kind === 'INCIDENT' ? this.leave(ctx, bulletinId) : Err(new InvalidBulletinDataError('kind'));
  }

  /**
   * ADR-0173 §6: «Varios borradores se pueden juntar a mano en uno, o sumar a un incidente publicado.» A draft adds the components of the others to its own, each once and with the
   * first impact that somebody chose. What a person wrote in it stays, and what nobody wrote is written again. It takes in none that a person worked on more: their words would be lost
   * for those of an alert, and what an alert prepared discards itself. Of a published one nothing changes: a person tells its customers.
   */
  takeIn(others: readonly Bulletin[], nameOf: NameOfComponent): Result<void, InvalidBulletinDataError | BulletinClosedError | BulletinDiscardedError> {
    const { kind, startedAt, draft, untouched, closedAt, discarded } = this.state;
    if (kind !== 'INCIDENT') return Err(new InvalidBulletinDataError('kind'));
    if (closedAt !== null) return Err(new BulletinClosedError());
    if (discarded !== null) return Err(new BulletinDiscardedError());
    if (draft === null) return Ok(undefined);
    const all = [this, ...others].map(({ state }) => state);
    if (all.some((one) => workOn(one) > workOn(this.state))) return Err(new InvalidBulletinDataError('drafts'));
    const impacts = new Map<string, ComponentImpact | null>();
    for (const { componentId, impact } of all.flatMap((one) => one.components)) impacts.set(componentId, impacts.get(componentId) ?? impact);
    const hours = all.flatMap((one) => one.startedAt ?? []);
    const first = hours.length === 0 ? null : new Date(Math.min(...hours.map(Number)));
    const chosen = this.componentIds; // they stay, though one was archived meanwhile
    const components = [...impacts].flatMap(([componentId, impact]) => (chosen.includes(componentId) || nameOf(componentId) !== undefined ? [{ componentId, impact }] : []));
    this.state = { ...this.state, ...(untouched ? { ...prepared([...impacts.keys()], nameOf), startedAt: first } : { components, startedAt: startedAt ?? first }) };
    return Ok(undefined);
  }

  publish(known: Nameable['component'], ctx: DomainContext): Result<void, InvalidBulletinDataError | BulletinIncompleteError | BulletinPublishedError | BulletinDiscardedError> {
    const waiting = this.assertDraft();
    if (waiting.isErr()) return waiting;
    const draft = waiting.unwrap();
    const { title, components, audience, kind, schedule } = this.state;
    const lacks = {
      title: title === '',
      components: components.length === 0,
      impact: kind === 'INCIDENT' && components.some(({ impact }) => impact === null),
      text: draft.text === '',
      audience: isForNobody(audience),
      startsAt: schedule?.startsAt === null,
      endsAt: schedule?.endsAt === null,
    };
    const missing = (Object.keys(lacks) as (keyof typeof lacks)[]).filter((field) => lacks[field]);
    if (missing.length > 0) return Err(new BulletinIncompleteError(missing));
    if (!components.every((c) => known(c.componentId))) return Err(new InvalidBulletinDataError('components'));
    const endsAt = schedule?.endsAt ?? null;
    if (endsAt !== null && endsAt <= ctx.now) return Err(new InvalidBulletinDataError('endsAt')); // it is over
    const startedAt = kind === 'INCIDENT' ? (this.state.startedAt ?? ctx.now) : null;
    if (startedAt !== null && startedAt > ctx.now) return Err(new InvalidBulletinDataError('startedAt'));
    this.state = { ...this.state, startedAt, draft: null, publishedAt: ctx.now, updates: [this.updateOf(draft, ctx)] };
    this.emit(BULLETIN_PUBLISHED, { kind, stage: draft.stage, ...this.facts() }, ctx);
    return Ok(undefined);
  }

  /** One more update, which sets the stage. The last stage of its kind closes it. */
  post(input: BulletinUpdateInput, ctx: DomainContext): Result<void, InvalidBulletinDataError | BulletinNotPublishedError | BulletinClosedError | BulletinUpdateLimitReachedError> {
    const open = this.assertOpen();
    if (open.isErr()) return open;
    if (!STAGES[this.state.kind].includes(input.stage)) return Err(new InvalidBulletinDataError('stage'));
    const text = parseText(input.text, true);
    if (text.isErr()) return text;
    // The last place is kept for closing it: a bulletin that cannot be closed would stay with the customers.
    const limit = closes(input.stage) ? MAX_BULLETIN_UPDATES : MAX_BULLETIN_UPDATES - 1;
    if (this.state.updates.length >= limit) return Err(new BulletinUpdateLimitReachedError(MAX_BULLETIN_UPDATES));
    const update = this.updateOf({ stage: input.stage, text: text.unwrap() }, ctx);
    this.state = { ...this.state, updates: [...this.state.updates, update], closedAt: closes(input.stage) ? ctx.now : null };
    this.emit(BULLETIN_UPDATED, { updateId: update.id, stage: update.stage }, ctx);
    if (closes(input.stage)) this.emit(BULLETIN_CLOSED, {}, ctx);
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

  /** Everything it says of an open one but its updates and its kind. Of a closed one, which the customers still read for a day, only the title. */
  describe(input: BulletinDescription, known: Nameable, ctx: DomainContext): Result<void, InvalidBulletinDataError | BulletinNotPublishedError | BulletinClosedError> {
    const [open, next, { state }] = [this.assertOpen(), asKept(input), this];
    const onlyTitle = next.kind === state.kind && sameComponents(next.components, state.components) && sameAudience(next.audience, state.audience) && sameSchedule(next.schedule, state.schedule);
    if (open.isErr() && !(open.unwrapErr() instanceof BulletinClosedError && onlyTitle)) return open;
    if (next.kind !== state.kind) return Err(new InvalidBulletinDataError('kind'));
    if (next.components.length === 0) return Err(new InvalidBulletinDataError('components'));
    if (isForNobody(next.audience)) return Err(new InvalidBulletinDataError('audience'));
    for (const hour of ['startsAt', 'endsAt'] as const) if (next.schedule?.[hour] === null) return Err(new InvalidBulletinDataError(hour));
    const checked = check(next, this.keeping(known));
    if (checked.isErr()) return checked;
    if (onlyTitle && next.title === state.title) return Ok(undefined);
    const [endsAt, ended] = [next.schedule?.endsAt ?? null, state.schedule?.endsAt ?? null];
    if (endsAt !== null && endsAt <= ctx.now && endsAt.getTime() !== ended?.getTime()) return Err(new InvalidBulletinDataError('endsAt')); // the one it has may pass, and stays
    this.state = { ...state, ...next };
    this.emit(BULLETIN_CHANGED, this.facts(), ctx);
    return Ok(undefined);
  }

  private leave(ctx: DomainContext, into: string | null): Result<void, BulletinPublishedError | BulletinDiscardedError> {
    const draft = this.assertDraft();
    if (draft.isErr()) return draft;
    this.state = { ...this.state, discarded: { at: ctx.now, by: ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null, into } };
    return Ok(undefined);
  }

  private assertDraft(): Result<NonNullable<BulletinSnapshot['draft']>, BulletinPublishedError | BulletinDiscardedError> {
    const { draft, discarded } = this.state;
    if (draft === null) return Err(new BulletinPublishedError());
    return discarded === null ? Ok(draft) : Err(new BulletinDiscardedError());
  }

  private assertOpen(): Result<void, BulletinNotPublishedError | BulletinClosedError> {
    if (this.state.publishedAt === null) return Err(new BulletinNotPublishedError());
    return this.state.closedAt === null ? Ok(undefined) : Err(new BulletinClosedError());
  }

  /** A component it already names stays, though it was archived meanwhile. */
  private keeping({ component, company }: Nameable): Nameable {
    return { component: (id) => component(id) || this.state.components.some((c) => c.componentId === id), company };
  }

  /** What it names, who it is for and when it is, as the audit keeps them. */
  private facts(): Record<string, unknown> {
    const { components, audience, schedule } = this.state;
    const written = (hour: Date | null) => hour?.toISOString() ?? null;
    return {
      componentIds: components.map((c) => c.componentId),
      audience: audience.kind,
      companyIds: audience.kind === 'ALL' ? [] : [...audience.companyIds],
      schedule: schedule === null ? null : { startsAt: written(schedule.startsAt), endsAt: written(schedule.endsAt), visibleFrom: written(schedule.visibleFrom) },
    };
  }

  private updateOf({ stage, text }: BulletinUpdateInput, ctx: DomainContext): BulletinUpdateSnapshot {
    return { id: ctx.nextId(), stage, text, at: ctx.now, authorId: actorSummary(ctx.actor).id, editedAt: null };
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'Bulletin', id: this.id, productId: null }, { bulletinId: this.id, ...payload }, ctx));
  }
}
