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
  /** Whether `subject` is that excerpt of the first message, words of the customer: a Slack direct message never carries message text (ADR-0140 §4). */
  readonly excerptAsSubject: boolean;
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

/** A note of an escalation (ADR-0056 §3): the tickets of its escalation, who wrote it and what. Internal channels only, never logged. */
export interface EscalationNoteDigest {
  readonly ticketIds: readonly string[];
  readonly authorName: string | null;
  readonly body: string;
}

/** The text of a step of an escalation (ADR-0070 §2): its opening's reason and summary, or the one text of the step. What people wrote: never logged. */
export type EscalationStepText =
  /** `redirectReason`: why it was redirected, for a redirection told as an opening in the new team's thread (ADR-0070 §2). */
  | { readonly kind: 'REASON_AND_SUMMARY'; readonly reason: string; readonly summary: string; readonly redirectReason?: string }
  | { readonly kind: 'TEXT'; readonly text: string };

/** Which request (an information step) or which leg (a redirection, by its number) a step's text is of (ADR-0070 §2). */
export interface EscalationStepRef {
  readonly requestId?: string | undefined;
  readonly leg?: number | undefined;
}

/** A step of an escalation with its text (ADR-0070 §2): the tickets of its escalation and what was written. Internal channels only, never logged. */
export interface EscalationStepDigest {
  readonly ticketIds: readonly string[];
  readonly text: EscalationStepText;
}

/**
 * Application port: the ticket and message facts a thread is written from. `undefined` for one the organization does not have. Every text a person wrote comes
 * with the exact e-mail of the ticket's contact already replaced (ADR-0070 §6).
 */
export interface TicketDigests {
  ticketOf(ticketId: string): Promise<TicketDigest | undefined>;
  /** ADR-0138: the id of the message that opened the ticket (its first public message), whose description a new thread starts with; `undefined` for none. */
  openingMessageIdOf(ticketId: string): Promise<string | undefined>;
  messageOf(messageId: string): Promise<MessageDigest | undefined>;
  escalationNoteOf(escalationId: string, noteId: string): Promise<EscalationNoteDigest | undefined>;
  /**
   * ADR-0070 §2: the text of a step of an escalation, as it is now: the reason and summary of `OPENED`, the question or the answer of the request `exact`
   * names, the reason of the redirection whose leg it names, the closing text of `RESOLVED` and of `RETURNED`. `undefined` for a step without text, one whose
   * text is gone, and one without the request or the leg it needs.
   */
  escalationStepOf(escalationId: string, step: EscalationStep, exact?: EscalationStepRef): Promise<EscalationStepDigest | undefined>;
  /** ADR-0070 §2: the names of the files of a message, in its order: names only, never a file or an address to download it. Internal channels only. */
  attachmentNamesOf(messageId: string): Promise<readonly string[]>;
}

/**
 * ADR-0118 §12: one custom field value a thread's parent may show: its field's label and its text (an option's label, the labels of a MULTI_SELECT, «Sí»/«No» in
 * the installation's language, the rest as written), with the contact's e-mail already replaced. Internal channels only, never logged.
 */
export interface SharedFieldDigest {
  readonly label: string;
  readonly text: string;
  /** A TEXT value, which a person wrote: shown only while the organization shows message content in integrations (ADR-0070). */
  readonly writtenByPerson: boolean;
  /**
   * ADR-0143 §10: a FILE value's file names, in the order of the value, with the contact's e-mail replaced (none for an expired file or one that is not in that
   * field). Names only, never an id or an address to download: shown only while the organization shows message content in integrations (ADR-0070), as the
   * names of a message's files are. Absent for any other type, and for a FILE field without a named file.
   */
  readonly fileNames?: readonly string[];
}

/**
 * Application port (ADR-0118 §12, Q11): the values of a ticket whose field is shared with integrations now, in catalog order; none for a ticket in triage, one the
 * organization does not have, or a value the page reported (trust PAGE). Read when a parent is composed; every other Slack surface goes without them.
 */
export interface TicketSharedFields {
  sharedFieldsOf(ticketId: string): Promise<readonly SharedFieldDigest[]>;
}

/**
 * Application port (ADR-0070): whether the organization shows the content of messages in integrations. Read when each post is composed (§4), never when its
 * event happened: a post waiting in the queue follows the value in force when it leaves.
 */
