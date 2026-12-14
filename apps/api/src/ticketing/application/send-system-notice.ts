import type { AppLogger } from '../../shared/application/app-logger.js';
import { NOOP_METRICS } from '../../shared/application/metrics.js';
import type { Metrics } from '../../shared/application/metrics.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy } from '../../shared/application/scheduled-task-handler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { acknowledgementSubjectOf, renderAcknowledgement } from '../../shared/kernel/acknowledgement-template.js';
import { renderSatisfactionSurveyTemplate } from '../../shared/kernel/satisfaction-survey-template.js';
import { type AutomationNoticeValues, customFieldPlaceholderKeysOf, namesMissingFields, namesMissingFieldsLink, renderAutomationNotice } from '../../shared/kernel/automation-notice-template.js';
import { contactFirstNameOf, ESCALATION_NOTICE_SEPARATION_MS, renderEscalationNotice } from '../../shared/kernel/escalation-notice-template.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import { Ok } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import { customerCustomFieldTextsOf } from '../domain/ticket-custom-fields.js';
import type { CustomFieldFormEntry } from '../domain/ticket-custom-fields.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import type { EmailDetails, Message } from '../domain/message.js';
import { MessageVisibility } from '../domain/ticket-vocabulary.js';
import type { CustomerChannelCheck } from './customer-channel-check.js';
import { missingCustomerFieldsOf, missingFieldsText } from './missing-customer-fields.js';
import type { AutomationNoticeTemplateDirectory, AutomationRuleNotice } from './ports/automation-notice-template.directory.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';
import type { FieldRequest, FieldRequestLog } from './ports/field-request.log.js';
import { FIELD_REQUEST_LINK_TTL_MS, type FieldRequestLink } from './ports/field-request-link.js';
import type { OpenEscalationsReader } from './ports/open-escalations.reader.js';
import type { PrecreatedNoticeRuleDirectory, PrecreatedNoticeRules } from './ports/precreated-notice-rule.directory.js';
import type { ProductReplySettings, ReplySettingsDirectory } from './ports/reply-settings.directory.js';
import type { OutboundSystemNotice, SystemNoticeChannel, SystemNoticeOutcome } from './ports/system-notice.channel.js';
import type { NoticeChange, NoticeFailureReason, QuotaPlace, SupportAddressDirectory, SystemNoticeLog, SystemNoticeQuota, SystemNoticeRecord } from './ports/system-notice.log.js';
import type { TeamDirectory } from './ports/team.directory.js';
import { NoticeSkipReason, systemNoticeRefusal, SystemNoticeKind } from './system-notice.policy.js';
import { SYSTEM_NOTICES_FAILED, SYSTEM_NOTICES_SENT, SYSTEM_NOTICES_SKIPPED } from './system-notice.metrics.js';

/** ADR-0050 §5, as a reply (ADR-0048 §9): the channel is tried four times in all, 1, 5 and 15 minutes apart. */
export const NOTICE_ATTEMPTS = 4;

/** The scheduler's policy: the four attempts, plus one run that never calls the channel and settles a notice a dead runner left pending (as `DeliverReply`). */
export const SEND_SYSTEM_NOTICE_RETRY_POLICY: RetryPolicy = { maxAttempts: NOTICE_ATTEMPTS + 1, delaysMs: [60_000, 300_000, 900_000, 0] };

/** An acknowledgement that cannot leave within an hour (no mailbox, a disconnected one) is abandoned: one that arrives later than that helps nobody. */
export const NOTICE_UNAVAILABLE_LIMIT_MS = 3_600_000;
/**
 * How long an uncertain escalation notice of another window counts as having left (ADR-0053 §4.4): its last hand-over happens within about two hours of
 * its opening (the retries and `NOTICE_UNAVAILABLE_LIMIT_MS`), so one opened more than the 24-hour separation and those two hours ago is over either way.
 */
const UNCERTAIN_NOTICE_HORIZON_MS = ESCALATION_NOTICE_SEPARATION_MS + 2 * 3_600_000;
const UNAVAILABLE_WAIT_MS = 60_000;

/** ADR-0050 §4.5: at most three acknowledgements per address and product in 24 hours (the NOT_SUPPORT notice is counted apart, by the same rule). */
export const NOTICE_LIMIT_PER_ADDRESS = 3;
export const NOTICE_LIMIT_WINDOW_MS = 24 * 3_600_000;

export const ACKNOWLEDGEMENT_SENT = 'ticketing.acknowledgement-sent';
export const NOT_SUPPORT_NOTICE_SENT = 'ticketing.not-support-notice-sent';
export const ESCALATION_NOTICE_SENT = 'ticketing.escalation-notice-sent';
/** ADR-0085 §3: the notice of a rule reached the customer channel; the payload names the rule. */
export const AUTOMATION_NOTICE_SENT = 'ticketing.automation-notice-sent';

/** The event of the ticket's audit trail each kind of notice records when it left (by ids). */
const SENT_EVENT: Readonly<Partial<Record<SystemNoticeKind, string>>> = {
  ACKNOWLEDGEMENT: ACKNOWLEDGEMENT_SENT,
  NOT_SUPPORT: NOT_SUPPORT_NOTICE_SENT,
  ESCALATION_NOTICE: ESCALATION_NOTICE_SENT,
  AUTOMATION_NOTICE: AUTOMATION_NOTICE_SENT,
};

