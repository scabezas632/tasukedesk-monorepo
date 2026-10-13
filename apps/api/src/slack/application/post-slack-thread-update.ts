import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { slackChannelKeyOf } from '../domain/slack-channel-binding.js';
import type { SlackChannelBinding } from '../domain/slack-channel-binding.js';
import type { SlackChannelBindings } from './ports/slack-channels.js';
import type { ChannelPace, SlackAudience, SlackPoster, SlackPostOutcome, SlackThreads, TicketDigest, TicketDigests, ThreadComposer, ThreadParentView, ThreadReplyView } from './ports/slack-threads.js';

/** A claim to open a thread that is older than this belongs to a run that died: another run takes it over. */
export const CLAIM_STALE_MS = 60_000;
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
  | { readonly kind: 'CUSTOMER_MESSAGE' | 'INTERNAL_NOTE' | 'REPLY_SENT'; readonly ticketId: string; readonly messageId: string };

/** `DONE`: nothing more to do (posted, or nothing to post). `WAIT`: run again at `until` (the channel's pace, a 429, another run opening the thread). `RETRY`: Slack failed. */
export type ThreadOutcome = { readonly kind: 'DONE' } | { readonly kind: 'WAIT'; readonly until: Date } | { readonly kind: 'RETRY' };

const DONE: ThreadOutcome = { kind: 'DONE' };

export interface PostSlackThreadUpdateDeps {
  /** Whether the installation has a Slack app connected (ADR-0037: without one nothing is posted). */
  readonly connected: () => boolean;
  readonly tickets: TicketDigests;
  readonly bindings: SlackChannelBindings;
  readonly threads: SlackThreads;
  readonly poster: SlackPoster;
  readonly pace: ChannelPace;
  readonly composer: ThreadComposer;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

type Step<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly outcome: ThreadOutcome };

/**
 * docs/06, ADR-0054 §8: keeps the Slack thread of a ticket. The thread lives in the product's channel, or in the triage channel while the ticket has no
 * product; it is opened by the first update that finds none (the ticket's opening, or any later one when Slack was connected after it). Every other update
 * is a reply in it. Golden rule 2 is decided HERE, before any text is written: a channel shared with another organization (Slack Connect, `external`) gets
 * the number, the status and the link, the fact that the customer wrote or was answered without the text, and nothing else: no subject, no contact, no
 * names, no internal note, no assignment. Posts go at the channel's pace and a 429 is waited out. A run that dies between Slack's answer and the record
 * may post once more on its retry (Slack has no idempotency key); the claim makes two threads for one ticket impossible otherwise.
 */
export class PostSlackThreadUpdate {
  constructor(private readonly deps: PostSlackThreadUpdateDeps) {}

  async execute(update: SlackThreadUpdate, claimant: string): Promise<ThreadOutcome> {
    if (!this.deps.connected()) return DONE;
    const ticket = await this.deps.tickets.ticketOf(update.ticketId);
    if (ticket === undefined) return DONE;
    const binding = await this.deps.bindings.find(slackChannelKeyOf(ticket.productId === null ? { kind: 'TRIAGE' } : { kind: 'PRODUCT', productId: ticket.productId }));
    if (binding !== undefined) {
      const parent = await this.ensureParent(ticket, binding, claimant);
      if (!parent.ok) return parent.outcome;
      if (update.kind === 'OPENED') return DONE;
      if (update.kind !== 'TRIAGED') {
        const view = await this.replyView(update, ticket, binding.external ? 'EXTERNAL' : 'INTERNAL');
        return view === undefined ? DONE : this.post(ticket.id, binding.channelId, parent.value, this.deps.composer.reply(view));
      }
    }
    return update.kind === 'TRIAGED' ? this.announceTriage(ticket, binding) : DONE;
  }

  /**
   * docs/06: an escalation gets a thread of its own in the target team's channel. Ready for the escalations context (Phase 3, docs/08), which does not exist
   * yet: no event calls it today. It opens (once) the thread of the ticket in the team's channel, cut to that channel's audience, and answers its ts.
   */
  async openTeamThread(teamId: string, ticketId: string, claimant: string): Promise<ThreadOutcome & { readonly threadTs?: string }> {
    if (!this.deps.connected()) return DONE;
    const ticket = await this.deps.tickets.ticketOf(ticketId);
    const binding = await this.deps.bindings.find(slackChannelKeyOf({ kind: 'TEAM', teamId }));
    if (ticket === undefined || binding === undefined) return DONE;
    const parent = await this.ensureParent(ticket, binding, claimant);
    return parent.ok ? { kind: 'DONE', threadTs: parent.value } : parent.outcome;
  }

