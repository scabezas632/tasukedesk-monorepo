import type { AppLogger } from '../../shared/application/app-logger.js';
import type { EventDispatcher } from '../../shared/application/event-dispatcher.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { SystemNoticeLog } from '../../ticketing/application/ports/system-notice.log.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { SATISFACTION_SURVEY_EXPIRY_DAYS } from '../../shared/kernel/satisfaction-survey-settings.js';
import type { SatisfactionSurveySettings } from '../../shared/kernel/satisfaction-survey-settings.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { ReplySettingsDirectory } from '../../ticketing/application/ports/reply-settings.directory.js';
import { SendSystemNotice } from '../../ticketing/application/send-system-notice.js';
import { SystemNoticeKind } from '../../ticketing/application/system-notice.policy.js';
import type { SatisfactionSurveyLink } from './ports/satisfaction-survey-link.js';
import type { TicketSurveyContext, TicketSurveyContextReader } from './ports/ticket-survey-context.js';
import { SatisfactionSurvey, type SurveySkipReason } from '../domain/satisfaction-survey.js';
import type { SatisfactionSurveyRepository } from '../domain/satisfaction-survey.repository.js';

/** ponytail: caps in-process outbox drains after a notice; raise if legitimate survey delivery needs more passes. */
const MAX_OUTBOX_DRAIN_PASSES = 32;

export interface SendSatisfactionSurveyCommand {
  readonly tenantId: TenantId;
  readonly ticketId: string;
  readonly resolutionCycle: number;
  /** Scheduler attempt of `satisfaction.send-survey` (passed through to the system notice). */
  readonly attempt?: number;
}

/**
 * ADR-0086 §1, §4: runs when `satisfaction.send-survey` is due. Applies suppressions, opens the survey aggregate, sends the system notice, then records
 * `satisfaction.survey-sent` when the channel accepts it. Skips record `satisfaction.survey-skipped` without creating a survey.
 */
export class SendSatisfactionSurvey {
  constructor(
    private readonly tickets: TicketSurveyContextReader,
    private readonly surveys: SatisfactionSurveyRepository,
    private readonly products: ReplySettingsDirectory,
    private readonly notices: SendSystemNotice,
    private readonly noticeLog: SystemNoticeLog,
    private readonly links: SatisfactionSurveyLink,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly logger: AppLogger,
    private readonly dispatcher?: EventDispatcher & { drain?: () => Promise<number> },
  ) {}

