import type { CopyRemoval } from '../../privacy/application/ports/external-copies.js';
import type { ExternalTrace } from '../../privacy/domain/external-removal.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { SlackCleaner, SlackCleanupFailure, SlackThreadMessage } from './ports/slack-cleaner.js';
import type { SlackDirectMessages } from './ports/slack-direct-messages.js';
import type { SlackThreads } from './ports/slack-threads.js';

/** One run's calls to Slack, well under the lease of a task. */
export const SLACK_CALLS_PER_RUN = 40;
/** `chat.delete` allows about 50 a minute. */
const NEXT_RUN_MS = 60_000;

interface ThreadTrace {
  readonly ticketId: string;
  readonly channelId: string;
  /** The parent's. */
  readonly ts: string;
}

export type SlackCopyTrace =
  | ({ readonly kind: 'THREAD' } & ThreadTrace)
  | ({ readonly kind: 'TEXTS'; readonly messageIds: readonly string[] } & ThreadTrace)
  | { readonly kind: 'DIRECT_MESSAGES'; readonly ticketId: string };

/** What `SlackExternalCopies` wrote, read back. */
function traceOf({ kind, ticketId, channelId, ts, messageIds }: ExternalTrace): SlackCopyTrace {
  if (typeof ticketId === 'string') {
    if (kind === 'DIRECT_MESSAGES') return { kind, ticketId };
    if (typeof channelId === 'string' && typeof ts === 'string') {
      if (kind === 'THREAD') return { kind, ticketId, channelId, ts };
      if (kind === 'TEXTS' && Array.isArray(messageIds)) return { kind, ticketId, channelId, ts, messageIds: messageIds as readonly string[] };
    }
  }
  throw new Error('A copy of Slack with a trace nobody can read');
}

export interface RemoveSlackCopyDeps {
  readonly threads: Pick<SlackThreads, 'close' | 'removed'>;
  readonly directMessages: Pick<SlackDirectMessages, 'ofTickets' | 'forget'>;
  readonly cleaner: SlackCleaner;
  readonly clock: Clock;
}

/** What ends a run before its work is done. */
type Halt = Extract<CopyRemoval, { readonly kind: 'LATER' | 'STOPPED' }>;

/**
 * ADR-0191 §7: deletes what Tasuke Desk posted in Slack, and nothing of what people wrote. What is deleted is not listed again, but what stays is, so a run that has to wait answers
 * the page it was at and what it saw before it. Each page of a thread is deleted before the next is asked, because Slack may allow only one page a minute.
 */
export class RemoveSlackCopy {
  constructor(private readonly deps: RemoveSlackCopyDeps) {}

  async execute(trace: ExternalTrace, position?: ExternalTrace): Promise<CopyRemoval> {
    const wanted = traceOf(trace);
    let calls = 0;
    const spend = (): Halt | undefined => (calls++ < SLACK_CALLS_PER_RUN ? undefined : this.nextRun());
    return wanted.kind === 'DIRECT_MESSAGES' ? this.directMessages(wanted.ticketId, spend, position) : this.thread(wanted, spend, position);
  }

  private async thread(trace: Extract<SlackCopyTrace, { kind: 'THREAD' | 'TEXTS' }>, spend: () => Halt | undefined, position: ExternalTrace = {}): Promise<CopyRemoval> {
    const { threads, cleaner, clock } = this.deps;
    const { ticketId, channelId, ts: parentTs } = trace;
    const whole = trace.kind === 'THREAD';
    // Closed before it is listed: nothing posted afterwards would be seen.
    if (whole) await threads.close(ticketId, clock.now());
    const messageIds = new Set(trace.kind === 'TEXTS' ? trace.messageIds : []);
    const wanted = (message: SlackThreadMessage): boolean => whole || (message.messageId !== undefined && messageIds.has(message.messageId));
    let peopleWrote = position['peopleWrote'] === 'YES';
    let unmarked = position['unmarked'] === 'YES';
    let parent = true;
    let at = position['at'] as string | undefined;
    const fromHere = (halt: Halt): Halt =>
      halt.kind === 'STOPPED' || at === undefined ? halt : { ...halt, position: { at, peopleWrote: peopleWrote ? 'YES' : 'NO', unmarked: unmarked ? 'YES' : 'NO' } };
    for (;;) {
      const spent = spend();
      if (spent !== undefined) return fromHere(spent);
      const page = await cleaner.replies(channelId, parentTs, at);
      if (page.kind === 'GONE') {
        parent = false;
        break;
      }
      if (page.kind === 'LOST') return this.nextRun();
      if (page.kind !== 'PAGE') return fromHere(this.haltOf(page));
      for (const message of page.messages) {
        if (message.ts === parentTs) continue; // last, once every reply is gone
        if (!message.ours) peopleWrote = true;
        else if (!message.marked && !whole) unmarked = true;
        else if (wanted(message)) {
          const halt = await this.delete(channelId, message.ts, spend);
          if (halt !== undefined) return fromHere(halt);
        }
      }
      if (page.nextCursor === undefined) break;
      at = page.nextCursor;
    }
    if (!whole) return unmarked ? { kind: 'STOPPED', reason: 'NOT_KNOWN' } : { kind: 'REMOVED', peopleWrote: false };
    if (parent) {
      const halt = await this.delete(channelId, parentTs, spend);
      if (halt !== undefined) return fromHere(halt);
    }
    await threads.removed(ticketId, channelId, clock.now());
    return { kind: 'REMOVED', peopleWrote };
  }

  /** The rows are what is left to do, also the ones of messages sent after the copy was found. `position`: the ones that Slack refused, which are not asked for again. */
  private async directMessages(ticketId: string, spend: () => Halt | undefined, position: ExternalTrace = {}): Promise<CopyRemoval> {
    const refused = new Set(position['refused'] ?? []);
    for (const message of await this.deps.directMessages.ofTickets([ticketId])) {
      const place = `${message.channelId} ${message.ts}`;
      if (refused.has(place)) continue;
      const halt = await this.delete(message.channelId, message.ts, spend);
      if (halt === undefined) await this.deps.directMessages.forget(message);
      // Each one is in a conversation of its own: that Slack refuses one says nothing of the others.
      else if (halt.kind === 'STOPPED' && halt.reason === 'NOT_ALLOWED') refused.add(place);
      else return halt.kind === 'STOPPED' ? halt : { ...halt, position: { refused: [...refused] } };
    }
    return refused.size > 0 ? { kind: 'STOPPED', reason: 'NOT_ALLOWED' } : { kind: 'REMOVED', peopleWrote: false };
  }

  /** `undefined` when it is gone. */
  private async delete(channelId: string, ts: string, spend: () => Halt | undefined): Promise<Halt | undefined> {
    const spent = spend();
    if (spent !== undefined) return spent;
    const answer = await this.deps.cleaner.delete(channelId, ts);
    return answer.kind === 'DELETED' || answer.kind === 'GONE' ? undefined : this.haltOf(answer);
  }

  private nextRun(): Halt {
    return { kind: 'LATER', at: new Date(this.deps.clock.now().getTime() + NEXT_RUN_MS) };
  }

  private haltOf(failure: Exclude<SlackCleanupFailure, { kind: 'GONE' }>): Halt {
    return failure.kind === 'STOPPED' ? failure : { kind: 'LATER', at: new Date(this.deps.clock.now().getTime() + Math.max(1, failure.retryAfterSeconds) * 1000) };
  }
}
