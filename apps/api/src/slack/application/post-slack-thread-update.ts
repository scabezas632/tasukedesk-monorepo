import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { slackChannelKeyOf, slackChannelTargetOf } from '../domain/slack-channel-binding.js';
import type { SlackChannelBinding } from '../domain/slack-channel-binding.js';
import type { SlackChannelBindings } from './ports/slack-channels.js';
import type { ChannelAudiences, ChannelPace, EscalationStep, EscalationStepContent, IntegrationContent, OpenSlackThread, SlackAudience, SlackBlock, SlackNoteEchoes, SlackPoster, SlackPostOutcome, SlackThreads, ThreadActions, TicketDigest, TicketDigests, TicketSharedFields, ThreadComposer, ThreadParentField, ThreadParentView, ThreadReplyView } from './ports/slack-threads.js';

/** ADR-0056 §4: the steps after which the escalation is still open, so the help desk can still act on it from the ticket's thread. */
const OPEN_STEPS: ReadonlySet<EscalationStep> = new Set<EscalationStep>(['OPENED', 'TAKEN', 'ASSIGNED', 'INFORMATION_REQUESTED', 'INFORMATION_PROVIDED', 'REDIRECTED', 'RELEASED']);
/** ADR-0070 §2: the steps with a text; `TAKEN`, `ASSIGNED` and `RELEASED` have none. */
const STEPS_WITH_TEXT: ReadonlySet<EscalationStep> = new Set<EscalationStep>(['OPENED', 'INFORMATION_REQUESTED', 'INFORMATION_PROVIDED', 'REDIRECTED', 'RESOLVED', 'RETURNED']);
/** ADR-0070 §2: the steps also told in the ticket's thread of the team's channel, only while the organization shows message content. */
const TEAM_STEPS: ReadonlySet<EscalationStep> = new Set<EscalationStep>(['OPENED', 'REDIRECTED', 'INFORMATION_REQUESTED', 'INFORMATION_PROVIDED']);


/** Added to the client timeout where the search of an unanswered parent starts: Slack's clock and ours may differ by a few seconds. */
const CLOCK_SKEW_MS = 5_000;
/**
 * How long the search of an unanswered parent is waited for while Slack cannot be read (a missing history scope, an outage). Past it the parent is posted:
 * at worst a duplicate parent, which is better than a ticket whose thread in that channel never opens.
 */
export const UNCERTAIN_SEARCH_EXPIRY_MS = 10 * 60_000;
/** How long a run waits for another run that is opening the same thread. */
const BUSY_WAIT_MS = 2_000;

/** What happened to a ticket that a Slack thread follows (docs/06): ids and closed facts, as the outbox events said them. Never a text. */
export type SlackThreadUpdate =
  | { readonly kind: 'OPENED'; readonly ticketId: string }
  | { readonly kind: 'TRIAGED'; readonly ticketId: string }
  | { readonly kind: 'ASSIGNED'; readonly ticketId: string }
  | { readonly kind: 'STATUS_CHANGED'; readonly ticketId: string; readonly to: StatusCategory }
  | { readonly kind: 'REOPENED'; readonly ticketId: string }
  | { readonly kind: 'DISCARDED'; readonly ticketId: string }
  | { readonly kind: 'CUSTOMER_MESSAGE' | 'INTERNAL_NOTE' | 'REPLY_SENT'; readonly ticketId: string; readonly messageId: string }
  /** SP-18: an escalation reached a team (opened or redirected to it): the ticket's thread in that team's channel. */
  | { readonly kind: 'TEAM_THREAD'; readonly ticketId: string; readonly teamId: string }
  /**
   * SP-18: a step of an escalation of the ticket, told in the ticket's thread. ADR-0070 §2: an information step names its request (`requestId`) and a
   * redirection its leg (`leg`, the redirection's number), so the text shown is that one, never «the last one»; with `teamId`, it is the copy for the
   * ticket's thread in that team's channel. All optional: an update queued before them is told as the fact alone.
   */
  | {
      readonly kind: 'ESCALATION';
      readonly ticketId: string;
      readonly escalationId: string;
      readonly event: EscalationStep;
      readonly requestId?: string | undefined;
      readonly leg?: number | undefined;
      readonly teamId?: string | undefined;
      /** ADR-0071 §9: a `RELEASED` step a person did (absent for the system's, and on updates queued before it). */
      readonly releasedByAgent?: true | undefined;
    }
  /** ADR-0056 §3: a note of an escalation of the ticket, in its thread of the product channel (`teamId` null) or of the team channel. */
  | { readonly kind: 'ESCALATION_NOTE'; readonly ticketId: string; readonly escalationId: string; readonly noteId: string; readonly teamId: string | null }
  /** ADR-0118 §12: the ticket's custom field values changed: its parents already posted are edited with the values now (never the values themselves here). */
  | { readonly kind: 'FIELDS_CHANGED'; readonly ticketId: string };

