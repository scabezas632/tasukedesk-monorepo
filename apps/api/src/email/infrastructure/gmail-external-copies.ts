import type { CopyRemoval, ExternalCopySource, FoundCopy, TextsWanted } from '../../privacy/application/ports/external-copies.js';
import type { ExternalTrace } from '../../privacy/domain/external-removal.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { MailsOfTicket, TicketMails } from '../../ticketing/application/ports/ticket-mails.js';
import type { Mailbox, MailboxAccess, MailboxCleanupFailure } from '../application/ports/mailbox.js';
import type { SupportMailboxRepository } from '../domain/support-mailbox.repository.js';
import type { SentFor, SentReplyCopies } from './outbound/email-reply.channel.js';

/** How many `Message-ID`s one copy holds, the newest: a person looks for the rest. It keeps the trace small and its search within one run. */
const MOST_MAILS = 1000;
const SEARCHED_AT_ONCE = 50;
/** The calls to Gmail of one run, well under the lease of a task. */
const CALLS_A_RUN = 40;
const WAIT_MS = 60_000;
/**
 * The `Message-ID`s that go in a search. Whoever writes a mail writes its `Message-ID`, and what the search brings goes to the trash: one with anything that Gmail could read as
 * part of the query is left to a person.
 */
const SEARCHED = /^[\w.!#$%&'*+/=?^`~@:-]+$/;

export interface GmailExternalCopiesDeps {
  readonly tickets: TicketMails;
  readonly mailboxes: Pick<SupportMailboxRepository, 'findById' | 'findByProduct' | 'list'>;
  readonly mailbox: Pick<Mailbox, 'findUntrashed' | 'thread' | 'trashThread' | 'trashMessage'>;
  readonly sends: SentReplyCopies;
  readonly clock: Clock;
  readonly tenantId: () => TenantId;
}

/** Gmail is down or answered something unknown: it is tried again. Nothing of what it answered is kept. */
export class GmailNotAnsweringError extends Error {
  constructor() {
    super('Gmail did not answer');
    this.name = 'GmailNotAnsweringError';
  }
}

/** Ends a run that cannot go on, with what it answers. */
class Stop extends Error {
  constructor(readonly answer: CopyRemoval) {
    super('The run ends here');
  }
}

/** The mail that was sent and received for one ticket, and the mailboxes it may be in. */
interface Found {
  readonly mails: MailsOfTicket;
  readonly sent: readonly SentFor[];
  /** In the order they are looked for. */
  readonly mailIds: readonly string[];
  readonly mailboxIds: readonly string[];
  /** Some mail is there and its `Message-ID` cannot be searched for. */
  readonly unsearched: boolean;
}

/** The mail of one copy. */
interface Wanted {
  readonly only: 'TICKET' | 'MESSAGES';
  readonly mailIds: readonly string[];
  /** What was sent whose `Message-ID` nobody kept: only its ids find it. */
  readonly unnamed: readonly SentFor[];
  readonly deliveryIds: readonly string[];
  readonly others: boolean;
}

const unique = (values: readonly string[]): string[] => [...new Set(values)];
const bare = (mailId: string): string => mailId.trim().replace(/^<|>$/g, '');
const listOf = (trace: ExternalTrace, key: string): readonly string[] => {
  const value = trace[key];
  return Array.isArray(value) ? (value as readonly string[]) : [];
};
const mailIdsOf = (messages: ReadonlyArray<{ readonly mailId: string | null }>, sent: readonly SentFor[]): string[] =>
  unique([...messages.flatMap(({ mailId }) => (mailId === null ? [] : [bare(mailId)])), ...sent.flatMap(({ messageIdHeader }) => (messageIdHeader === null ? [] : [bare(messageIdHeader)]))]);

const isSearched = (mailId: string): boolean => SEARCHED.test(mailId);
const hasMail = ({ mails, sent, mailIds, unsearched }: Found): boolean => mailIds.length > 0 || unsearched || sent.length > 0 || mails.threads.length > 0;

/**
 * The mail of some tickets in the support mailboxes (ADR-0191 §7), one copy for each mailbox: it is moved to the trash, which Gmail empties after 30 days. A thread that only the
 * ticket has is moved whole; of one that another ticket shares, and of a ticket that stays, mail by mail. What is moved leaves the search by `Message-ID`, which is how a run
 * knows where the last one stopped.
 */
export class GmailExternalCopies implements ExternalCopySource {
  readonly destination = 'GMAIL';

  constructor(private readonly deps: GmailExternalCopiesDeps) {}

  async copiesOf(ticketIds: readonly string[]): Promise<readonly FoundCopy[]> {
    const copies: FoundCopy[] = [];
    for (const mails of await this.deps.tickets.of(ticketIds)) {
      const found = await this.find(mails);
      // Mail that cannot be named (sent by another help desk, or of the ticket this one was copied from) is not of a copy of this one.
      if (!hasMail(found)) continue;
      const wanted: Wanted = { only: 'TICKET', mailIds: found.mailIds, unnamed: found.sent.filter(({ messageIdHeader }) => messageIdHeader === null), deliveryIds: unique(found.sent.map(({ deliveryId }) => deliveryId)), others: false };
      copies.push(...(await this.copies(found, wanted, found.unsearched)));
    }
    return copies;
  }

  async copiesOfTexts(texts: readonly TextsWanted[]): Promise<readonly FoundCopy[]> {
    const wantedOf = new Map(texts.map(({ ticketId, messageIds }) => [ticketId, new Set(messageIds)]));
    const copies: FoundCopy[] = [];
    for (const mails of await this.deps.tickets.of([...wantedOf.keys()])) {
      const found = await this.find(mails);
      const ids = wantedOf.get(mails.ticketId) ?? new Set<string>();
      // The person wrote nothing and was only in copy: the mails of others carry their address, and which have to go is for a person to say.
      if (ids.size === 0) {
        if (hasMail(found)) copies.push(...(await this.copies(found, null, true)));
        continue;
      }
      const chosen = mails.messages.filter((message) => ids.has(message.id));
      const sent = found.sent.filter(({ deliveryId }) => ids.has(deliveryId));
      const named = mailIdsOf(chosen, sent);
      const mailIds = named.filter(isSearched);
      const unnamed = sent.filter(({ messageIdHeader }) => messageIdHeader === null);
      const unknown = mailIds.length < named.length || chosen.some((message) => message.mailUnknown);
      if (mailIds.length === 0 && unnamed.length === 0 && !unknown) continue;
      // The mails of the other messages may carry the address of the person in copy, and they stay.
      const others = mails.messages.some((message) => !ids.has(message.id) && message.mailId !== null) || found.sent.some(({ deliveryId }) => !ids.has(deliveryId));
      const wanted: Wanted | null = mailIds.length === 0 && unnamed.length === 0 ? null : { only: 'MESSAGES', mailIds, unnamed, deliveryIds: unique(sent.map(({ deliveryId }) => deliveryId)), others };
      copies.push(...(await this.copies(found, wanted, unknown)));
    }
    return copies;
  }

  async remove(trace: ExternalTrace): Promise<CopyRemoval> {
    const mailboxId = trace['mailboxId'] as string;
    const found = await this.deps.mailboxes.findById(mailboxId);
    const mailbox = found.isSome() ? found.unwrap() : undefined;
    const refreshToken = mailbox?.refreshToken ?? null;
    if (mailbox === undefined || !mailbox.isConnected || refreshToken === null) return { kind: 'STOPPED', reason: 'DISCONNECTED' };
    // Read only is a mailbox next to another help desk, where Tasuke Desk takes nothing away.
    if (mailbox.isReadOnly) return { kind: 'STOPPED', reason: 'NOT_ALLOWED' };
    try {
      await this.trash({ tenantId: this.deps.tenantId(), mailboxId, refreshToken }, trace);
    } catch (error) {
      if (error instanceof Stop) return error.answer;
      throw error;
    }
    await this.deps.sends.forget(listOf(trace, 'deliveryIds'));
    return { kind: 'REMOVED', peopleWrote: trace['others'] === 'YES' };
  }

  private async find(mails: MailsOfTicket): Promise<Found> {
    const deliveries = [...mails.messages.filter(({ reply }) => reply).map(({ id }) => id), ...mails.noticeIds];
    const sent = await this.deps.sends.sentFor(deliveries);
    const named = mailIdsOf(mails.messages, sent);
    const mailIds = named.filter(isSearched);
    const known = [...mails.threads.map(({ mailboxId }) => mailboxId), ...sent.flatMap(({ mailboxId }) => (mailboxId === null ? [] : [mailboxId]))];
    // A received mail, and one sent before the mailbox was written down, is looked for in the mailbox of the product; of a ticket without one, in all of them.
    const unplaced = named.length > 0 || sent.some(({ mailboxId }) => mailboxId === null) || mails.messages.some((message) => message.mailUnknown);
    return { mails, sent, mailIds, unsearched: mailIds.length < named.length, mailboxIds: unique([...known, ...(unplaced ? await this.mailboxesOf(mails.productId) : [])]) };
  }

  private async mailboxesOf(productId: string | null): Promise<string[]> {
    if (productId === null) return (await this.deps.mailboxes.list()).map(({ id }) => id);
    const found = await this.deps.mailboxes.findByProduct(productId);
    return found.isSome() ? [found.unwrap().id] : [];
  }

  /** One copy for each mailbox, and one more for a person when something of it cannot be found by itself. */
  private async copies({ mails: { ticketId, threads }, mailboxIds }: Found, wanted: Wanted | null, byHand: boolean): Promise<FoundCopy[]> {
    const nowhere: FoundCopy = { ticketId, place: null, url: null, trace: null };
    if (mailboxIds.length === 0) return [nowhere];
    const copies: FoundCopy[] = [];
    for (const mailboxId of mailboxIds) {
      const mailbox = await this.deps.mailboxes.findById(mailboxId);
      if (mailbox.isNone()) {
        copies.push(nowhere);
        continue;
      }
      const copy = { ...nowhere, place: mailbox.unwrap().address };
      if (wanted !== null) {
        const unnamed = wanted.unnamed.filter((one) => one.mailboxId === null || one.mailboxId === mailboxId);
        const ofTicket = wanted.only === 'TICKET' ? [...threads.filter((thread) => thread.mailboxId === mailboxId), ...unnamed].map(({ threadId }) => threadId) : [];
        const trace: ExternalTrace = {
          ticketId,
          mailboxId,
          only: wanted.only,
          threadIds: unique(ofTicket),
          mailIds: wanted.mailIds.slice(0, MOST_MAILS),
          providerIds: unique(unnamed.map(({ providerMessageId }) => providerMessageId)),
          deliveryIds: wanted.deliveryIds,
          others: wanted.others ? 'YES' : 'NO',
        };
        copies.push({ ...copy, trace });
      }
      if (byHand || (wanted !== null && wanted.mailIds.length > MOST_MAILS)) copies.push(copy);
    }
    return copies;
  }

  private async trash(access: MailboxAccess, trace: ExternalTrace): Promise<void> {
    const { mailbox, tickets, sends } = this.deps;
    let calls = 0;
    const ask = async <T>(call: () => Promise<Result<T, MailboxCleanupFailure>>): Promise<T> => {
      if (calls >= CALLS_A_RUN) throw new Stop({ kind: 'LATER', at: this.later() });
      calls += 1;
      const answer = await call();
      if (answer.isOk()) return answer.unwrap();
      throw this.stopOf(answer.unwrapErr());
    };
    const ticketId = trace['ticketId'] as string;
    const mailIds = listOf(trace, 'mailIds');
    const providerIds = listOf(trace, 'providerIds');
    const found: Array<{ providerMessageId: string; threadId: string }> = [];
    for (let from = 0; from < mailIds.length; from += SEARCHED_AT_ONCE) found.push(...(await ask(() => mailbox.findUntrashed(access, mailIds.slice(from, from + SEARCHED_AT_ONCE)))));

    if (trace['only'] === 'MESSAGES') {
      for (const id of unique([...found.map(({ providerMessageId }) => providerMessageId), ...providerIds])) await ask(() => mailbox.trashMessage(access, id));
      return;
    }

    const ours = new Set(mailIds);
    const known = new Set(listOf(trace, 'threadIds'));
    // The threads with something left come first, so that every run gets somewhere.
    const threadIds = unique([...found.map(({ threadId }) => threadId), ...known]);
    // Asked now, not when the copy was written down: a follow-up may have joined a thread since.
    const shared = new Set(await tickets.threadsOfOtherTickets(access.mailboxId, threadIds, ticketId));
    for (const threadId of threadIds) {
      const left = (await ask(() => mailbox.thread(access, threadId))).filter((mail) => !mail.trashed);
      if (left.length === 0) continue;
      const isOurs = (mail: (typeof left)[number]): boolean => providerIds.includes(mail.providerMessageId) || (mail.messageIdHeader !== null && ours.has(mail.messageIdHeader));
      // Only a search brought it, and nothing in it is of the ticket.
      if (!known.has(threadId) && !left.some(isOurs)) continue;
      const strangers = left.flatMap((mail) => (isOurs(mail) || mail.messageIdHeader === null ? [] : [mail.messageIdHeader]));
      const theirs =
        shared.has(threadId) ||
        (await tickets.mailsOfOtherTickets(strangers, ticketId)).length > 0 ||
        (await sends.deliveriesOf(strangers)).some((deliveryId) => !listOf(trace, 'deliveryIds').includes(deliveryId));
      if (!theirs) await ask(() => mailbox.trashThread(access, threadId));
      else for (const mail of left.filter(isOurs)) await ask(() => mailbox.trashMessage(access, mail.providerMessageId));
    }
  }

  private later(): Date {
    return new Date(this.deps.clock.now().getTime() + WAIT_MS);
  }

  private stopOf(failure: MailboxCleanupFailure): Stop | GmailNotAnsweringError {
    switch (failure.kind) {
      case 'REVOKED':
        return new Stop({ kind: 'STOPPED', reason: 'DISCONNECTED' });
      case 'FORBIDDEN':
        return new Stop({ kind: 'STOPPED', reason: 'NOT_ALLOWED' });
      case 'THROTTLED':
        return new Stop({ kind: 'LATER', at: failure.retryAt ?? this.later() });
      case 'UNAVAILABLE':
        return new GmailNotAnsweringError();
    }
  }
}
