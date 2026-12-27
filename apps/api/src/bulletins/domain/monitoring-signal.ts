import type { DomainContext } from '../../shared/kernel/domain-context.js';

/** The words of the tools (ADR-0173 §6), in lower case. One vocabulary for all of them: a word means the same whichever tool says it. */
const FIRED: ReadonlySet<string> = new Set(['fired', 'firing', 'activated', 'triggered', 're-triggered']);
const RECOVERED: ReadonlySet<string> = new Set(['recovered', 'resolved', 'closed']);

export const SIGNAL_KINDS = ['FIRED', 'RECOVERED'] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];
export const IGNORED_SIGNAL_REASONS = ['UNKNOWN_WORD', 'NO_SERVICE', 'UNREADABLE', 'TOO_LARGE'] as const;
export type IgnoredSignalReason = (typeof IGNORED_SIGNAL_REASONS)[number];

export const MAX_SIGNAL_SERVICES = 100;
export const MAX_SERVICE_NAME = 200;
export const MAX_SIGNAL_WORD = 60;
export const MAX_SHOWN_IDENTIFIER = 300;

/** The three things a signal says, already read and bounded. They are a tool's text, so nobody trusts it: it is shown as plain text to the team and goes nowhere else. */
export interface SignalContent {
  /** `hash`: the SHA-256 (hex) of the whole identifier, which tells one alert from another; `shown`: the identifier, cut. */
  readonly alert: { readonly hash: string; readonly shown: string };
  /** What happened, as the tool says it. */
  readonly word: string;
  readonly services: readonly string[];
}

/**
 * What a signal does, always to a draft or to what the team sees (ADR-0173 §6): «Una máquina nunca publica ni cierra.» `SUGGESTED_MONITORING`: it was the last active one of a
 * published incident, and the panel suggests «En observación» to who publishes.
 */
export const SIGNAL_DEEDS = ['DRAFTED', 'JOINED', 'REPEATED', 'SILENCED', 'RECOVERED', 'SUGGESTED_MONITORING', 'NOTHING', 'NO_ROOM'] as const;
export type SignalDeed = (typeof SIGNAL_DEEDS)[number];

export interface SignalOutcome {
  readonly did: SignalDeed;
  /** The incident of its alert; `null` when there was none open, or no room for it. */
  readonly bulletinId: string | null;
  /** Of one that recovered: how many alerts of its incident are still active. */
  readonly left: number | null;
}

export interface MonitoringSignal {
  readonly id: string;
  readonly connectionId: string;
  readonly receivedAt: Date;
  /** `null`: the message could not be read, or was too large to be. */
  readonly content: SignalContent | null;
  /** `null`: its word is unknown, or nothing was read. */
  readonly kind: SignalKind | null;
  /** Why it does nothing; `null` when it is taken. */
  readonly ignored: IgnoredSignalReason | null;
  /** What it did; `null` until its work is done, and always of an ignored one. */
  readonly outcome: SignalOutcome | null;
}

/** The first characters of a text, by code points. A character takes at most four of them before it is composed, and each one, two units. */
const beginningOf = (raw: string, characters: number): string => [...raw.slice(0, characters * 8)].slice(0, characters * 4).join('');

/** One line in one Unicode form, cut to `max` characters: the same text always gives the same one. Only its beginning is read, because composing a long run of accents takes seconds. */
export const plainText = (raw: string, max: number): string => [...beginningOf(raw, max).normalize('NFC').replace(/[\s\p{Cc}]+/gu, ' ').trim()].slice(0, max).join('').trimEnd();

export function signalKindOf(word: string): SignalKind | undefined {
  const known = word.toLowerCase();
  return FIRED.has(known) ? 'FIRED' : RECOVERED.has(known) ? 'RECOVERED' : undefined;
}

/** One that recovered needs no service: its alert already says which one it is. */
function reasonToIgnore(content: SignalContent | undefined, kind: SignalKind | null): IgnoredSignalReason | null {
  if (content === undefined) return 'UNREADABLE';
  if (kind === null) return 'UNKNOWN_WORD';
  return kind === 'FIRED' && content.services.length === 0 ? 'NO_SERVICE' : null;
}

/** ADR-0173 §6: every signal is kept, an ignored one with its reason. `content` is `undefined` when its message could not be read. */
export function receivedSignal(connectionId: string, content: SignalContent | undefined, ctx: DomainContext): MonitoringSignal {
  const kind = content === undefined ? null : (signalKindOf(content.word) ?? null);
  return { id: ctx.nextId(), connectionId, receivedAt: ctx.now, content: content ?? null, kind, ignored: reasonToIgnore(content, kind), outcome: null };
}

/** A message over the limit, which nobody reads. It is kept because a tool sends its largest one when everything fails at once, and its connection would look silent. */
export function oversizedSignal(connectionId: string, ctx: DomainContext): MonitoringSignal {
  return { id: ctx.nextId(), connectionId, receivedAt: ctx.now, content: null, kind: null, ignored: 'TOO_LARGE', outcome: null };
}