/** As a reply (ADR-0048 §8): the `References` a notice that answers the thread carries, the latest ones. */
const MAX_REFERENCES = 20;

/**
 * The fixed notice of ADR-0035 §3-4, in the language of the product's customer: the message does not reach support and a new one must be written. Nothing of the
 * ticket nor of its messages: not its subject, not its number.
 */
export const NOT_SUPPORT_NOTICE_TEXTS: Readonly<Record<CustomerLanguage, { readonly subject: string; readonly text: string }>> = Object.freeze({
  es: {
    subject: 'Tu mensaje no llegó a soporte',
    text: [
      'Hola:',
      '',
      'Recibimos tu mensaje, pero la conversación a la que responde está cerrada y no llega a nuestro equipo de soporte.',
      '',
      'Si necesitas ayuda, escríbenos un mensaje nuevo, sin responder a este hilo.',
      '',
      'Este es un aviso automático.',
    ].join('\n'),
  },
  en: {
    subject: 'Your message did not reach support',
    text: [
      'Hello,',
      '',
      'We received your message, but the conversation it answers is closed and it does not reach our support team.',
      '',
      'If you need help, please write us a new message instead of replying in this thread.',
      '',
      'This is an automatic notice.',
    ].join('\n'),
  },
});

export interface SendSystemNoticeRun {
  readonly tenantId: TenantId;
  readonly ticketId: string;
  /**
   * The e-mail that caused it: the one that opened the ticket (acknowledgement), or the one that reached the discarded ticket (NOT_SUPPORT). The escalation
   * notice has none: it answers the ticket's thread as a reply does.
   */
  readonly messageId?: string;
  /** The escalation notice's window (ADR-0053 §5): the id of the escalation that opened it. */
  readonly windowKey?: string;
  /** ADR-0085 §3: the rule of an automation notice, whose template it sends. */
  readonly ruleId?: string;
  /** The key of the rule's run (one per rule and event): an automation notice leaves at most once per key. */
  readonly noticeKey?: string;
  readonly kind: SystemNoticeKind;
  /** ADR-0086 §2: the survey this notice carries; read when it runs. */
  readonly surveyId?: string;
  /** ADR-0086 §3: filled `{{survey.link}}`; never logged. */
  readonly surveyLink?: string;
  /** This run's number (1-based), as the scheduler counts it. */
  readonly attempt: number;
}

export interface SendSystemNoticeDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly conversations: EmailConversationRepository;
  readonly settings: ReplySettingsDirectory;
  readonly teams: TeamDirectory;
  readonly channel: SystemNoticeChannel;
  readonly log: SystemNoticeLog;
  readonly quota: SystemNoticeQuota;
  readonly addresses: SupportAddressDirectory;
  readonly channelCheck: CustomerChannelCheck;
  /** Whether the escalation window of an escalation notice is still the ticket's open one (ADR-0053 §4.5). */
  readonly escalations: OpenEscalationsReader;
  /** The templates of the rules' notices (ADR-0085 §3). Without it, an automation notice never leaves (skipped as not applicable). */
  readonly automationNotices?: AutomationNoticeTemplateDirectory;
  /** Which rules of a product replaced its old notices (ADR-0085 §9). Without it, an old notice and its rule never read each other's records. */
  readonly precreatedRules?: PrecreatedNoticeRuleDirectory;
  readonly events: EventRecorder;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
  /**
   * ADR-0118 §13: the product's custom field catalog, for the `{{ticket.fields.<key>}}` of a rule's notice: only a field the customer sees now is shown (golden rule
   * 1), and the ticket's form, for the `{{ticket.missingFields}}` it misses (ADR-0145 §2). Without it, every one renders as nothing and none is missing.
   */
  readonly customFields?: Pick<CustomFieldFormDirectory, 'catalogOf' | 'formOf'>;
  /** ADR-0145 §3: what the customer of each ticket was already asked for, and where a notice that asks records it when it left. */
  readonly fieldRequests: FieldRequestLog;
  /** ADR-0145 §5: makes the link of a notice that carries one. Without it, such a notice never leaves. */
  readonly fieldRequestLink?: FieldRequestLink;
  /** The operational metrics (SP-14): sent, skipped and failed by kind and reason. Without it, none. */
  readonly metrics?: Metrics;
}

/** ADR-0145: what a notice asks its customer for: the fields that are missing now and, when it carries one, the link to complete them. */
interface MissingFieldsAsked {
  readonly fields: readonly CustomFieldFormEntry[];
  readonly link: string | undefined;
}

const normalized = (address: string): string => address.trim().toLowerCase();

/**
 * ADR-0085 §3: the rule of an automation notice is its record's; a record stored before records named their rule takes its run's. `undefined` when neither
 * names one: such a notice is never sent (its template is unknown and its sent event would not name the rule its contract requires).
 */