/** `DONE`: nothing more to do (posted, or nothing to post). `WAIT`: run again at `until` (the channel's pace, a 429, another run opening the thread). `RETRY`: Slack failed. */
export type ThreadOutcome = { readonly kind: 'DONE' } | { readonly kind: 'WAIT'; readonly until: Date } | { readonly kind: 'RETRY' };

const DONE: ThreadOutcome = { kind: 'DONE' };
const RETRY: ThreadOutcome = { kind: 'RETRY' };

/** The outcome of a run, without the ts of a thread it opened (a task needs the outcome only). */
const outcomeOf = (opened: ThreadOutcome): ThreadOutcome => (opened.kind === 'WAIT' ? { kind: 'WAIT', until: opened.until } : { kind: opened.kind });

export interface PostSlackThreadUpdateDeps {
  /** Whether the installation has a Slack app connected (ADR-0037: without one nothing is posted). */
  readonly connected: () => boolean;
  readonly tickets: TicketDigests;
  /** ADR-0118 §12: the ticket's shared custom field values, read when a parent is composed for an internal channel. */
  readonly fields: TicketSharedFields;
  readonly bindings: SlackChannelBindings;
  readonly threads: SlackThreads;
  readonly poster: SlackPoster;
  readonly pace: ChannelPace;
  readonly audiences: ChannelAudiences;
  readonly composer: ThreadComposer;
  /** The notes written from a Slack thread (SP-19): not mirrored back into the channel they came from. */
  readonly echoes: SlackNoteEchoes;
  /** ADR-0070: whether the organization shows message content in integrations, read when each post is composed. */
  readonly content: IntegrationContent;
  readonly clock: Clock;
  readonly logger: AppLogger;
  /** The Web API client's timeout: an unanswered post left at most this long before it was found unanswered. */
  readonly postTimeoutMs: number;
}

type Step<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly outcome: ThreadOutcome };

/**
 * docs/06, ADR-0054 §8: keeps the Slack thread of a ticket. The thread lives in the product's channel, or in the triage channel while the ticket has no
 * product; it is opened by the first update that finds none (the ticket's opening, or any later one when Slack was connected after it). Every other update
 * is a reply in it. Golden rule 2 is decided HERE, before any text is written: a channel shared with another organization (Slack Connect, `external`) gets
 * the number, the status category and the link, the fact that the customer wrote or was answered without the text, and nothing else: no subject, no
 * contact, no names, no internal note, no assignment, and no triage decision (where a ticket was classified, that it was discarded). Whether a channel is
 * external is asked of Slack before each post (`ChannelAudiences`), never only taken from when it was chosen: it may have been shared since. Posts go at the
 * channel's pace and a 429 is waited out. Slack has no idempotency key, so a post that may have reached Slack without an answer (`UNCERTAIN`: a timeout)
 * is never repeated blindly. A parent carries a mark (the ticket id) and its claim is kept with the instant: the next run that claims it looks for the mark
 * in the channel first and records the parent it finds instead of posting another (a search Slack cannot answer for `UNCERTAIN_SEARCH_EXPIRY_MS` is given up,
 * with a warning, and the parent posted). A reply is not looked for: it is dropped with a warning (at most once:
 * a missing mirror is better than a repeated one; the panel keeps the whole ticket). A parent whose claim was taken over while it was posted (a run slower
 * than the claim's minute) is left unrecorded with a warning, and the update goes to the thread that was recorded.
 */
export class PostSlackThreadUpdate {
  constructor(private readonly deps: PostSlackThreadUpdateDeps) {}

