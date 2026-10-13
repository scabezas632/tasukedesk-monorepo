import type { StatusCategory } from '../../../shared/kernel/status-category.js';

/**
 * What a Slack thread may say of a ticket, read through the ticketing, contacts, products and identity contexts. Minimal personal data (golden rule 7): the
 * contact's name and company, never their e-mail or phone. The subject is the help desk's working subject (ADR-0039), for internal channels only.
 */
export interface TicketDigest {
  readonly id: string;
  readonly number: string;
  /** `null` while the ticket is in triage (ADR-0018). */
  readonly productId: string | null;
  readonly productName: string | null;
  /** The working subject, else the excerpt of the first message (what the panel shows); `null` when there is neither. */
  readonly subject: string | null;
  readonly contactName: string;
  readonly companyName: string | null;
  readonly assigneeName: string | null;
  /** `null` in triage or once discarded. */
  readonly statusCategory: StatusCategory | null;
}

export interface MessageDigest {
  readonly ticketId: string;
  readonly visibility: 'PUBLIC' | 'INTERNAL';
  readonly author: 'CUSTOMER' | 'AGENT';
  readonly authorName: string | null;
  /** What a person wrote: personal data, posted in internal channels only and never logged. */
  readonly body: string;
  readonly attachments: number;
}

/** Application port: the ticket and message facts a thread is written from. `undefined` for one the organization does not have. */
export interface TicketDigests {
  ticketOf(ticketId: string): Promise<TicketDigest | undefined>;
  messageOf(messageId: string): Promise<MessageDigest | undefined>;
}

/** Who reads a channel: the organization (`INTERNAL`) or also another organization (`EXTERNAL`, Slack Connect), which never sees internal content. */
export type SlackAudience = 'INTERNAL' | 'EXTERNAL';

/**
 * Application port: who reads a channel now. A channel can be shared through Slack Connect after it was chosen, so the `external` flag kept with its binding
 * is not trusted alone: every post asks this first (golden rule 2). `undefined`: Slack could not tell, and nothing is posted.
 */
export interface ChannelAudiences {
  audienceOf(channelId: string): Promise<SlackAudience | undefined>;
}

/** The parent message of a ticket's thread, already cut to its audience: an external channel gets no subject, contact or company. */
export type ThreadParentView =
  | {
      readonly audience: 'INTERNAL';
      readonly ticketId: string;
      readonly number: string;
      readonly inTriage: boolean;
      readonly statusCategory: StatusCategory | null;
      readonly subject: string | null;
      readonly contactName: string;
      readonly companyName: string | null;
    }
  | { readonly audience: 'EXTERNAL'; readonly ticketId: string; readonly number: string; readonly inTriage: boolean; readonly statusCategory: StatusCategory | null };

/** A reply in a thread, already cut to its audience: an external channel never gets a text, a name, a note or an assignment. */
export type ThreadReplyView =
  | { readonly kind: 'ASSIGNED'; readonly assigneeName: string | null }
  | { readonly kind: 'STATUS_CHANGED'; readonly to: StatusCategory }
  | { readonly kind: 'REOPENED' }
  | { readonly kind: 'DISCARDED' }
  | { readonly kind: 'TRIAGED_AWAY'; readonly productName: string | null }
  | { readonly kind: 'CUSTOMER_MESSAGE' | 'INTERNAL_NOTE' | 'REPLY_SENT'; readonly authorName?: string | null; readonly body?: string; readonly attachments?: number };

/** Application port: writes the text of a parent or a reply (Slack mrkdwn, the installation's language, the panel link). */
export interface ThreadComposer {
  parent(view: ThreadParentView): string;
  reply(view: ThreadReplyView): string;
}

export interface SlackPostRequest {
  readonly channelId: string;
  /** The parent's ts for a reply; `undefined` for a parent. */
  readonly threadTs: string | undefined;
  readonly text: string;
}

export type SlackPostOutcome =
  | { readonly kind: 'POSTED'; readonly ts: string }
  | { readonly kind: 'RATE_LIMITED'; readonly retryAfterSeconds: number }
  /** Slack refused the post for a reason a retry cannot fix (`not_in_channel`, `channel_not_found`, `is_archived`, a token it no longer takes). */
  | { readonly kind: 'REFUSED'; readonly code: string }
  | { readonly kind: 'UNAVAILABLE' };

/** Application port: `chat.postMessage` with the bot token. */
export interface SlackPoster {
  post(request: SlackPostRequest): Promise<SlackPostOutcome>;
}

/** Application port: about one message per second per channel (ADR-0054 §8). `undefined`: post now (the slot is taken); a date: wait until then. */
export interface ChannelPace {
  reserve(channelId: string, now: Date): Date | undefined;
}

export type ThreadClaim = { readonly kind: 'CLAIMED' } | { readonly kind: 'READY'; readonly ts: string } | { readonly kind: 'BUSY' };

/**
 * Application port: the thread of each ticket in each channel (`slackThreadTs` of docs/03, kept by the Slack context). Opening one is claimed first, so two
 * runs never open two threads for the same ticket and channel; a claim older than a minute is taken over (its run died).
 */
export interface SlackThreads {
  find(ticketId: string, channelId: string): Promise<string | undefined>;
  claim(ticketId: string, channelId: string, claimant: string, now: Date): Promise<ThreadClaim>;
  complete(ticketId: string, channelId: string, claimant: string, ts: string, now: Date): Promise<void>;
  abandon(ticketId: string, channelId: string, claimant: string): Promise<void>;
}