  /** ADR-0018: the triage thread says the ticket was classified (and where it continues), once the product's thread, if any, is open. */
  private async announceTriage(ticket: TicketDigest, productBinding: SlackChannelBinding | undefined): Promise<ThreadOutcome> {
    const previous = await this.deps.threads.latestElsewhere(ticket.id, productBinding?.channelId ?? '');
    if (previous === undefined) return DONE;
    return this.post(ticket.id, previous.channelId, previous.ts, this.deps.composer.reply({ kind: 'TRIAGED_AWAY', productName: ticket.productName }));
  }

  private async ensureParent(ticket: TicketDigest, binding: SlackChannelBinding, claimant: string): Promise<Step<string>> {
    const existing = await this.deps.threads.find(ticket.id, binding.channelId);
    if (existing !== undefined) return { ok: true, value: existing };
    const now = this.deps.clock.now();
    const claim = await this.deps.threads.claim(ticket.id, binding.channelId, claimant, now);
    if (claim.kind === 'READY') return { ok: true, value: claim.ts };
    if (claim.kind === 'BUSY') return { ok: false, outcome: { kind: 'WAIT', until: new Date(now.getTime() + BUSY_WAIT_MS) } };
    const wait = this.deps.pace.reserve(binding.channelId, now);
    if (wait !== undefined) {
      await this.deps.threads.abandon(ticket.id, binding.channelId, claimant);
      return { ok: false, outcome: { kind: 'WAIT', until: wait } };
    }
    const outcome = await this.deps.poster.post({ channelId: binding.channelId, threadTs: undefined, text: this.deps.composer.parent(this.parentView(ticket, binding.external ? 'EXTERNAL' : 'INTERNAL')) });
    if (outcome.kind === 'POSTED') {
      await this.deps.threads.complete(ticket.id, binding.channelId, claimant, outcome.ts, this.deps.clock.now());
      return { ok: true, value: outcome.ts };
    }
    await this.deps.threads.abandon(ticket.id, binding.channelId, claimant);
    return { ok: false, outcome: this.failed(outcome, ticket.id, binding.channelId) };
  }

  private parentView(ticket: TicketDigest, audience: SlackAudience): ThreadParentView {
    const common = { ticketId: ticket.id, number: ticket.number, inTriage: ticket.productId === null, statusCategory: ticket.statusCategory };
    if (audience === 'EXTERNAL') return { audience, ...common };
    return { audience, ...common, subject: ticket.subject, contactName: ticket.contactName, companyName: ticket.companyName };
  }

  /** The reply an update makes in a channel of that audience; `undefined` when the audience must not see it at all. */
  private async replyView(update: Exclude<SlackThreadUpdate, { kind: 'OPENED' | 'TRIAGED' }>, ticket: TicketDigest, audience: SlackAudience): Promise<ThreadReplyView | undefined> {
    switch (update.kind) {
      case 'ASSIGNED':
        return audience === 'EXTERNAL' ? undefined : { kind: 'ASSIGNED', assigneeName: ticket.assigneeName };
      case 'STATUS_CHANGED':
        return { kind: 'STATUS_CHANGED', to: update.to };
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
        return { kind: update.kind, authorName: message.authorName, body: message.body, attachments: message.attachments };
      }
    }
  }

  private async post(ticketId: string, channelId: string, threadTs: string, text: string): Promise<ThreadOutcome> {
    const wait = this.deps.pace.reserve(channelId, this.deps.clock.now());
    if (wait !== undefined) return { kind: 'WAIT', until: wait };
    const outcome = await this.deps.poster.post({ channelId, threadTs, text });
    return outcome.kind === 'POSTED' ? DONE : this.failed(outcome, ticketId, channelId);
  }

  private failed(outcome: Exclude<SlackPostOutcome, { kind: 'POSTED' }>, ticketId: string, channelId: string): ThreadOutcome {
    switch (outcome.kind) {
      case 'RATE_LIMITED':
        return { kind: 'WAIT', until: new Date(this.deps.clock.now().getTime() + Math.max(1, outcome.retryAfterSeconds) * 1000) };
      case 'UNAVAILABLE':
        return { kind: 'RETRY' };
      case 'REFUSED':
        this.deps.logger.warn('slack_post_refused', { ticketId, channelId, code: outcome.code });
        return DONE;
    }
  }
}