  async execute(update: SlackThreadUpdate, claimant: string): Promise<ThreadOutcome> {
    if (!this.deps.connected()) return DONE;
    if (update.kind === 'TEAM_THREAD') return outcomeOf(await this.openTeamThread(update.teamId, update.ticketId, claimant));
    const ticket = await this.deps.tickets.ticketOf(update.ticketId);
    if (ticket === undefined) return DONE;
    if (update.kind === 'ESCALATION_NOTE') return this.escalationNote(update, ticket, claimant);
    if (update.kind === 'FIELDS_CHANGED') return this.refreshParents(ticket, claimant);
    if (update.kind === 'ESCALATION' && update.teamId !== undefined) return this.teamStep({ ...update, teamId: update.teamId }, ticket, claimant);
    const binding = await this.deps.bindings.find(slackChannelKeyOf(ticket.productId === null ? { kind: 'TRIAGE' } : { kind: 'PRODUCT', productId: ticket.productId }));
    // A classified ticket opens its product thread (when the product has a channel), then says so in its triage thread.
    if (update.kind === 'TRIAGED') {
      if (binding !== undefined) {
        const opened = await this.openThread(ticket, binding, claimant, { description: true });
        if (!opened.ok) return opened.outcome;
        const described = await this.postDescription(ticket, binding.channelId, opened.value, claimant);
        if (described !== undefined) return described;
      }
      return this.announceTriage(ticket, binding?.channelId, claimant);
    }
    if (binding === undefined) return DONE;
    const opened = await this.openThread(ticket, binding, claimant, { description: true });
    if (!opened.ok) return opened.outcome;
    // ADR-0138: a thread this run or an earlier one opened for the product or for triage starts with the ticket's description, before any reply.
    const described = await this.postDescription(ticket, binding.channelId, opened.value, claimant);
    if (described !== undefined) return described;
    if (update.kind === 'OPENED') return DONE;
    if (update.kind === 'INTERNAL_NOTE' && (await this.deps.echoes.cameFrom(update.messageId, binding.channelId))) return DONE;
    const view = await this.replyView(update, ticket, opened.value.audience);
    return view === undefined ? DONE : this.postReply(ticket.id, binding.channelId, opened.value.ts, view, claimant, 'messageId' in update ? update.messageId : undefined);
  }

  /**
   * ADR-0138: the ticket's description as the first reply of a product or triage thread that still owes it (`SlackThreads.takeDescription`: taken by exactly one
   * run, so it is posted once however many runs reach the thread). It is the `CUSTOMER_MESSAGE` mirror of the message that opened the ticket, composed by the
   * same code as every later one (`replyView`), so no rule can differ: an external audience never gets it (not even the fact: golden rule 2), the files are
   * named only while the organization shows the content, and the signature and the contact's e-mail and phone are cut where the message is read. A post that
   * did not happen (the channel's pace, a 429, Slack down) gives it back and waits or retries; one Slack may have taken without answering, or refused, is
   * dropped with a warning like any reply (never repeated blind); a message that cannot be read is dropped. `undefined`: nothing to wait for, go on.
   */
  private async postDescription(ticket: TicketDigest, channelId: string, thread: { readonly ts: string; readonly audience: SlackAudience }, claimant: string): Promise<ThreadOutcome | undefined> {
    if (!(await this.deps.threads.takeDescription(ticket.id, channelId))) return undefined;
    let view: ThreadReplyView | undefined;
    let messageId: string | undefined;
    try {
      if (thread.audience === 'EXTERNAL') return undefined; // shared since the thread opened: dropped, not even the fact
      messageId = await this.deps.tickets.openingMessageIdOf(ticket.id);
      view = messageId === undefined ? undefined : await this.replyView({ kind: 'CUSTOMER_MESSAGE', ticketId: ticket.id, messageId }, ticket, thread.audience);
    } catch (error) {
      await this.deps.threads.restoreDescription(ticket.id, channelId);
      throw error;
    }
    if (view === undefined) return undefined;
    const outcome = await this.postReply(ticket.id, channelId, thread.ts, view, claimant, messageId);
    if (outcome.kind === 'DONE') return undefined;
    await this.deps.threads.restoreDescription(ticket.id, channelId); // not posted: the next run posts it
    return outcome;
  }

  /**
   * docs/06, SP-18: an escalation gets a thread of its own in the target team's channel, opened when the escalation is opened to the team or redirected to it
   * (the `TEAM_THREAD` update). It opens (once) the thread of the ticket in the team's channel, cut to that channel's audience, and answers its ts.
   */
  async openTeamThread(teamId: string, ticketId: string, claimant: string): Promise<ThreadOutcome & { readonly threadTs?: string }> {
    if (!this.deps.connected()) return DONE;
    const ticket = await this.deps.tickets.ticketOf(ticketId);
    const binding = await this.deps.bindings.find(slackChannelKeyOf({ kind: 'TEAM', teamId }));
    if (ticket === undefined || binding === undefined) return DONE;
    const opened = await this.openThread(ticket, binding, claimant);
    return opened.ok ? { kind: 'DONE', threadTs: opened.value.ts } : opened.outcome;
  }