export interface IntegrationContent {
  isOn(): Promise<boolean>;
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

/**
 * The buttons a thread's parent carries (SP-19, ADR-0054 §6, ADR-0055 §7), in internal channels only: the ticket's own in its product channel (take, escalate,
 * change status, reply to the customer) or those of its escalation in the channel of the team the escalation reached (take, request information, return,
 * redirect). A button only names what to act on: who may do it is decided by the use case it leads to.
 */
export type ThreadActions = { readonly kind: 'TICKET' } | { readonly kind: 'ESCALATION'; readonly teamId: string };

/** One Block Kit block, as Slack's JSON (built by the composer, posted as it is). */
export type SlackBlock = Readonly<Record<string, unknown>>;

/** A custom field value as a parent lists it (ADR-0118 §12): already allowed for the channel's audience and the content setting. */
export interface ThreadParentField {
  readonly label: string;
  readonly text: string;
  /** ADR-0143 §10: the names of a FILE field's files, each linking to the ticket in the panel (never to the file); only while the organization shows message content. */
  readonly fileNames?: readonly string[];
}

/** The parent message of a ticket's thread, already cut to its audience: an external channel gets no subject, contact or company, and no buttons. */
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
      /** Absent in the triage channel: a ticket without a product takes no action from Slack. */
      readonly actions?: ThreadActions;
      /** ADR-0118 §12: the shared custom field values this channel may read, in order; absent when there is none. */
      readonly fields?: readonly ThreadParentField[];
    }
  | { readonly audience: 'EXTERNAL'; readonly ticketId: string; readonly number: string; readonly inTriage: boolean; readonly statusCategory: StatusCategory | null };

/** A reply in a thread, already cut to its audience: an external channel never gets a text, a name, a note or an assignment. */
/** The steps of an escalation a ticket's thread tells (ADR-0055): a closed set, as the escalations events said them. */
export const ESCALATION_STEPS = ['OPENED', 'TAKEN', 'ASSIGNED', 'INFORMATION_REQUESTED', 'INFORMATION_PROVIDED', 'REDIRECTED', 'RESOLVED', 'RETURNED', 'RELEASED'] as const;
export type EscalationStep = (typeof ESCALATION_STEPS)[number];

/** ADR-0056 §4: the help desk's buttons on a step of an escalation in the ticket's thread: a note, and an answer when the step asked for information. */
export interface EscalationStepActions {
  readonly ticketId: string;
  readonly escalationId: string;
  readonly answer: boolean;
}

/** ADR-0070 §2: the text of a step as a thread shows it, with the ticket whose panel page continues a text that was cut. */
export interface EscalationStepContent {
  readonly ticketId: string;
  readonly text: EscalationStepText;
}

/** The names of the files of a mirrored message (ADR-0070 §2) and the ticket whose page they link to: never a file or an address to download one. */
export interface MirroredFiles {
  readonly ticketId: string;
  readonly inTriage: boolean;
  readonly names: readonly string[];
}

export type ThreadReplyView =
  | { readonly kind: 'ASSIGNED'; readonly assigneeName: string | null }
  | { readonly kind: 'STATUS_CHANGED'; readonly to: StatusCategory }
  | { readonly kind: 'REOPENED' }
  | { readonly kind: 'DISCARDED' }
  | { readonly kind: 'TRIAGED_AWAY'; readonly productName: string | null }
  | {
      readonly kind: 'CUSTOMER_MESSAGE' | 'INTERNAL_NOTE' | 'REPLY_SENT';
      readonly authorName?: string | null;
      readonly body?: string;
      readonly attachments?: number;
      /** ADR-0070 §2: the names of its files, each linking to the ticket in the panel, only when the organization shows message content. */
      readonly files?: MirroredFiles;
    }
  /**
   * A step of an escalation of the ticket (SP-18), as a fact; with its text (`content`) only when the organization turned the message content in integrations
   * on (ADR-0070), with the ticket the text's link leads to. Internal channels only.
   */
  | {
      readonly kind: 'ESCALATION';
      readonly event: EscalationStep;
      readonly actions?: EscalationStepActions;
      readonly content?: EscalationStepContent;
      /** ADR-0070 §2: the copy in the ticket's thread of the team's channel (told to the team, never with the help desk's buttons). */
      readonly thread?: 'TEAM';
      /** ADR-0071 §9: a `RELEASED` step a person did, told as a warning that the team must take it again; absent for the system's release. */
      readonly releasedByAgent?: true;
    }
  /** A note of an escalation of the ticket (ADR-0056 §3), with its author and text. Internal channels only. */
  | { readonly kind: 'ESCALATION_NOTE'; readonly authorName: string | null; readonly body: string };

