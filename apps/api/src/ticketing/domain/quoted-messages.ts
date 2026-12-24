import type { QuotedMessageSpan, TextSpan } from '../../shared/kernel/message-body.js';

/** As many as the intake tells apart (ADR-0167 §1). */
const MAX_QUOTED_MESSAGES = 50;

const isOffset = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** `null`, or a piece of `[from, to)` with some length; `undefined` when it is neither. */
function pieceOf(span: TextSpan | null, from: number, to: number): TextSpan | null | undefined {
  if (span === null) return null;
  if (typeof span !== 'object' || !isOffset(span.start) || !isOffset(span.length)) return undefined;
  return span.length > 0 && span.start >= from && span.start + span.length <= to ? { start: span.start, length: span.length } : undefined;
}

/**
 * ADR-0167 §1, §5: the marks of the messages a body quotes, when they cover it from the first one to its end, each right after the one before, with its text and
 * its author and date inside it. All or none: a mark that does not fit means the rest cannot be trusted either, and then the message reads as it always did.
 */
export function quotedMessagesOf(marks: readonly QuotedMessageSpan[] | undefined, body: string): QuotedMessageSpan[] {
  if (!Array.isArray(marks) || marks.length === 0 || marks.length > MAX_QUOTED_MESSAGES) return [];
  const listed: readonly QuotedMessageSpan[] = marks;
  const kept: QuotedMessageSpan[] = [];
  let next = listed[0]?.start;
  for (const { start, length, textStart, depth, author, date } of listed) {
    if (start !== next || ![start, length, textStart, depth].every(isOffset) || length === 0) return [];
    next = start + length;
    if (textStart < start || textStart > next) return [];
    const who = pieceOf(author, start, textStart);
    const when = pieceOf(date, start, textStart);
    if (who === undefined || when === undefined) return [];
    kept.push({ start, length, textStart, depth, author: who, date: when });
  }
  return next === body.length ? kept : [];
}

/** The marks as fields to spread, with whether the e-mail forwards them: none when empty, like every field a message rarely has. */
export const quotedMessagesField = (marks: readonly QuotedMessageSpan[], forwarded?: boolean): { quotedMessages?: readonly QuotedMessageSpan[]; forwardsQuoted?: boolean } =>
  marks.length === 0 ? {} : { quotedMessages: marks, ...(forwarded === true ? { forwardsQuoted: true } : {}) };

/** A copy of the marks nobody else can change. */
export const copyQuotedMessages = (marks: readonly QuotedMessageSpan[] | undefined): QuotedMessageSpan[] =>
  (marks ?? []).map((mark) => ({ start: mark.start, length: mark.length, textStart: mark.textStart, depth: mark.depth, author: mark.author === null ? null : { ...mark.author }, date: mark.date === null ? null : { ...mark.date } }));