  /**
   * ADR-0056 §3: a note of an escalation, posted with its author and text in the ticket's thread of the product channel or of the team channel (opened when
   * missing). An escalation is internal: a channel shared with another organization gets nothing, not even the fact. The note is not posted back into the
   * channel it was written in from Slack.
   */
  private async escalationNote(update: Extract<SlackThreadUpdate, { kind: 'ESCALATION_NOTE' }>, ticket: TicketDigest, claimant: string): Promise<ThreadOutcome> {
    if (ticket.productId === null) return DONE; // an escalation never has a ticket in triage
    const key = update.teamId === null ? slackChannelKeyOf({ kind: 'PRODUCT', productId: ticket.productId }) : slackChannelKeyOf({ kind: 'TEAM', teamId: update.teamId });
    const binding = await this.deps.bindings.find(key);
    if (binding === undefined) return DONE;
    const audience = await this.audienceOf(binding);
    if (audience === undefined) return RETRY;
    if (audience === 'EXTERNAL') return DONE;
    if (await this.deps.echoes.cameFrom(update.noteId, binding.channelId)) return DONE;
    const note = await this.deps.tickets.escalationNoteOf(update.escalationId, update.noteId);
    if (note === undefined || !note.ticketIds.includes(ticket.id)) return DONE;
    const productThread = update.teamId === null;
    const opened = await this.openThread(ticket, binding, claimant, { description: productThread });
    if (!opened.ok) return opened.outcome;
    // ADR-0138: a product thread that a note opens starts with the ticket's description too, before the note; a team thread never gets it.
    if (productThread) {
      const described = await this.postDescription(ticket, binding.channelId, opened.value, claimant);
      if (described !== undefined) return described;
    }
    return this.post(ticket.id, binding.channelId, opened.value.ts, this.deps.composer.reply({ kind: 'ESCALATION_NOTE', authorName: note.authorName, body: note.body }), claimant);
  }

  /**
   * ADR-0070 §2: a step of an escalation in the ticket's thread of the team's channel (opened when missing), only while the organization shows message content
   * (otherwise the team thread gets nothing new, as before) and never in a channel shared with another organization. An opening and a redirection to the team
   * carry the escalation's reason and summary (a redirection, its own reason too); a question and its answer, their text; without its text, the step is the fact alone. No buttons: they are the
   * help desk's.
   */
  private async teamStep(update: Extract<SlackThreadUpdate, { kind: 'ESCALATION' }> & { readonly teamId: string }, ticket: TicketDigest, claimant: string): Promise<ThreadOutcome> {
    if (ticket.productId === null) return DONE;
    // ADR-0071 §9: a release by a person is told to the team that must take it, whatever the setting: the step carries no text a person wrote.
    if (update.event === 'RELEASED' && update.releasedByAgent === true) return this.teamRelease(update.teamId, ticket, claimant);
    if (!TEAM_STEPS.has(update.event)) return DONE;
    if (!(await this.deps.content.isOn())) return DONE;
    const binding = await this.deps.bindings.find(slackChannelKeyOf({ kind: 'TEAM', teamId: update.teamId }));
    if (binding === undefined) return DONE;
    const audience = await this.audienceOf(binding);
    if (audience === undefined) return RETRY;
    if (audience === 'EXTERNAL') return DONE;
    const content = await this.teamStepContent(update, ticket);
    const opened = await this.openThread(ticket, binding, claimant);
    if (!opened.ok) return opened.outcome;
    const view: ThreadReplyView = { kind: 'ESCALATION', event: update.event, thread: 'TEAM', ...(content === undefined ? {} : { content }) };
    return this.post(ticket.id, binding.channelId, opened.value.ts, this.deps.composer.reply(view), claimant);
  }

  /** ADR-0071 §9: the warning of a release by a person in the ticket's thread of the team's channel (opened when missing); never in a shared channel. */
  private async teamRelease(teamId: string, ticket: TicketDigest, claimant: string): Promise<ThreadOutcome> {
    const binding = await this.deps.bindings.find(slackChannelKeyOf({ kind: 'TEAM', teamId }));
    if (binding === undefined) return DONE;
    const audience = await this.audienceOf(binding);
    if (audience === undefined) return RETRY;
    if (audience === 'EXTERNAL') return DONE;
    const opened = await this.openThread(ticket, binding, claimant);
    if (!opened.ok) return opened.outcome;
    return this.post(ticket.id, binding.channelId, opened.value.ts, this.deps.composer.reply({ kind: 'ESCALATION', event: 'RELEASED', thread: 'TEAM', releasedByAgent: true }), claimant);
  }

