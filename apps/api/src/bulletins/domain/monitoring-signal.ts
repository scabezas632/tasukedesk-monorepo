import type { DomainContext } from '../../shared/kernel/domain-context.js';

/** The words of the tools (ADR-0173 §6), in lower case. One vocabulary for all of them: a word means the same whichever tool says it. */
const FIRED: ReadonlySet<string> = new Set(['fired', 'firing', 'activated', 'triggered', 're-triggered']);
const RECOVERED: ReadonlySet<string> = new Set(['recovered', 'resolved', 'closed']);

export const SIGNAL_KINDS = ['FIRED', 'RECOVERED'] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];
export const IGNORED_SIGNAL_REASONS = ['UNKNOWN_WORD', 'NO_SERVICE', 'UNREADABLE'] as const;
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

export interface MonitoringSignal {
  readonly id: string;
  readonly connectionId: string;
  readonly receivedAt: Date;
  /** `null`: the message could not be read. */
  readonly content: SignalContent | null;
  /** `null`: its word is unknown, or it could not be read. */
  readonly kind: SignalKind | null;
  /** Why it does nothing; `null` when it is taken. */
  readonly ignored: IgnoredSignalReason | null;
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
  return { id: ctx.nextId(), connectionId, receivedAt: ctx.now, content: content ?? null, kind, ignored: reasonToIgnore(content, kind) };
}
