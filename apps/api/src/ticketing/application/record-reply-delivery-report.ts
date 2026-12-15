import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import type { BounceCode, DeliveryReportResult, DeliveryReportSkip, Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageVisibility } from '../domain/ticket-vocabulary.js';
import { ReplyNotAllowedError } from '../domain/ticketing.errors.js';

/**
 * What the e-mail context read in a delivery report (ADR-0061 §1-3), already correlated with one send of one reply: the actor is the SYSTEM of the mailbox's
 * tenant (reason `email-delivery-report`). `recipientMatchesTo`: the block that failed or was delayed is the one of the reply's `To`; the addresses were
 * compared in memory by the e-mail context and never reach this command.
 */
export type RecordReplyDeliveryReportCommand = {
  readonly actor: ActorRef;
  /** The id of the reply the report's `Message-ID` named. */
  readonly messageId: string;
  /** The send of the reply that `Message-ID` was of (ADR-0061 §3). */
  readonly sendNumber: number;
  readonly recipientMatchesTo: boolean;
  readonly correlationId?: string;
} & ({ readonly outcome: 'BOUNCED'; readonly bounceCode: BounceCode } | { readonly outcome: 'DELAYED' });

/**
 * Why a report changed nothing, for the e-mail context's metrics: `UNKNOWN_REPLY` (no such message), `NOT_AN_EMAIL_REPLY` (a message that is not a customer
 * reply that left by e-mail), `NOT_PRIMARY_RECIPIENT` (only a copy failed: the customer got it) and the skips of the reply itself (`Message.bounce`).
 */
export type DeliveryReportSkipReason = 'UNKNOWN_REPLY' | 'NOT_AN_EMAIL_REPLY' | 'NOT_PRIMARY_RECIPIENT' | Exclude<DeliveryReportSkip, 'NOT_A_REPLY'>;

export type RecordReplyDeliveryReportOutcome =
  | { readonly kind: 'BOUNCED' | 'DELAYED'; readonly ticketId: string; readonly messageId: string }
  | { readonly kind: 'SKIPPED'; readonly reason: DeliveryReportSkipReason };

export type RecordReplyDeliveryReportError = ReplyNotAllowedError | ConcurrencyError;

export interface RecordReplyDeliveryReportDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
}

/** How many times the report is decided, each time on a fresh read in its own unit of work, while the save loses a race on the version (the effects of the delivery, a resend). */
const ATTEMPTS = 3;

/**
 * ADR-0061 §4: the e-mail context hands a delivery report of a customer reply to the ticketing context. A bounce of the current send moves the SENT reply to
 * FAILED (`BOUNCED`) and records `ReplyBounced`, in one unit of work with the outbox; a delay only notes when it arrived. Nothing else moves: the effects of
 * the delivery stay and the ticket keeps its status (§5). A report that changes nothing is a typed no-op, never an error. Only the SYSTEM sends one
 * (golden rule 3), and the log names ids and closed sets only (golden rule 7).
 */
export class RecordReplyDeliveryReport {
  constructor(private readonly deps: RecordReplyDeliveryReportDeps) {}

  async execute(command: RecordReplyDeliveryReportCommand): Promise<Result<RecordReplyDeliveryReportOutcome, RecordReplyDeliveryReportError>> {
    if (command.actor.type !== 'SYSTEM') return Err(new ReplyNotAllowedError());
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    let ticketId: string | undefined; // for the log line, once the reply is known
    // Each attempt is its own unit of work. In Mongo a lost race on the version is a WriteConflict (TransientTransactionError) and `withTransaction`
    // re-runs the callback, so this ConcurrencyError loop serves the in-memory unit of work, where a stale save returns it.
    let recorded: Result<RecordReplyDeliveryReportOutcome, RecordReplyDeliveryReportError>;
    for (let attempt = 1; ; attempt += 1) {
      recorded = await this.deps.unitOfWork.run(async (): Promise<Result<RecordReplyDeliveryReportOutcome, RecordReplyDeliveryReportError>> => {
        const found = await this.deps.messages.findById(command.messageId);
        if (found.isNone()) return Ok(skipped('UNKNOWN_REPLY'));
        const reply = found.unwrap();
        ticketId = reply.ticketId;
        if (!isCustomerEmailReply(reply)) return Ok(skipped('NOT_AN_EMAIL_REPLY'));
        const ticket = await this.deps.tickets.findById(reply.ticketId);
        if (ticket.isNone()) return Ok(skipped('UNKNOWN_REPLY'));
        if (!command.recipientMatchesTo) return Ok(skipped('NOT_PRIMARY_RECIPIENT'));
        const applied: DeliveryReportResult =
          command.outcome === 'BOUNCED'
            ? reply.bounce({ code: command.bounceCode, sendNumber: command.sendNumber, contactId: ticket.unwrap().contactId }, ctx)
            : reply.noteDeliveryDelayed(ctx.now, command.sendNumber);
        if (!applied.applied) return Ok(skipped(applied.skipped === 'NOT_A_REPLY' ? 'NOT_AN_EMAIL_REPLY' : applied.skipped));
        const saved = await this.deps.messages.save(reply);
        return saved.isOk() ? Ok({ kind: command.outcome, ticketId: reply.ticketId, messageId: reply.id }) : Err(saved.unwrapErr());
      });
      if (recorded.isOk() || !(recorded.unwrapErr() instanceof ConcurrencyError) || attempt >= ATTEMPTS) break;
    }
    if (recorded.isOk()) this.log(command, recorded.unwrap(), ticketId);
    return recorded;
  }

  /** Ids and closed sets only (golden rule 7): a message id that is not one is not written, whatever it holds. */
  private log(command: RecordReplyDeliveryReportCommand, outcome: RecordReplyDeliveryReportOutcome, ticketId: string | undefined): void {
    const detail = outcome.kind === 'SKIPPED' ? { reason: outcome.reason } : command.outcome === 'BOUNCED' ? { bounceCode: command.bounceCode } : {};
    this.deps.logger.info('reply_delivery_report', { ...(isCanonicalUuid(command.messageId) ? { messageId: command.messageId } : {}), ...(ticketId === undefined ? {} : { ticketId }), outcome: outcome.kind, ...detail });
  }
}

const skipped = (reason: DeliveryReportSkipReason): RecordReplyDeliveryReportOutcome => ({ kind: 'SKIPPED', reason });

/** A reply to the customer (PUBLIC, with a delivery) that Tasuke sent by e-mail: the channel said its `Message-ID` when it was SENT (ADR-0048 §8). */
const isCustomerEmailReply = (message: Message): boolean =>
  message.visibility === MessageVisibility.PUBLIC && message.deliveryStatus !== undefined && message.emailMessageId !== undefined && !message.fromAgentEmail; // ADR-0150 §2: the bounce of an agent's own e-mail reaches the agent