  /**
   * The text of a step in the team's thread: the step's own, but for an opening and a redirection, which carry the escalation's reason and summary; a
   * redirection also carries why it was redirected (ADR-0070 §2, clarified 2026-10-20 by the user's decision), when its update names the leg.
   */
  private async teamStepContent(update: Extract<SlackThreadUpdate, { kind: 'ESCALATION' }>, ticket: TicketDigest): Promise<EscalationStepContent | undefined> {
    if (update.event !== 'OPENED' && update.event !== 'REDIRECTED') return this.textOf(update, update.event, ticket);
    const opening = await this.textOf({ ...update, requestId: undefined, leg: undefined }, 'OPENED', ticket); // the opening's text names no request or leg
    if (opening === undefined || opening.text.kind !== 'REASON_AND_SUMMARY' || update.event !== 'REDIRECTED') return opening;
    const redirect = await this.textOf(update, 'REDIRECTED', ticket);
    return redirect?.text.kind === 'TEXT' ? { ...opening, text: { ...opening.text, redirectReason: redirect.text.text } } : opening;
  }

  /**
   * ADR-0018: the ticket's thread in the triage channel says the ticket was classified and in which product it continues. Only there: never in a thread of
   * another channel (a team's, or a product's), and not at all when the triage channel is now shared with another organization (a triage decision is
   * internal) or is the product's own channel (the thread just goes on).
   */
  private async announceTriage(ticket: TicketDigest, productChannelId: string | undefined, claimant: string): Promise<ThreadOutcome> {
    const triage = await this.deps.bindings.find(slackChannelKeyOf({ kind: 'TRIAGE' }));
    if (triage === undefined || triage.channelId === productChannelId) return DONE;
    const ts = await this.deps.threads.find(ticket.id, triage.channelId);
    if (ts === undefined) return DONE;
    const audience = await this.audienceOf(triage);
    if (audience === undefined) return RETRY;
    if (audience === 'EXTERNAL') return DONE;
    return this.post(ticket.id, triage.channelId, ts, this.deps.composer.reply({ kind: 'TRIAGED_AWAY', productName: ticket.productName }), claimant);
  }

  /**
   * ADR-0118 §12: after a change of the custom field values, every parent of the ticket already posted in a channel chosen for its product or for a team is
   * composed again exactly as `ensureParent` composes it (the same facts and buttons, the values read now, a TEXT only while the organization shows message
   * content) and edited in place (`chat.update`). No thread is opened and nothing new is posted. A channel shared with another organization is left as it is:
   * its parent never lists a value. A thread in a channel no longer chosen for the product or a team (the triage channel, a channel chosen again) and one in a
   * channel chosen for several of them, whose parent cannot be known to have had which buttons, are left as they are. Edits say the same thing again, so a
   * run that waits or retries edits every parent again: safe, and Slack answers the same.
   */
  private async refreshParents(ticket: TicketDigest, claimant: string): Promise<ThreadOutcome> {
    if (ticket.productId === null) return DONE; // a ticket in triage lists no value
    const threads = await this.deps.threads.threadsOf(ticket.id);
    if (threads.length === 0) return DONE;
    const product = await this.deps.bindings.find(slackChannelKeyOf({ kind: 'PRODUCT', productId: ticket.productId }));
    for (const thread of threads) {
      const binding = await this.parentBindingOf(thread, product);
      if (binding === undefined) continue;
      const audience = await this.audienceOf(binding);
      if (audience === undefined) return RETRY;
      if (audience === 'EXTERNAL') continue;
      const view = await this.parentView(ticket, audience, actionsOf(binding, ticket));
      const edited = await this.edit(ticket.id, thread, view, claimant);
      if (edited !== undefined) return edited;
    }
    return DONE;
  }

  /** The one binding the thread's channel is chosen for now: the product's or a team's. `undefined` for none, or for several (its buttons are not known). */
  private async parentBindingOf(thread: OpenSlackThread, product: SlackChannelBinding | undefined): Promise<SlackChannelBinding | undefined> {
    const teams = await this.deps.bindings.teamsAt(thread.channelId);
    const candidates = (product?.channelId === thread.channelId ? 1 : 0) + teams.length;
    if (candidates !== 1) return undefined;
    const [team] = teams;
    return team === undefined ? product : this.deps.bindings.find(slackChannelKeyOf({ kind: 'TEAM', teamId: team }));
  }