/** Application port: writes the text of a parent or a reply (Slack mrkdwn, the installation's language, the panel link). */
export interface ThreadComposer {
  parent(view: ThreadParentView): string;
  reply(view: ThreadReplyView): string;
  /** The parent as blocks, with its buttons, when the view has actions; `undefined` posts the text alone. */
  parentBlocks(view: ThreadParentView): readonly SlackBlock[] | undefined;
  /** A reply as blocks, with its buttons, when the view has actions (an escalation step, ADR-0056 §4); `undefined` posts the text alone. */
  replyBlocks(view: ThreadReplyView): readonly SlackBlock[] | undefined;
}

export interface SlackPostRequest {
  /** The ticket the thread is of: a parent is marked with it (Slack message metadata), so that one whose answer never came can be found again. */
  readonly ticketId: string;
  readonly channelId: string;
  /** The parent's ts for a reply; `undefined` for a parent. */
  readonly threadTs: string | undefined;
  readonly text: string;
  /** The parent's blocks (its buttons); the text stays as the notification's fallback. */
  readonly blocks?: readonly SlackBlock[];
  /** ADR-0191 §7: the ticket message whose text a reply carries, so that this reply alone can be deleted. */
  readonly messageId?: string | undefined;
}

/** The mark of a thread's parent and of a reply (Slack message metadata): ids only. A reply without one was posted before replies had it. */
export const PARENT_EVENT_TYPE = 'tasuke_ticket_thread';
export const REPLY_EVENT_TYPE = 'tasuke_ticket_reply';

/** ADR-0118 §12: a parent edited in place (`chat.update`), with its text and blocks composed again; it keeps its mark (the ticket id). */
export interface SlackUpdateRequest {
  readonly ticketId: string;
  readonly channelId: string;
  /** The parent's ts, as its thread was recorded. */
  readonly ts: string;
  readonly text: string;
  readonly blocks?: readonly SlackBlock[];
}

export type SlackPostOutcome =
  | { readonly kind: 'POSTED'; readonly ts: string }
  | { readonly kind: 'RATE_LIMITED'; readonly retryAfterSeconds: number }
  /** Slack refused the post for a reason a retry cannot fix (`not_in_channel`, `channel_not_found`, `is_archived`, a token it no longer takes). */
  | { readonly kind: 'REFUSED'; readonly code: string }
  /** Slack answered that it did not post (a fault of its own), or could not be reached: nothing was posted. */
  | { readonly kind: 'UNAVAILABLE' }
  /** The request may have reached Slack and been posted, but no answer said so (a timeout, a broken connection, an answer without a ts). */
  | { readonly kind: 'UNCERTAIN' };

export type ParentSearch = { readonly kind: 'FOUND'; readonly ts: string } | { readonly kind: 'ABSENT' } | { readonly kind: 'UNAVAILABLE' };

/** Application port: `chat.postMessage` with the bot token, `chat.update` of a parent, and the search of a parent whose post went unanswered. */
export interface SlackPoster {
  post(request: SlackPostRequest): Promise<SlackPostOutcome>;
  /** Edits a parent already posted; `POSTED` answers its same ts. An edit says the same thing again, so repeating one is safe. */
  update(request: SlackUpdateRequest): Promise<SlackPostOutcome>;
  /** The parent of the ticket's thread posted in the channel since `since` (by its mark), if Slack has one. */
  findParent(channelId: string, ticketId: string, since: Date): Promise<ParentSearch>;
}

/**
 * Application port: about one message per second per channel (ADR-0054 §8). `undefined`: post now (the slot is taken); a date: wait until then, the slot at
 * that date being kept for `holder` (the run of a task), which posts in it when it comes back.
 */
export interface ChannelPace {
  reserve(channelId: string, now: Date, holder: string): Date | undefined;
}

/** A ticket's thread in a channel whose parent was posted and recorded. */
export interface OpenSlackThread {
  readonly channelId: string;
  readonly ts: string;
}

/** A claim older than this belongs to a run that died: another run takes it over. Each claim by the same claimant starts it again. */
export const CLAIM_STALE_MS = 60_000;

/** `CLAIMED` with `uncertainSince`: a parent post of an earlier run may have reached Slack unanswered at about that instant; look for it before posting. */
/** `REMOVED`: the copies of the ticket are being removed or are gone (ADR-0191 §7): nothing is posted for it any more. */
export type ThreadClaim = { readonly kind: 'CLAIMED'; readonly uncertainSince?: Date } | { readonly kind: 'READY'; readonly ts: string } | { readonly kind: 'BUSY' } | { readonly kind: 'REMOVED' };