const ruleOf = (record: SystemNoticeRecord, run: SendSystemNoticeRun): string | undefined => record.ruleId ?? run.ruleId;
/** What an old notice and the notice of the pre-created rule that replaced it look for of each other (ADR-0085 §9); `undefined` for any other notice. */
function counterpartOf(kind: SystemNoticeKind, ruleId: string | undefined, rules: PrecreatedNoticeRules): { readonly kind: SystemNoticeKind; readonly ruleId?: string; readonly oncePerTicket: boolean } | undefined {
  const rule = ruleId === undefined ? undefined : canonicalUuid(ruleId);
  switch (kind) {
    case SystemNoticeKind.ACKNOWLEDGEMENT:
      return { kind: SystemNoticeKind.AUTOMATION_NOTICE, ruleId: rules.acknowledgementRuleId, oncePerTicket: true };
    case SystemNoticeKind.ESCALATION_NOTICE:
      return { kind: SystemNoticeKind.AUTOMATION_NOTICE, ruleId: rules.escalationNoticeRuleId, oncePerTicket: false };
    case SystemNoticeKind.AUTOMATION_NOTICE:
      if (rule !== undefined && rule === canonicalUuid(rules.acknowledgementRuleId)) return { kind: SystemNoticeKind.ACKNOWLEDGEMENT, oncePerTicket: true };
      if (rule !== undefined && rule === canonicalUuid(rules.escalationNoticeRuleId)) return { kind: SystemNoticeKind.ESCALATION_NOTICE, oncePerTicket: false };
      return undefined;
    case SystemNoticeKind.NOT_SUPPORT:
      return undefined;
  }
}

/** The record opened first, by its instant and then its id: two runs that compare the same two records always agree on which one it is. */
const openedBefore = (other: SystemNoticeRecord, mine: SystemNoticeRecord): boolean =>
  other.createdAt.getTime() < mine.createdAt.getTime() || (other.createdAt.getTime() === mine.createdAt.getTime() && other.id < mine.id);

/** `jane+tag@x` is `jane@x`: the directory keeps the mailboxes without their subaddresses. */
const withoutSubaddress = (address: string): string => {
  const [local = '', domain = ''] = normalized(address).split('@');
  return `${local.split('+')[0] ?? ''}@${domain}`;
};

/**
 * Sends one of the automatic notices of golden rule 1 (ADR-0050, ADR-0035 §3-4, ADR-0053, ADR-0085 §3), run by the scheduler task that an e-mail on a
 * discarded ticket (NOT_SUPPORT) or a rule of the product (its notice, once per rule and event, counted per rule in the per-address limit) scheduled. The
 * acknowledgement and the escalation notice are pre-created rules now (ADR-0085 §9); an old one scheduled before that release still runs here, and never
 * leaves next to the notice of the rule that replaced it (`counterpartState`). The only holder of the system notice port.
 *
 * 1. The record of the ticket, kind and window is opened first, with a conditional write: a notice leaves at most once per ticket (once per window for the
 *    escalation notice), whatever runs again.
 * 2. The rules of `systemNoticeRefusal` decide whether it may leave; then the per-address limit, counted once. A refusal is recorded with its reason and logged
 *    with ids only (and counted by reason in the operational metrics).
 * 3. The text is the product's template filled with the allowed fields (acknowledgement) or a fixed text (NOT_SUPPORT): never a message body.
 * 4. It is handed over in the thread of the e-mail; SENT records the event the ticket's audit trail shows; failures retry as a reply's and then are given up
 *    with a log line, without touching the ticket.
 */
export class SendSystemNotice {
  private readonly metrics: Metrics;

  constructor(private readonly deps: SendSystemNoticeDeps) {
    this.metrics = deps.metrics ?? NOOP_METRICS;
  }