  /** One parent edited at the channel's pace; `undefined` to go on with the next one. An uncertain edit is retried: it says the same again. */
  private async edit(ticketId: string, thread: OpenSlackThread, view: ThreadParentView, claimant: string): Promise<ThreadOutcome | undefined> {
    const { channelId, ts } = thread;
    const wait = this.deps.pace.reserve(channelId, this.deps.clock.now(), claimant);
    if (wait !== undefined) return { kind: 'WAIT', until: wait };
    const blocks = this.deps.composer.parentBlocks(view);
    const outcome = await this.deps.poster.update({ ticketId, channelId, ts, text: this.deps.composer.parent(view), ...(blocks === undefined ? {} : { blocks }) });
    if (outcome.kind === 'POSTED') return undefined;
    if (outcome.kind === 'UNCERTAIN') return RETRY;
    const failed = this.failed(outcome, ticketId, channelId);
    return failed.kind === 'DONE' ? undefined : failed;
  }

  /** External when it was chosen so, or when Slack says so now (shared since); `undefined` when Slack cannot tell. */
  private async audienceOf(binding: SlackChannelBinding): Promise<SlackAudience | undefined> {
    return binding.external ? 'EXTERNAL' : this.deps.audiences.audienceOf(binding.channelId);
  }

  /** The thread of the ticket in the binding's channel, opened when there is none, with who reads that channel now. */
  private async openThread(ticket: TicketDigest, binding: SlackChannelBinding, claimant: string, options: { readonly description?: boolean } = {}): Promise<Step<{ readonly ts: string; readonly audience: SlackAudience }>> {
    const audience = await this.audienceOf(binding);
    if (audience === undefined) return { ok: false, outcome: RETRY };
    // ADR-0138 §2: only a thread of the product or of triage, in a channel nobody outside the organization reads, owes the description.
    const parent = await this.ensureParent(ticket, binding, audience, claimant, options.description === true && audience === 'INTERNAL');
    return parent.ok ? { ok: true, value: { ts: parent.value, audience } } : parent;
  }

  private async ensureParent(ticket: TicketDigest, binding: SlackChannelBinding, audience: SlackAudience, claimant: string, descriptionDue: boolean): Promise<Step<string>> {
    const channelId = binding.channelId;
    const existing = await this.deps.threads.find(ticket.id, channelId);
    if (existing !== undefined) return { ok: true, value: existing };
    const now = this.deps.clock.now();
    const claim = await this.deps.threads.claim(ticket.id, channelId, claimant, now);
    if (claim.kind === 'READY') return { ok: true, value: claim.ts };
    if (claim.kind === 'REMOVED') return { ok: false, outcome: DONE };
    if (claim.kind === 'BUSY') return { ok: false, outcome: this.busy(now) };
    if (claim.uncertainSince !== undefined) {
      const search = await this.deps.poster.findParent(channelId, ticket.id, new Date(claim.uncertainSince.getTime() - this.deps.postTimeoutMs - CLOCK_SKEW_MS));
      if (search.kind === 'FOUND') return this.record(ticket.id, channelId, claimant, search.ts, descriptionDue);
      if (search.kind === 'UNAVAILABLE') {
        // The claim and its instant stay for the next run, until the search has been waited for long enough.
        if (now.getTime() - claim.uncertainSince.getTime() < UNCERTAIN_SEARCH_EXPIRY_MS) return { ok: false, outcome: RETRY };
        this.deps.logger.warn('slack_parent_search_expired', { ticketId: ticket.id, channelId });
      }
    }
    const wait = this.deps.pace.reserve(channelId, now, claimant);
    if (wait !== undefined) {
      if (claim.uncertainSince === undefined) await this.deps.threads.abandon(ticket.id, channelId, claimant);
      return { ok: false, outcome: { kind: 'WAIT', until: wait } };
    }
    const view = await this.parentView(ticket, audience, actionsOf(binding, ticket));
    const blocks = this.deps.composer.parentBlocks(view);
    const outcome = await this.deps.poster.post({ ticketId: ticket.id, channelId, threadTs: undefined, text: this.deps.composer.parent(view), ...(blocks === undefined ? {} : { blocks }) });
    if (outcome.kind === 'POSTED') return this.record(ticket.id, channelId, claimant, outcome.ts, descriptionDue);
    if (outcome.kind === 'UNCERTAIN') {
      await this.deps.threads.uncertain(ticket.id, channelId, claimant, this.deps.clock.now());
      this.deps.logger.warn('slack_post_uncertain', { ticketId: ticket.id, channelId });
      return { ok: false, outcome: RETRY };
    }
    await this.deps.threads.abandon(ticket.id, channelId, claimant);
    return { ok: false, outcome: this.failed(outcome, ticket.id, channelId) };
  }