/**
 * Application port: the thread of each ticket in each channel (`slackThreadTs` of docs/03, kept by the Slack context). Opening one is claimed first, so two
 * runs never open two threads for the same ticket and channel; a claim older than `CLAIM_STALE_MS` is taken over (its run died).
 */
export interface SlackThreads {
  find(ticketId: string, channelId: string): Promise<string | undefined>;
  /** ADR-0118 §12: every open thread of the ticket (its parent posted and recorded), one per channel; none still being opened. */
  threadsOf(ticketId: string): Promise<readonly OpenSlackThread[]>;
  /** The ticket whose thread in `channelId` has the parent `ts` (what an agent writes in it, SP-19); `undefined` for any other conversation. */
  ticketAt(channelId: string, ts: string): Promise<string | undefined>;
  claim(ticketId: string, channelId: string, claimant: string, now: Date): Promise<ThreadClaim>;
  /** ADR-0191 §7: before its messages are deleted, closes every thread of the ticket: none is found, opened or posted in again. */
  close(ticketId: string, now: Date): Promise<void>;
  /** ADR-0191 §7: every message of Tasuke Desk in that thread is gone. */
  removed(ticketId: string, channelId: string, now: Date): Promise<void>;
  /**
   * Records the thread's ts; `false` when `claimant` no longer held the claim (another run took it over): nothing was recorded. `descriptionDue` (ADR-0138
   * §4) records in the same write that the thread still owes its first reply, the ticket's description.
   */
  complete(ticketId: string, channelId: string, claimant: string, ts: string, now: Date, options?: { readonly descriptionDue?: boolean }): Promise<boolean>;
  /**
   * ADR-0138 §4: takes the description the thread owes, atomically: `true` for the one run that took it (it posts it), `false` for every other run, and for a
   * thread that owes none (opened before the description existed, in an external channel, or for a team). Taken once, never posted by two runs.
   */
  takeDescription(ticketId: string, channelId: string): Promise<boolean>;
  /** ADR-0138 §4: gives back a description that was taken but not posted (the channel's pace, a 429, Slack down), so the next run posts it. Never gives back one never owed. */
  restoreDescription(ticketId: string, channelId: string): Promise<void>;
  /**
   * Keeps the claim, noting that a parent post may have reached Slack without an answer at `now`: whoever holds the claim now (it may have been taken over
   * while the post was in flight) looks for it first. An earlier mark is kept.
   */
  uncertain(ticketId: string, channelId: string, claimant: string, now: Date): Promise<void>;
  abandon(ticketId: string, channelId: string, claimant: string): Promise<void>;
}

/**
 * Application port: the internal notes an agent wrote in a Slack thread (SP-19), each with the channel it came from. The thread already shows what the agent
 * wrote, so the mirror of that note is not posted back into that channel (it still reaches the ticket's other threads). Kept a day: the mirror follows within
 * seconds.
 */
export interface SlackNoteEchoes {
  remember(messageId: string, channelId: string, now: Date): Promise<void>;
  cameFrom(messageId: string, channelId: string): Promise<boolean>;
}

/**
 * Application port (D32): how far the numbered events of each ticket's thread reached the thread consumer. Every event a thread tells carries its number in
 * the ticket (`EventEnvelope.ticketSequence`, 1, 2, 3... with no gaps, in the order the events were recorded); the consumer acknowledges each one, whether
 * it scheduled posts for it or none, and the post of number N waits until every number before it settled, so that an update scheduled later never posts
 * before an earlier one that was not scheduled yet. Waiting is bounded by the post task (`SLACK_THREAD_GAP_WAIT_MS`), which gives the missing numbers up.
 */
export interface SlackThreadOrder {
  /** Number `number` of the ticket reached the thread consumer. Joins the ambient unit of work (the consumer's inbox transaction); idempotent. */
  acknowledge(ticketId: string, number: number): Promise<void>;
  /** The highest n such that every number from 1 to n was acknowledged or given up; 0 for a ticket never heard of. Read from the primary. */
  settledThrough(ticketId: string): Promise<number>;
  /** The numbers up to `number` are no longer waited for (the bounded wait ran out); a later acknowledgement of one of them changes nothing. */
  giveUpThrough(ticketId: string, number: number): Promise<void>;
}