  async execute(command: SendSatisfactionSurveyCommand): Promise<TaskOutcome> {
    const ticket = await this.tickets.contextOf(command.ticketId);
    if (ticket === undefined) return TaskOutcome.completed();
    const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'satisfaction-survey' } });
    // A retry after the notice already settled finishes that survey first: the skip checks below describe whether to send one now, and the ticket or the
    // product may have changed since it left (reopened, discarded, surveys turned off), which must not record a skip for a survey the customer received.
    const existing = await this.surveys.findByTicketAndCycle(command.ticketId, command.resolutionCycle);
    if (existing.isSome() && existing.unwrap().toSnapshot().sentAt === null) {
      const settled = await this.markSentWhenNoticeLeft(existing.unwrap(), ticket.ticketId, ctx);
      if (settled === 'SENT') return TaskOutcome.completed();
      if (settled === 'NOT_SENT') return this.recordSkip(ticket, command.resolutionCycle, 'NOTICE_NOT_SENT', ctx);
    }
    const settings = await this.settingsOf(ticket.productId);
    const skip = await this.skipReason(ticket, command.resolutionCycle, settings, ctx.now);
    if (skip !== undefined) return this.recordSkip(ticket, command.resolutionCycle, skip, ctx);
    if (ticket.statusCategory !== 'SOLVED' && ticket.statusCategory !== 'CLOSED') return TaskOutcome.completed();
    if (ticket.resolutionCycle !== command.resolutionCycle) return TaskOutcome.completed();

    const attempt = command.attempt ?? 1;
    const settingsOk = settings as SatisfactionSurveySettings;
    let survey: SatisfactionSurvey;
    if (existing.isSome()) {
      // Unsent, and its notice has not settled yet (checked above): send the notice again.
      survey = existing.unwrap();
      if (survey.toSnapshot().sentAt !== null) return TaskOutcome.completed();
    } else {
      const expiresAt = new Date(ctx.now.getTime() + SATISFACTION_SURVEY_EXPIRY_DAYS * 24 * 3_600_000);
      const opened = SatisfactionSurvey.open(
        {
          ticketId: ticket.ticketId,
          productId: ticket.productId,
          contactId: ticket.contactId,
          resolutionCycle: command.resolutionCycle,
          source: ticket.source,
          scale: settingsOk.scale,
          assigneeId: ticket.assigneeId,
          ownerTeamId: ticket.ownerTeamId,
          topicId: ticket.topicId,
          expiresAt,
        },
        ctx,
      );
      if (opened.isErr()) {
        this.logger.warn('satisfaction_survey_open_failed', { ticketId: command.ticketId, resolutionCycle: command.resolutionCycle });
        return TaskOutcome.completed();
      }
      survey = opened.unwrap();
      const persisted = await this.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
        const saved = await this.surveys.save(survey);
        if (saved.isErr()) return saved;
        return Ok(undefined);
      });
      if (persisted.isErr()) throw persisted.unwrapErr();
    }

    const surveyLink = await this.links.linkFor({
      surveyId: survey.id,
      tenantId: command.tenantId,
      expiresAt: survey.toSnapshot().expiresAt ?? new Date(ctx.now.getTime() + SATISFACTION_SURVEY_EXPIRY_DAYS * 24 * 3_600_000),
    });
    if (surveyLink === undefined) {
      this.logger.warn('satisfaction_survey_link_unavailable', { ticketId: ticket.ticketId, resolutionCycle: command.resolutionCycle });
      return this.recordSkip(ticket, command.resolutionCycle, 'SURVEY_LINK_UNAVAILABLE', ctx);
    }
    const notice = await this.notices.execute({
      tenantId: command.tenantId,
      ticketId: ticket.ticketId,
      kind: SystemNoticeKind.SATISFACTION_SURVEY,
      surveyId: survey.id,
      surveyLink,
      attempt,
    });
    if (notice.kind !== 'COMPLETED') return notice;
    const drained = await this.drainOutbox();
    if (drained.hitLimit) {
      this.logger.warn('satisfaction_survey_outbox_drain_capped', { ticketId: ticket.ticketId, resolutionCycle: command.resolutionCycle, passes: drained.passes });
      return TaskOutcome.retry();
    }
    const settled = await this.markSentWhenNoticeLeft(survey, ticket.ticketId, ctx);
    if (settled === 'SENT') return TaskOutcome.completed();
    // The notice settled without leaving (a recipient condition skipped it, or it failed for good): retrying cannot send it.
    if (settled === 'NOT_SENT') return this.recordSkip(ticket, command.resolutionCycle, 'NOTICE_NOT_SENT', ctx);
    this.logger.warn('satisfaction_survey_notice_not_sent', { ticketId: ticket.ticketId, resolutionCycle: command.resolutionCycle, surveyId: survey.id });
    return TaskOutcome.retry();
  }

  /** Lets outbox-driven notice work finish before reading the system-notice log (Phase 1 in-process dispatcher). */
  private async drainOutbox(): Promise<{ readonly passes: number; readonly hitLimit: boolean }> {
    const drain = this.dispatcher?.drain;
    if (drain === undefined) return { passes: 0, hitLimit: false };
    let passes = 0;
    for (;;) {
      if (passes >= MAX_OUTBOX_DRAIN_PASSES) return { passes, hitLimit: true };
      const handled = await drain.call(this.dispatcher);
      passes += 1;
      if (handled === 0) return { passes, hitLimit: false };
    }
  }

  /**
   * Marks the survey sent when the notice record is SENT (idempotent; reloads the aggregate on retries). `NOT_SENT`: the record settled SKIPPED or FAILED and
   * will never move again; `PENDING`: no record yet, or it is still in progress.
   */
  private async markSentWhenNoticeLeft(
    survey: SatisfactionSurvey,
    ticketId: string,
    ctx: ReturnType<DomainContextFactory['create']>,
  ): Promise<'SENT' | 'NOT_SENT' | 'PENDING'> {
    const cycle = survey.toSnapshot().resolutionCycle;
    const record = await this.noticeLog.recordOf(ticketId, SystemNoticeKind.SATISFACTION_SURVEY, survey.id);
    if (record?.status === 'SKIPPED' || record?.status === 'FAILED') return 'NOT_SENT';
    if (record?.status !== 'SENT') return 'PENDING';
    const finished = await this.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const fresh = await this.surveys.findByTicketAndCycle(ticketId, cycle);
      const current = fresh.isSome() ? fresh.unwrap() : survey;
      if (current.toSnapshot().sentAt !== null) return Ok(undefined);
      current.markSent(ctx);
      return await this.surveys.save(current);
    });
    if (finished.isErr()) throw finished.unwrapErr();
    return 'SENT';
  }

  private async settingsOf(productId: string): Promise<SatisfactionSurveySettings | undefined> {
    const found = await this.products.replySettingsFor(productId);
    return found.isNone() ? undefined : found.unwrap().satisfactionSurvey;
  }

  /**
   * ADR-0086 §4, §11, in this order: the product switch, the fixed exclusions (discarded, the ticket's own mark, a stale cycle, the channel, an internal requester,
   * not resolved), a survey already sent for the cycle (one opened but unsent resumes sending, past the checks below), then the product's exclusion list (the company of the contact before the topic of the ticket, so a ticket
   * on both is skipped as `EXCLUDED_COMPANY`) and last the frequency cap, so `FREQUENCY_CAP` only counts contacts the product would survey.
   */
  private async skipReason(ticket: TicketSurveyContext, cycle: number, settings: SatisfactionSurveySettings | undefined, now: Date): Promise<SurveySkipReason | undefined> {
    if (settings === undefined || !settings.enabled || settings.template === null) return 'DISABLED';
    if (ticket.discarded) return 'TICKET_DISCARDED';
    if (ticket.satisfactionSurveySuppressed) return 'SURVEY_SUPPRESSED';
    if (ticket.resolutionCycle !== cycle) return 'CYCLE_STALE';
    if (ticket.source !== 'EMAIL') return 'CHANNEL_WITHOUT_SURVEY';
    if (ticket.firstPublicAuthorType === 'AGENT') return 'NOT_CUSTOMER_REQUESTER';
    if (ticket.statusCategory !== 'SOLVED' && ticket.statusCategory !== 'CLOSED') return 'TICKET_NOT_RESOLVED';
    const existing = await this.surveys.findByTicketAndCycle(ticket.ticketId, cycle);
    if (existing.isSome() && existing.unwrap().toSnapshot().sentAt !== null) return 'ALREADY_EXISTS';
    // A survey opened on an earlier attempt may already have its notice out: the list only keeps new surveys from opening.
    if (existing.isSome()) return undefined;
    if (ticket.companyId !== null && settings.excludedCompanyIds.includes(ticket.companyId)) return 'EXCLUDED_COMPANY';
    if (ticket.topicId !== null && settings.excludedTopicIds.includes(ticket.topicId)) return 'EXCLUDED_TOPIC';
    if (settings.frequencyCapDays > 0) {
      const since = new Date(now.getTime() - settings.frequencyCapDays * 24 * 3_600_000);
      if ((await this.surveys.countSentToContactSince(ticket.productId, ticket.contactId, since)) > 0) return 'FREQUENCY_CAP';
    }
    return undefined;
  }

  private async recordSkip(ticket: TicketSurveyContext, cycle: number, reason: SurveySkipReason, ctx: ReturnType<DomainContextFactory['create']>): Promise<TaskOutcome> {
    const event = SatisfactionSurvey.recordSkipped({ ticketId: ticket.ticketId, productId: ticket.productId, resolutionCycle: cycle, reason }, ctx);
    if (event.isErr()) return TaskOutcome.completed();
    await this.events.record([event.unwrap()], { dedupeKey: `satisfaction.survey-skipped:${ticket.ticketId}:${cycle}:${reason}` });
    return TaskOutcome.completed();
  }
}