  /** Records the parent's ts while this run still holds the claim; otherwise the thread recorded by the run that took it over is the ticket's. */
  private async record(ticketId: string, channelId: string, claimant: string, ts: string, descriptionDue: boolean): Promise<Step<string>> {
    if (await this.deps.threads.complete(ticketId, channelId, claimant, ts, this.deps.clock.now(), { descriptionDue })) return { ok: true, value: ts };
    this.deps.logger.warn('slack_thread_parent_orphaned', { ticketId, channelId });
    return { ok: false, outcome: this.busy(this.deps.clock.now()) };
  }

  private busy(now: Date): ThreadOutcome {
    return { kind: 'WAIT', until: new Date(now.getTime() + BUSY_WAIT_MS) };
  }

  private async parentView(ticket: TicketDigest, audience: SlackAudience, actions: ThreadActions | undefined): Promise<ThreadParentView> {
    const common = { ticketId: ticket.id, number: ticket.number, inTriage: ticket.productId === null, statusCategory: ticket.statusCategory };
    if (audience === 'EXTERNAL') return { audience, ...common };
    const fields = await this.sharedFieldsOf(ticket);
    return {
      audience,
      ...common,
      subject: ticket.subject,
      contactName: ticket.contactName,
      companyName: ticket.companyName,
      ...(actions === undefined ? {} : { actions }),
      ...(fields.length === 0 ? {} : { fields }),
    };
  }

  /**
   * ADR-0118 §12, Q11: the shared custom field values an internal parent lists (the ticket's thread and the escalation's in a team channel alike): every type,
   * but a TEXT, and the names of a FILE field's files, only while the organization shows message content (read now, ADR-0070 §4, and only when there is one). None in triage: no product, no catalog.
   */
  private async sharedFieldsOf(ticket: TicketDigest): Promise<readonly ThreadParentField[]> {
    if (ticket.productId === null) return [];
    const shared = await this.deps.fields.sharedFieldsOf(ticket.id);
    // ADR-0143 §10: the names of a FILE field's files are what a person wrote, like a TEXT: only while the organization shows message content. Its count always shows.
    const showText = shared.some((field) => field.writtenByPerson || (field.fileNames?.length ?? 0) > 0) && (await this.deps.content.isOn());
    return shared
      .filter((field) => showText || !field.writtenByPerson)
      .map((field) => ({ label: field.label, text: field.text, ...(showText && field.fileNames !== undefined && field.fileNames.length > 0 ? { fileNames: field.fileNames } : {}) }));
  }

  /** The reply an update makes in a channel of that audience; `undefined` when the audience must not see it at all. */
  private async replyView(update: Exclude<SlackThreadUpdate, { kind: 'OPENED' | 'TRIAGED' | 'TEAM_THREAD' | 'ESCALATION_NOTE' | 'FIELDS_CHANGED' }>, ticket: TicketDigest, audience: SlackAudience): Promise<ThreadReplyView | undefined> {
    switch (update.kind) {
      case 'ESCALATION':
        // Golden rule 2: an escalation is internal. A shared channel learns of it only through the status of the ticket (internal review reads ON_HOLD).
        // ADR-0056 §4: a step that leaves it open carries the help desk's buttons (a note; an answer to a request for information).
        if (audience === 'EXTERNAL') return undefined;
        return this.escalationStep(update, ticket);
      case 'ASSIGNED':
        return audience === 'EXTERNAL' ? undefined : { kind: 'ASSIGNED', assigneeName: ticket.assigneeName };
      case 'STATUS_CHANGED':
        return { kind: 'STATUS_CHANGED', to: update.to };
      // Reopening is a change of status category, which an external channel may see. A discard is a triage decision (ADR-0035: not a support case), as
      // internal as the product a ticket was classified into: an external channel never learns it.
      case 'REOPENED':
        return { kind: 'REOPENED' };
      case 'DISCARDED':
        return audience === 'EXTERNAL' ? undefined : { kind: 'DISCARDED' };
      case 'CUSTOMER_MESSAGE':
      case 'INTERNAL_NOTE':
      case 'REPLY_SENT': {
        const internal = update.kind === 'INTERNAL_NOTE';
        if (internal && audience === 'EXTERNAL') return undefined;
        const message = await this.deps.tickets.messageOf(update.messageId);
        // The message must be the ticket's and of the visibility its update says: a note is never mirrored as a public message.
        if (message === undefined || message.ticketId !== ticket.id || message.visibility !== (internal ? 'INTERNAL' : 'PUBLIC')) return undefined;
        if (audience === 'EXTERNAL') return { kind: update.kind };
        // ADR-0070 §2: the files by name while the organization shows message content (read now); their number otherwise. Never the files themselves.
        const names = message.attachments > 0 && (await this.deps.content.isOn()) ? await this.deps.tickets.attachmentNamesOf(update.messageId) : [];
        const files = names.length === 0 ? {} : { files: { ticketId: ticket.id, inTriage: ticket.productId === null, names } };
        return { kind: update.kind, authorName: message.authorName, body: message.body, attachments: message.attachments, ...files };
      }
    }
  }