  async execute(run: SendSystemNoticeRun): Promise<TaskOutcome> {
    const { logger } = this.deps;
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: run.tenantId, reason: 'system-notice' } });
    const found = await this.deps.tickets.findById(run.ticketId);
    if (found.isNone()) {
      logger.warn('system_notice_ticket_missing', { ticketId: run.ticketId, kind: run.kind });
      return TaskOutcome.completed();
    }
    const ticket = found.unwrap();
    if (ticket.productId === null) {
      // A ticket without a product (triage, or discarded from triage) has no template, language nor sender: nothing to record against a product.
      const reason = run.kind === SystemNoticeKind.ACKNOWLEDGEMENT ? NoticeSkipReason.IN_TRIAGE : NoticeSkipReason.NOT_APPLICABLE;
      logger.info('system_notice_skipped', { ticketId: ticket.id, kind: run.kind, reason });
      this.metrics.increment(SYSTEM_NOTICES_SKIPPED, { kind: run.kind, reason });
      return TaskOutcome.completed();
    }
    const escalation = run.kind === SystemNoticeKind.ESCALATION_NOTICE;
    const automation = run.kind === SystemNoticeKind.AUTOMATION_NOTICE;
    const satisfaction = run.kind === SystemNoticeKind.SATISFACTION_SURVEY;
    if (satisfaction && (run.surveyId === undefined || run.surveyLink === undefined)) throw new Error('A satisfaction survey notice runs for its survey');
    if (escalation && run.windowKey === undefined) throw new Error('An escalation notice runs for its window'); // the task handler never runs one without it
    if (automation && run.noticeKey === undefined) throw new Error('An automation notice runs for its key');
    const windowKey = escalation ? (run.windowKey ?? null) : automation ? (run.noticeKey ?? null) : satisfaction ? (run.surveyId ?? null) : null;
    // The notice of the run's rule, read before the record is opened: whether it stands for the escalation notice is written with the record (ADR-0085 §9).
    const announced = automation && run.ruleId !== undefined ? await this.automationNoticeOf(ticket.productId, run.ruleId) : undefined;
    const record = await this.deps.log.open({
      id: ctx.nextId(), ticketId: ticket.id, kind: run.kind, productId: ticket.productId, at: ctx.now, windowKey,
      ...(automation ? { ruleId: run.ruleId ?? null, onEscalation: announced?.onEscalation === true } : {}),
    });
    if (record.status !== 'PENDING') return TaskOutcome.completed();
    // Defined exactly for an automation notice: the rule its template and its sent event belong to.
    const ruleId = automation ? ruleOf(record, run) : undefined;
    // ADR-0053 §4.3-4.6 for the escalation notice and for the notice of a rule that stands for it, as its record says.
    const escalationGuards = escalation || record.onEscalation;
    const snapshot = ticket.toSnapshot();
    const recipient = snapshot.contact.email;
    const place: QuotaPlace = { productId: ticket.productId, kind: run.kind, ...(ruleId === undefined ? {} : { scope: ruleId }), recipient: normalized(recipient), noticeId: record.id };
    // No rule to send it for: settled for good, before any retry is spent on it, so its record never stays PENDING (nothing handed over, no event).
    if (automation && ruleId === undefined) return this.fail(record, place, 'RULE_UNKNOWN', ctx);
    const counterpart = await this.counterpartState(record, ruleId, ctx);
    if (counterpart.state === 'LEFT') return this.skip(record, place, NoticeSkipReason.SUPERSEDED, ctx);
    if (counterpart.state === 'PENDING') return TaskOutcome.deferred(counterpart.until);
    if (run.attempt > NOTICE_ATTEMPTS) return this.fail(record, place, 'RETRIES_EXHAUSTED', ctx);
    // ADR-0050 §5: the hour it may wait for its channel is counted from the first wait; past it, the channel is never called again.
    if (record.waitingSince !== null && ctx.now.getTime() - record.waitingSince.getTime() >= NOTICE_UNAVAILABLE_LIMIT_MS) return this.fail(record, place, 'CHANNEL_UNAVAILABLE', ctx);

    const settings = await this.deps.settings.replySettingsFor(ticket.productId);
    if (settings.isNone()) return this.skip(record, place, NoticeSkipReason.NOT_APPLICABLE, ctx);
    const product = settings.unwrap();
    const origin = await this.originOf(run, ticket.id);
    const automationNotice = ruleId === undefined ? undefined : ruleId === run.ruleId ? announced : await this.automationNoticeOf(ticket.productId, ruleId);
    const automationTemplate = automationNotice?.template;
    const state = ticket.ticketState;
    const refusal = systemNoticeRefusal({
      kind: run.kind,
      source: snapshot.source,
      ticketState: state.type,
      discardReason: state.type === 'DISCARDED' ? state.reason : null,
      acknowledgementEnabled: product.acknowledgement.enabled && product.acknowledgement.template !== null,
      escalationNoticeEnabled: product.escalationNotice.enabled && product.escalationNotice.template !== null,
      satisfactionSurveyEnabled: product.satisfactionSurvey.enabled && product.satisfactionSurvey.template !== null,
      automationNoticeEnabled: automationTemplate !== undefined,
      automationOnEscalation: automation && record.onEscalation,
      statusCategory: state.type === 'PRODUCT' ? state.statusCategory : null,
      escalationWindowOpen: escalationGuards && (await this.escalationWindowOpen(ticket.id, run)),
      notifiedRecently: escalationGuards && (await this.notifiedRecently(ticket.id, record.id, ctx)),
      senderAuthenticated: origin.senderAuthenticated,
      recipient,
      recipientIsMailbox: await this.deps.addresses.isMailboxAddress(withoutSubaddress(recipient)),
      mailboxReadOnly: await this.deps.channelCheck.isReadOnly({ id: ticket.id, source: snapshot.source, productId: ticket.productId }),
    });
    if (refusal !== undefined) return this.skip(record, place, refusal, ctx);
    // ADR-0145 §3: a notice that asks for the missing fields leaves only while there is something new to ask for; read now, so it names what is missing today.
    const asked = automationNotice !== undefined && namesMissingFields(automationNotice.template) ? await this.missingFieldsOf(snapshot) : undefined;
    if (asked !== undefined && automationNotice !== undefined) {
      const unasked = await this.missingFieldsRefusal(ticket.id, asked, automationNotice.byTime);
      if (unasked !== undefined) return this.skip(record, place, unasked, ctx);
    }
    const carriesLink = asked !== undefined && automationNotice !== undefined && namesMissingFieldsLink(automationNotice.template);
    if (carriesLink && this.deps.fieldRequestLink?.canIssue !== true) return this.skip(record, place, NoticeSkipReason.LINK_UNAVAILABLE, ctx);

    if (!record.admitted) {
      // The place is reserved by the notice's id (a run that died here and runs again takes no second one), then recorded; a notice that never leaves gives it back.
      const answer = await this.deps.quota.reserve({ ...place, at: ctx.now });
      if (answer === 'UNAVAILABLE') return this.wait(record, place, undefined, ctx);
      if (answer === 'LIMITED') {
        logger.warn('system_notice_rate_limited', { ticketId: ticket.id, kind: run.kind });
        return this.skip(record, place, NoticeSkipReason.RATE_LIMITED, ctx);
      }
      if (!(await this.deps.log.admit(record.id))) return this.released(place); // another run settled it meanwhile
    }

    // ADR-0145 §3, §5: the request this e-mail makes has the notice's id; its link exists only in the text handed over, never in a record nor a log line.
    const request: FieldRequest | undefined =
      asked === undefined
        ? undefined
        : { id: record.id, ticketId: ticket.id, contactId: snapshot.contactId, ruleId: ruleId ?? null, fieldIds: asked.map((field) => field.fieldId), requestedAt: ctx.now, expiresAt: carriesLink ? new Date(ctx.now.getTime() + FIELD_REQUEST_LINK_TTL_MS) : null };
    const missing = asked === undefined ? undefined : { fields: asked, link: await this.linkOf(request, run.tenantId) };
    const notice = await this.noticeOf(run, ticket, product, record, origin.thread, automationTemplate, run.surveyLink, missing);
    if (!(await this.deps.log.handOver(record.id))) return TaskOutcome.completed();
    const outcome = await this.handOver(notice);
    return this.after(outcome, record, place, run, ruleId, ctx, request);
  }

  /** The link of a request whose e-mail carries one; `undefined` for any other. */
  private async linkOf(request: FieldRequest | undefined, tenantId: TenantId): Promise<string | undefined> {
    if (request === undefined || request.expiresAt === null) return undefined;
    return this.deps.fieldRequestLink?.linkFor({ requestId: request.id, tenantId, expiresAt: request.expiresAt });
  }

  private async missingFieldsOf(snapshot: ReturnType<Ticket['toSnapshot']>): Promise<readonly CustomFieldFormEntry[]> {
    return this.deps.customFields === undefined ? [] : missingCustomerFieldsOf(this.deps.customFields, snapshot);
  }

  /**
   * ADR-0145 §3: why a notice that asks for the missing fields does not leave: none is missing, or every one was already asked for in this ticket (its topic changed
   * back and forth). A rule by time may ask again: that is how an admin writes a reminder.
   */
  private async missingFieldsRefusal(ticketId: string, missing: readonly CustomFieldFormEntry[], byTime: boolean): Promise<NoticeSkipReason | undefined> {
    if (missing.length === 0) return NoticeSkipReason.NO_MISSING_FIELDS;
    if (byTime) return undefined;
    const requested = await this.deps.fieldRequests.requestedFieldIds(ticketId);
    return missing.every((field) => requested.has(field.fieldId)) ? NoticeSkipReason.ALREADY_REQUESTED : undefined;
  }

  /**
   * The e-mail whose sender the notice checks, and the `Message-ID`s it answers. The acknowledgement and the NOT_SUPPORT notice answer the e-mail that caused
   * them. The escalation notice and a rule's notice check the e-mail that opened the ticket (ADR-0053 §4.7) and answer the thread as a reply does (ADR-0048 §8): the
   * `Message-ID`s of the PUBLIC messages the customer has seen (theirs and the replies that left), the latest one as `In-Reply-To`. Never an internal note.
   */
  private async originOf(run: SendSystemNoticeRun, ticketId: string): Promise<{ readonly email: EmailDetails | undefined; readonly senderAuthenticated: boolean; readonly thread: readonly string[] }> {
    if (run.kind === SystemNoticeKind.ESCALATION_NOTICE || run.kind === SystemNoticeKind.AUTOMATION_NOTICE || run.kind === SystemNoticeKind.SATISFACTION_SURVEY) {
      const seen = (await this.deps.messages.findByTicket(ticketId, { visibility: MessageVisibility.PUBLIC })).filter((message: Message) => message.deliveryStatus === undefined || message.deliveryStatus === 'SENT');
      const opening = seen.find((message) => message.deliveryStatus === undefined && message.toSnapshot().email !== undefined);
      const email = opening?.toSnapshot().email ?? undefined;
      const thread = seen.flatMap((message) => message.emailMessageId ?? message.knownMessageIds); // an imported message stands for the source's notifications (ADR-0078 §6)
      if (email !== undefined) return { email, senderAuthenticated: email.senderAuthenticated, thread };
      // ADR-0095 sections 4 and 10: a ticket a move or a split into another product opened starts with copies, which keep no e-mail facts; the conversation
      // copied with them says whether its sender was authenticated. A ticket with neither is never sent a notice. It holds for the three kinds alike: the
      // escalation notice and the satisfaction survey reach the same customer on the ticket the case became, as a rule's notice does.
      const conversation = await this.deps.conversations.findByTicket(ticketId);
      return { email, senderAuthenticated: conversation.isSome() && conversation.unwrap().toSnapshot().senderAuthenticated, thread };
    }
    const message = run.messageId === undefined ? undefined : await this.deps.messages.findById(run.messageId);
    const email = message !== undefined && message.isSome() && message.unwrap().ticketId === ticketId ? (message.unwrap().toSnapshot().email ?? undefined) : undefined;
    return { email, senderAuthenticated: email?.senderAuthenticated === true, thread: email === undefined ? [] : [email.messageId] };
  }

  /**
   * ADR-0095 sections 6 and 10: the number of the ticket a move or a split opened this one from, which the customer knows; empty for any other ticket. Read
   * only for a rule's notice: only the rules of those two triggers may name it.
   */
  private async previousNumberOf(snapshot: ReturnType<Ticket['toSnapshot']>): Promise<string> {
    const origin = snapshot.origin;
    if (origin === null || origin === undefined || (origin.kind !== 'MOVE' && origin.kind !== 'SPLIT')) return '';
    const found = await this.deps.tickets.findById(origin.ticketId);
    return found.isSome() ? found.unwrap().number : '';
  }

  /**
   * ADR-0053 §4.4: an escalation notice of the ticket left within the last 24 hours, whatever its window, the notices of the rules that stand for it
   * included (ADR-0085 §9). One of another window that may have left without an
   * answer (handed over, still pending its retry), opened within `UNCERTAIN_NOTICE_HORIZON_MS`, counts as left now: its retry is then skipped as WINDOW_CLOSED, so it is never known, and two notices to
   * the customer within 24 hours are worse than one (at most once).
   */
  private async notifiedRecently(ticketId: string, recordId: string, ctx: DomainContext): Promise<boolean> {
    const last = await this.deps.log.lastSentAt(ticketId, SystemNoticeKind.ESCALATION_NOTICE);
    if (last !== undefined && ctx.now.getTime() - last.getTime() < ESCALATION_NOTICE_SEPARATION_MS) return true;
    return this.deps.log.uncertainOther(ticketId, SystemNoticeKind.ESCALATION_NOTICE, recordId, new Date(ctx.now.getTime() - UNCERTAIN_NOTICE_HORIZON_MS));
  }

  /**
   * ADR-0085 §9: the acknowledgement and the escalation notice became pre-created rules, and the release that did it stopped scheduling the old notices. A
   * process of the previous release may still schedule both an old notice and the notice of its rule for one occasion until it is replaced (the migration
   * runs before the old processes stop), and an old notice scheduled before the deploy still runs. So an old notice and the notice of the rule that
   * replaced it read each other's records of the ticket (never both; at most once, as the notices prefer):
   *
   * - `LEFT`: its counterpart left: this one is superseded.
   * - `PENDING`: its counterpart was opened first and may still leave: this one waits for it (deferred, no attempt spent, nothing settled), to `until`, and
   *   reads again. Only one opened within `UNCERTAIN_NOTICE_HORIZON_MS` counts, as for `uncertainOther`: a run that died with it never silences the ticket.
   * - `NONE`: no counterpart left nor may still leave (FAILED and SKIPPED ones never count): this one goes on.
   *
   * The counterpart of the acknowledgement is any of the ticket (one per ticket); that of the escalation notice one of the last 24 hours (ADR-0053 §4.4:
   * never two in 24 hours).
   */
  private async counterpartState(record: SystemNoticeRecord, ruleId: string | undefined, ctx: DomainContext): Promise<{ readonly state: 'LEFT' | 'NONE' } | { readonly state: 'PENDING'; readonly until: Date }> {
    if (this.deps.precreatedRules === undefined || record.kind === SystemNoticeKind.NOT_SUPPORT) return { state: 'NONE' };
    const rules = await this.deps.precreatedRules.noticeRulesOf(record.productId);
    const counterpart = rules === undefined ? undefined : counterpartOf(record.kind, ruleId, rules);
    if (counterpart === undefined) return { state: 'NONE' };
    const since = counterpart.oncePerTicket ? new Date(0) : new Date(ctx.now.getTime() - ESCALATION_NOTICE_SEPARATION_MS);
    const others = await this.deps.log.recordsOf(record.ticketId, counterpart.kind, since, counterpart.ruleId);
    if (others.some((other) => other.status === 'SENT')) return { state: 'LEFT' };
    const horizon = ctx.now.getTime() - UNCERTAIN_NOTICE_HORIZON_MS;
    const awaited = others.filter((other) => other.status === 'PENDING' && openedBefore(other, record) && other.createdAt.getTime() >= horizon);
    if (awaited.length === 0) return { state: 'NONE' };
    // Read again within a minute, and never later than the moment the oldest awaited one stops counting.
    const stopsCounting = Math.min(...awaited.map((other) => other.createdAt.getTime() + UNCERTAIN_NOTICE_HORIZON_MS));
    return { state: 'PENDING', until: new Date(Math.min(ctx.now.getTime() + UNAVAILABLE_WAIT_MS, stopsCounting)) };
  }

  /** ADR-0085 §3: the rule's notice while the rule is on and still sends it; read when it runs, as the product's templates are. */
  private async automationNoticeOf(productId: string, ruleId: string): Promise<AutomationRuleNotice | undefined> {
    if (this.deps.automationNotices === undefined) return undefined;
    const notice = await this.deps.automationNotices.noticeOf(productId, ruleId);
    return notice.isSome() ? notice.unwrap() : undefined;
  }

  /**
   * ADR-0053 §4.3, §4.5: the escalation notice leaves only while its own window is the ticket's open one. The notice of a rule on «escalation created» was
   * scheduled after the same grace wait and leaves while the ticket has an open window: every escalation closed during the wait sends nothing, and a window
   * that opened again meanwhile has its own run of the rule, which the 24 hours between two notices keeps to one (ADR-0085 §9).
   */
  private async escalationWindowOpen(ticketId: string, run: SendSystemNoticeRun): Promise<boolean> {
    const open = await this.deps.escalations.openWindowOf(ticketId);
    return run.kind === SystemNoticeKind.ESCALATION_NOTICE ? open === run.windowKey : open !== null;
  }

  private async noticeOf(run: SendSystemNoticeRun, ticket: Ticket, product: ProductReplySettings, record: SystemNoticeRecord, seen: readonly string[], automationTemplate?: string, surveyLink?: string, missing?: MissingFieldsAsked): Promise<OutboundSystemNotice> {
    const snapshot = ticket.toSnapshot();
    const team = snapshot.ownerTeamId === null ? undefined : await this.deps.teams.nameOf(snapshot.ownerTeamId);
    const conversation = await this.deps.conversations.findByTicket(ticket.id);
    const language = product.customerLanguage ?? CustomerLanguage.ES;
    const notSupport = run.kind === SystemNoticeKind.NOT_SUPPORT;
    const inReplyTo = seen[seen.length - 1] ?? null;
    return {
      noticeId: record.id,
      kind: run.kind,
      ticketId: ticket.id,
      productId: ticket.productId as string,
      ticketNumber: notSupport ? null : snapshot.number,
      subject: notSupport ? { kind: 'FIXED', text: NOT_SUPPORT_NOTICE_TEXTS[language].subject } : { kind: 'REPLY_TO', customerSubject: snapshot.originalSubject },
      text: this.textOf(run.kind, snapshot, product, language, automationTemplate, surveyLink, run.kind === SystemNoticeKind.AUTOMATION_NOTICE ? await this.previousNumberOf(snapshot) : '', run.kind === SystemNoticeKind.AUTOMATION_NOTICE ? await this.customerFieldsOf(snapshot, language, automationTemplate) : {}, { missingFields: missingFieldsText(missing?.fields ?? [], language), ...(missing?.link === undefined ? {} : { missingFieldsLink: missing.link }) }),
      senderName: team?.isSome() === true ? team.unwrap() : product.productName,
      to: { displayName: snapshot.contact.displayName, email: snapshot.contact.email },
      previousAttemptUncertain: record.handedOver > 0,
      thread: {
        threads: conversation.isSome() ? conversation.unwrap().toSnapshot().threads.map((thread) => ({ ...thread })) : [],
        inReplyTo,
        references: seen.slice(-MAX_REFERENCES),
      },
    };
  }

  /** The product's template filled with its allowed fields only (acknowledgement, escalation notice), or the fixed text (NOT_SUPPORT): never a message body. */
  /**
   * ADR-0118 §13, golden rule 1: the text of the values a rule's notice may show, by key: of the fields of the ticket's product the customer sees NOW (never a CONTEXT
   * one), read when it leaves, so a field hidden from the customer since the rule was saved shows nothing. Nothing is read for a template that names none.
   */
  private async customerFieldsOf(snapshot: ReturnType<Ticket['toSnapshot']>, language: CustomerLanguage, template: string | undefined): Promise<Readonly<Record<string, string>>> {
    if (template === undefined || customFieldPlaceholderKeysOf(template).length === 0 || snapshot.productId === null || this.deps.customFields === undefined) return {};
    return customerCustomFieldTextsOf(await this.deps.customFields.catalogOf(snapshot.productId), snapshot.customFields, language);
  }

  private textOf(
    kind: SystemNoticeKind,
    snapshot: ReturnType<Ticket['toSnapshot']>,
    product: ProductReplySettings,
    language: CustomerLanguage,
    automationTemplate?: string,
    surveyLink?: string,
    previousTicketNumber = '',
    customFields: Readonly<Record<string, string>> = {},
    missing: Pick<AutomationNoticeValues, 'missingFields' | 'missingFieldsLink'> = {},
  ): string {
    switch (kind) {
      case SystemNoticeKind.SATISFACTION_SURVEY:
        return renderSatisfactionSurveyTemplate(product.satisfactionSurvey.template as string, {
          ticketNumber: snapshot.number,
          productName: product.productName,
          contactFirstName: contactFirstNameOf(snapshot.contact.displayName),
          surveyLink: surveyLink as string,
        });
      case SystemNoticeKind.AUTOMATION_NOTICE:
        // Golden rule 1 (ADR-0085 §6): the admin's template with the allowed fields only, never a message nor internal data.
        return renderAutomationNotice(automationTemplate as string, {
          ticketNumber: snapshot.number,
          productName: product.productName,
          contactFirstName: contactFirstNameOf(snapshot.contact.displayName),
          ticketSubject: acknowledgementSubjectOf(snapshot.originalSubject),
          previousTicketNumber,
          customFields,
          ...missing,
        });
      case SystemNoticeKind.ACKNOWLEDGEMENT:
        return renderAcknowledgement(product.acknowledgement.template as string, { ticketNumber: snapshot.number, ticketSubject: acknowledgementSubjectOf(snapshot.originalSubject), productName: product.productName });
      case SystemNoticeKind.ESCALATION_NOTICE:
        return renderEscalationNotice(product.escalationNotice.template as string, { ticketNumber: snapshot.number, productName: product.productName, contactFirstName: contactFirstNameOf(snapshot.contact.displayName) });
      case SystemNoticeKind.NOT_SUPPORT:
        return NOT_SUPPORT_NOTICE_TEXTS[language].text;
    }
  }

  /** A channel that throws said nothing: as a transient failure (it may have left, which the next attempt checks). Never logs the error's text. */
  private async handOver(notice: OutboundSystemNotice): Promise<SystemNoticeOutcome> {
    try {
      return await this.deps.channel.deliver(notice);
    } catch {
      return { kind: 'TRANSIENT_FAILURE' };
    }
  }

  private async after(outcome: SystemNoticeOutcome, record: SystemNoticeRecord, place: QuotaPlace, run: SendSystemNoticeRun, ruleId: string | undefined, ctx: DomainContext, request?: FieldRequest): Promise<TaskOutcome> {
    switch (outcome.kind) {
      case 'SENT':
        return this.sent(record, ctx, ruleId, request);
      case 'PERMANENT_FAILURE':
        return this.fail(record, place, outcome.reason, ctx);
      case 'UNAVAILABLE':
        return this.wait(record, place, outcome.until, ctx);
      case 'TRANSIENT_FAILURE':
        this.deps.logger.warn('system_notice_transient_failure', { ticketId: record.ticketId, kind: record.kind, attempt: run.attempt });
        return run.attempt >= NOTICE_ATTEMPTS ? this.fail(record, place, 'RETRIES_EXHAUSTED', ctx) : TaskOutcome.retry(outcome.retryAt);
    }
  }

  /**
   * The channel (or the quota) cannot be used now: the notice waits without spending an attempt, at most an hour from its FIRST wait, and never past it, whatever
   * `until` the channel asked for. Past the hour it is given up.
   */
  private async wait(record: SystemNoticeRecord, place: QuotaPlace, until: Date | undefined, ctx: DomainContext): Promise<TaskOutcome> {
    const since = await this.deps.log.waitForChannel(record.id, ctx.now);
    if (since === undefined) return TaskOutcome.completed(); // another run settled it
    const deadline = since.getTime() + NOTICE_UNAVAILABLE_LIMIT_MS;
    if (ctx.now.getTime() >= deadline) return this.fail(record, place, 'CHANNEL_UNAVAILABLE', ctx);
    return TaskOutcome.deferred(new Date(Math.min((until ?? new Date(ctx.now.getTime() + UNAVAILABLE_WAIT_MS)).getTime(), deadline)));
  }

  /** SENT, the event of the ticket's audit trail and what it asked the customer for (ADR-0145 §3), in one unit of work: a notice another run settled first records nothing. Its quota place stays taken. */
  private async sent(record: SystemNoticeRecord, ctx: DomainContext, ruleId?: string, request?: FieldRequest): Promise<TaskOutcome> {
    await this.deps.unitOfWork.run(async () => {
      if (!(await this.deps.log.settle(record.id, { status: 'SENT', at: ctx.now }))) return Ok(undefined);
      if (request !== undefined) await this.deps.fieldRequests.record(request);
      // The notice of a rule names it (its contract requires it): its rule was resolved, or the run refused, before it was handed over.
      const payload = { ticketId: record.ticketId, productId: record.productId, ...(ruleId === undefined ? {} : { ruleId }) };
      const sentType = SENT_EVENT[record.kind];
      if (sentType !== undefined) await this.deps.events.record([eventOf(sentType, { type: 'Ticket', id: record.ticketId, productId: record.productId }, payload, ctx)]);
      return Ok(undefined);
    });
    this.deps.logger.info('system_notice_sent', { ticketId: record.ticketId, kind: record.kind });
    this.metrics.increment(SYSTEM_NOTICES_SENT, { kind: record.kind });
    return TaskOutcome.completed();
  }

  private async skip(record: SystemNoticeRecord, place: QuotaPlace, reason: NoticeSkipReason, ctx: DomainContext): Promise<TaskOutcome> {
    await this.settle(record, place, { status: 'SKIPPED', reason, at: ctx.now });
    this.deps.logger.info('system_notice_skipped', { ticketId: record.ticketId, kind: record.kind, reason });
    this.metrics.increment(SYSTEM_NOTICES_SKIPPED, { kind: record.kind, reason });
    return TaskOutcome.completed();
  }

  private async fail(record: SystemNoticeRecord, place: QuotaPlace, reason: NoticeFailureReason, ctx: DomainContext): Promise<TaskOutcome> {
    await this.settle(record, place, { status: 'FAILED', reason, at: ctx.now });
    this.deps.logger.warn('system_notice_failed', { ticketId: record.ticketId, kind: record.kind, reason });
    this.metrics.increment(SYSTEM_NOTICES_FAILED, { kind: record.kind, reason });
    return TaskOutcome.completed();
  }

  /**
   * A notice that did not leave gives back any place it held in the per-address limit (a no-op when it held none): a failure consumes nothing. Only when THIS
   * run settled it: a notice another run settled first (SENT) keeps its place.
   */
  private async settle(record: SystemNoticeRecord, place: QuotaPlace, change: NoticeChange): Promise<void> {
    if (await this.deps.log.settle(record.id, change)) await this.deps.quota.release(place);
  }

  private async released(place: QuotaPlace): Promise<TaskOutcome> {
    await this.deps.quota.release(place);
    return TaskOutcome.completed();
  }
}