  /** An escalation step in an internal channel: the help desk's buttons while it stays open (ADR-0056 §4), and its text when the organization shows it. */
  private async escalationStep(update: Extract<SlackThreadUpdate, { kind: 'ESCALATION' }>, ticket: TicketDigest): Promise<ThreadReplyView> {
    const content = await this.stepContent(update, ticket);
    const actions = OPEN_STEPS.has(update.event) ? { actions: { ticketId: ticket.id, escalationId: update.escalationId, answer: update.event === 'INFORMATION_REQUESTED' } } : {};
    const released = update.event === 'RELEASED' && update.releasedByAgent === true ? { releasedByAgent: true as const } : {};
    return { kind: 'ESCALATION', event: update.event, ...actions, ...(content === undefined ? {} : { content }), ...released };
  }

  /**
   * ADR-0070 §2: the text of the step, only while the organization shows message content in integrations (read now, §4), and only when the escalation is still
   * the ticket's; otherwise the step is told as the fact alone.
   */
  private async stepContent(update: Extract<SlackThreadUpdate, { kind: 'ESCALATION' }>, ticket: TicketDigest): Promise<EscalationStepContent | undefined> {
    if (!STEPS_WITH_TEXT.has(update.event) || !(await this.deps.content.isOn())) return undefined;
    return this.textOf(update, update.event, ticket);
  }

  /** The text of `step` of the update's escalation (its exact request or leg), while the escalation is still the ticket's. */
  private async textOf(update: Extract<SlackThreadUpdate, { kind: 'ESCALATION' }>, step: EscalationStep, ticket: TicketDigest): Promise<EscalationStepContent | undefined> {
    const digest = await this.deps.tickets.escalationStepOf(update.escalationId, step, { requestId: update.requestId, leg: update.leg });
    if (digest === undefined || !digest.ticketIds.includes(ticket.id)) return undefined;
    return { ticketId: ticket.id, text: digest.text };
  }

  /** A reply composed from its view. One that carries the text of a message names it (ADR-0191 §7); a channel that gets no text gets no name either. */
  private postReply(ticketId: string, channelId: string, threadTs: string, view: ThreadReplyView, claimant: string, messageId?: string): Promise<ThreadOutcome> {
    return this.post(ticketId, channelId, threadTs, this.deps.composer.reply(view), claimant, this.deps.composer.replyBlocks(view), 'body' in view ? messageId : undefined);
  }

  private async post(ticketId: string, channelId: string, threadTs: string, text: string, claimant: string, blocks?: readonly SlackBlock[], messageId?: string): Promise<ThreadOutcome> {
    const wait = this.deps.pace.reserve(channelId, this.deps.clock.now(), claimant);
    if (wait !== undefined) return { kind: 'WAIT', until: wait };
    const outcome = await this.deps.poster.post({ ticketId, channelId, threadTs, text, ...(blocks === undefined ? {} : { blocks }), ...(messageId === undefined ? {} : { messageId }) });
    return outcome.kind === 'POSTED' ? DONE : this.failed(outcome, ticketId, channelId);
  }

  private failed(outcome: Exclude<SlackPostOutcome, { kind: 'POSTED' }>, ticketId: string, channelId: string): ThreadOutcome {
    switch (outcome.kind) {
      case 'UNCERTAIN':
        this.deps.logger.warn('slack_post_uncertain', { ticketId, channelId });
        return DONE;
      case 'RATE_LIMITED':
        return { kind: 'WAIT', until: new Date(this.deps.clock.now().getTime() + Math.max(1, outcome.retryAfterSeconds) * 1000) };
      case 'UNAVAILABLE':
        return RETRY;
      case 'REFUSED':
        this.deps.logger.warn('slack_post_refused', { ticketId, channelId, code: outcome.code });
        return DONE;
    }
  }
}

/** SP-19: the buttons of a parent by the channel it opens in: the ticket's in its product channel, the escalation's in a team's; none in triage. */
function actionsOf(binding: SlackChannelBinding, ticket: TicketDigest): ThreadActions | undefined {
  const target = slackChannelTargetOf(binding.key);
  if (target.kind === 'TEAM') return { kind: 'ESCALATION', teamId: target.teamId };
  if (target.kind === 'PRODUCT' && ticket.productId !== null) return { kind: 'TICKET' };
  return undefined;
}
