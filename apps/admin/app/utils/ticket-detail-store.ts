import { reactive } from 'vue';
import type { AgentTicketView, ChangeTicketParticipantsRequest, MessageCreated, MoveTicketToProductRequest, ReplyCancelled, ReplyCopyChange, ReplyScheduled, SplitTicketRequest, TicketMovedToProduct, TicketOpened, TicketParticipants, WorkflowVersion } from '@tasuke/sdk';
import { problemCode, problemMessageKey, problemOpenDependencies, problemReason } from './problem';
import { bodyReasonKey } from './rich-text';
import type { createTicketCache } from './ticket-cache';
import type { PriorityName } from './ticket-query';
import { BLOCKING_CODES } from './transitions';
import type { MoveRefusal } from './transitions';
import { createWorkflowVersions, workflowVersionUrl } from './workflow-versions';
import type { WorkflowVersions } from './workflow-versions';

/** `reason`: the fixed code the API added to the refusal, when it gave one (why a body is outside the subset, ADR-0087 §2). */
export type Notice = { readonly kind: 'success'; readonly key: string; readonly params?: Record<string, unknown> } | { readonly kind: 'error'; readonly code: string; readonly reason?: string };

/** The words of a refused change: a body outside the subset by its reason (`tickets.editor.reasons.*`, ADR-0087 §2), anything else by its code (`errors.<code>`). */
export function changeErrorKey(notice: Extract<Notice, { kind: 'error' }>, hasMessage: (key: string) => boolean): string {
  const reasonKey = notice.code === 'INVALID_MESSAGE_MARKDOWN' ? bodyReasonKey(notice.reason, 'tickets.editor.reasons', hasMessage) : undefined;
  return reasonKey ?? problemMessageKey(notice.code, hasMessage);
}
type Api = <T>(url: string, options?: { method?: string; body?: unknown }) => Promise<T>;

export interface TicketDetailDeps {
  readonly api: Api;
  readonly cache: ReturnType<typeof createTicketCache<AgentTicketView>>;
  readonly notify: (notice: Notice) => void;
  /** The ticket changed on the server: the list should be read again. */
  readonly onChanged: () => void;
  /** The workflow versions already read, shared with other screens; by default the store reads its own through `api`. */
  readonly workflows?: WorkflowVersions;
}

export interface TicketDetailState {
  id: string | undefined;
  ticket: AgentTicketView | undefined;
  workflow: WorkflowVersion | undefined;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: unknown;
  workflowError: unknown;
  /** Moves the workflow refused, by status id, with the code and reason of the refusal. They stay blocked until the ticket changes status. */
  blocked: Record<string, MoveRefusal>;
  busy: boolean;
  /** The code of the last change the API refused and the store did not announce itself (the screen shows it where it was asked); cleared when the next change starts. */
  failure: string | undefined;
  /** The ticket on screen came from the cache and its fresh copy could not be read: it may be older than it looks. */
  stale: boolean;
  /** ADR-0110 §3: the last change of status the API refused for open dependencies, waiting for the agent to confirm it (or give up). */
  dependencyRefusal: { readonly statusId: string; readonly statusName: string; readonly openDependencies: ReadonlyArray<{ ticketId: string; number: string; productId: string }> } | undefined;
}

/**
 * The ticket that is open and everything an agent does to it. Opening shows what the cache has at once and then the fresh ticket; every change asks the API through the BFF, says what
 * happened (with the words of the API's code when it refused), reads the ticket again and tells the list. Only the priority repaints before the API answers, because it is the one
 * change that can be taken back without a trace; the others wait for the server.
 */
/** The body of a note or a reply: its text, and its files when it has some (ADR-0049). */
const withFiles = (body: string, attachmentIds: readonly string[]): { body: string; attachmentIds?: string[] } => (attachmentIds.length === 0 ? { body } : { body, attachmentIds: [...attachmentIds] });

/** What a reply carries besides its text and files: the changes of its copy, whether it includes the conversation (ADR-0141) and whether it asks for the missing fields with a link (ADR-0145 §8). */
export interface ReplyExtras {
  readonly cc?: ReplyCopyChange;
  readonly includeConversation?: boolean;
  readonly requestMissingFields?: boolean;
}

/** An undone reply, handed back to the composer to write again. */
export interface UndoneReply extends Required<Pick<ReplyCancelled, 'body' | 'bodyFormat' | 'attachments'>> {
  readonly cc?: ReplyCopyChange;
  readonly includeConversation?: true;
  readonly requestMissingFields?: true;
}

export function createTicketDetailStore({ api, cache, notify, onChanged, workflows = createWorkflowVersions((productId, number) => api<WorkflowVersion>(workflowVersionUrl(productId, number))) }: TicketDetailDeps) {
  const state = reactive<TicketDetailState>({ id: undefined, ticket: undefined, workflow: undefined, status: 'idle', error: undefined, workflowError: undefined, blocked: {}, busy: false, failure: undefined, stale: false, dependencyRefusal: undefined });
  let generation = 0;
  /** The `generation` of an open still waiting for its fresh read: a quiet refresh meanwhile would only ask for the same ticket twice. */
  let opening: number | undefined;
  /** The quiet read on its way, shared by every refresh asked before it ends: two reads of the ticket never overlap. */
  let refreshing: Promise<void> | undefined;

  async function loadWorkflow(ticket: AgentTicketView, mine: number): Promise<void> {
    try {
      const workflow = await workflows.load(ticket.productId, ticket.workflowVersion);
      if (mine !== generation) return;
      state.workflow = workflow;
      state.workflowError = undefined;
    } catch (error) {
      if (mine === generation) state.workflowError = error;
    }
  }

  async function open(id: string): Promise<void> {
    const mine = ++generation;
    try {
      opening = mine; // cleared below whatever happens, so a throw while opening never silences the quiet refreshes
      const known = cache.peek(id);
      state.id = id;
      state.blocked = {};
      state.dependencyRefusal = undefined;
      state.error = undefined;
      state.workflow = undefined;
      state.workflowError = undefined;
      state.ticket = known;
      state.stale = false;
      state.status = known === undefined ? 'loading' : 'ready';
      if (known !== undefined) {
        void loadWorkflow(known, mine);
        cache.invalidate(id); // what was shown is only as old as the cache; the real one is asked for now
      }
      try {
        const fresh = await cache.get(id);
        if (mine !== generation) return;
        state.ticket = fresh;
        state.stale = false;
        state.status = 'ready';
        await loadWorkflow(fresh, mine);
      } catch (error) {
        if (mine !== generation) return;
        if (known === undefined) {
          state.error = error;
          state.status = 'error';
        } else {
          state.stale = true; // what is on screen is the cached copy, and the agent is told it may be old
        }
      }
    } finally {
      if (opening === mine) opening = undefined;
    }
  }

  async function reload(id: string): Promise<void> {
    cache.invalidate(id);
    try {
      const fresh = await cache.get(id);
      if (state.id === id) state.ticket = fresh;
    } catch {
      // The change went through; what is on screen is a little older than it looks until the next refresh.
    }
  }

  /** Runs one change: one at a time, announced, followed by a fresh read of the ticket and of the list. */
  async function change<T>(call: (id: string) => Promise<T>, success: (result: T) => Notice, onRefused?: (code: string, error: unknown) => boolean): Promise<boolean> {
    const id = state.id;
    if (id === undefined || state.busy) return false;
    state.busy = true;
    state.failure = undefined;
    // The agent can move to another ticket while this one is on its way. What comes back belongs to the ticket it was asked for: it is announced and the list is told, but it never
    // touches the blocked moves, the failure or the ticket of the one on screen now.
    const stillOpen = (): boolean => state.id === id;
    try {
      const result = await call(id);
      if (stillOpen()) state.blocked = {}; // something changed that went through: what was refused may be allowed now
      notify(success(result));
      await reload(id);
      onChanged();
      return true;
    } catch (error) {
      const code = problemCode(error);
      const reason = problemReason(error);
      const refused: Notice = reason === undefined ? { kind: 'error', code } : { kind: 'error', code, reason };
      if (stillOpen()) {
        state.failure = code;
        if (onRefused?.(code, error) !== true) notify(refused);
      } else {
        notify(refused);
      }
      return false;
    } finally {
      state.busy = false;
    }
  }

  const send = (id: string, path: string, method: string, body?: unknown) => api(`/api/tickets/${id}/${path}`, body === undefined ? { method } : { method, body });
  const ok = (key: string, params?: Record<string, unknown>): Notice => (params === undefined ? { kind: 'success', key } : { kind: 'success', key, params });

  async function changePriority(priority: PriorityName): Promise<void> {
    const ticket = state.ticket;
    if (ticket === undefined || ticket.priority === priority || state.busy) return;
    const previous = ticket.priority;
    state.ticket = { ...ticket, priority }; // the band repaints at once; a refusal puts it back
    const done = await change((id) => send(id, 'priority', 'PUT', { priority }), () => ok('tickets.toast.priorityChanged'));
    if (!done && state.ticket !== undefined && state.ticket.id === ticket.id) state.ticket = { ...state.ticket, priority: previous };
  }

  /**
   * Links the customer of the open ticket to a company, or takes them out of theirs with `null` (ADR-0041): the request goes through the TICKET, so the API updates this ticket's company
   * and, with `includeOthers`, the other open tickets of the customer. Unlinking never touches another ticket, so the flag is not sent with `null`. The refusal stays in `state.failure`
   * for the dialog that asked.
   */
  async function linkCompany(companyId: string | null, includeOthers = false): Promise<boolean> {
    if (state.ticket === undefined) return false;
    const withOthers = includeOthers && companyId !== null;
    return change(
      (id) => send(id, 'customer-company', 'PUT', withOthers ? { companyId, includeOtherOpenTickets: true } : { companyId }),
      () => ok(companyId === null ? 'config.toast.companyUnlinked' : withOthers ? 'config.toast.companyLinkedMany' : 'config.toast.companyLinked'),
      () => true, // the dialog says why, next to the choice it keeps
    );
  }

  /**
   * How many OTHER open tickets the customer of the open ticket has in the product (what the link dialog says before it asks). `undefined` when it cannot be read or the agent moved to
   * another ticket meanwhile: the dialog then asks nothing about the others and says it could not check. A failed count announces nothing and does not block the link.
   */
  async function countOtherOpenTickets(): Promise<number | undefined> {
    const id = state.id;
    if (id === undefined) return undefined;
    try {
      const answer = await api<{ count: number }>(`/api/tickets/${id}/customer-open-tickets`);
      return state.id === id ? answer.count : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * A reply to the customer (ADR-0008): scheduled until the end of the undo window. Answers when it leaves, or `undefined` when the API refused (and said why).
   * `awaitCustomerReply` (ADR-0058 §3) is sent only when set: the API refuses it without an open escalation (`REPLY_MARK_NOT_APPLICABLE`).
   * `extras` (ADR-0141 §3, §5; ADR-0145 §8): the changes of the copy, «Incluir la conversación» and the link to complete the missing fields, sent only when the agent made them; the API refuses them
   * on a ticket that did not arrive by e-mail.
   */
  async function reply(body: string, attachmentIds: readonly string[] = [], awaitCustomerReply = false, extras: ReplyExtras = {}): Promise<ReplyScheduled | undefined> {
    let scheduled: ReplyScheduled | undefined;
    const request = {
      ...withFiles(body, attachmentIds),
      ...(awaitCustomerReply ? { awaitCustomerReply: true } : {}),
      ...(extras.cc === undefined ? {} : { cc: extras.cc }),
      ...(extras.includeConversation === true ? { includeConversation: true } : {}),
      ...(extras.requestMissingFields === true ? { requestMissingFields: true } : {}),
    };
    const done = await change(
      async (id) => (scheduled = (await send(id, 'replies', 'POST', request)) as ReplyScheduled),
      () => ok('tickets.toast.replyScheduled'),
    );
    return done ? scheduled : undefined;
  }

  /**
   * The undo by its author while the reply is scheduled: answers its text and the format it was written in (ADR-0087 §4: a MARKDOWN reply goes back to the editor
   * as content, a PLAIN one as literal text) and its files, pending again (none from an API that does not say them), to write again, or `undefined` when it had already left.
   * The changes of the copy, the conversation mark (ADR-0141 §3) and the link to complete the missing fields (ADR-0145 §8) come back too when it had them, so the composer restores them.
   */
  async function cancelReply(messageId: string): Promise<UndoneReply | undefined> {
    let text: UndoneReply | undefined;
    const done = await change(
      async (id) => {
        const cancelled = (await send(id, `replies/${messageId}/cancel`, 'POST')) as ReplyCancelled;
        text = {
          body: cancelled.body,
          bodyFormat: cancelled.bodyFormat,
          attachments: cancelled.attachments ?? [],
          ...(cancelled.cc === undefined ? {} : { cc: cancelled.cc }),
          ...(cancelled.includeConversation === true ? { includeConversation: true } : {}),
          ...(cancelled.requestMissingFields === true ? { requestMissingFields: true } : {}),
        };
      },
      () => ok('tickets.toast.replyCancelled'),
    );
    return done ? text : undefined;
  }

  /**
   * ADR-0141 §4: adds and removes people in copy at once, from the «En copia» row. Answers the view the API gives back, or `undefined` when it refused (announced by its code).
   */
  async function changeParticipants(request: ChangeTicketParticipantsRequest): Promise<TicketParticipants | undefined> {
    let view: TicketParticipants | undefined;
    const done = await change(
      async (id) => (view = (await send(id, 'participants', 'PATCH', request)) as TicketParticipants),
      () => ok('tickets.toast.copyChanged'),
    );
    return done ? view : undefined;
  }

  /**
   * ADR-0095 section 9: moves the ticket to another product. It announces the new number and reads the ticket again, now discarded as moved with the link to the new one.
   * A refusal is not a toast: it answers its code and reason for the dialog that asked, which keeps what was typed.
   */
  async function moveToProduct(request: MoveTicketToProductRequest): Promise<{ moved: boolean; refusal?: Refusal }> {
    const { done, refusal } = await refusedInDialog((onRefused) =>
      change(
        (id) => send(id, 'product-move', 'POST', request) as Promise<TicketMovedToProduct>,
        (answer) => ok('tickets.toast.movedToProduct', { number: answer.number }),
        onRefused,
      ),
    );
    return refusal === undefined ? { moved: done } : { moved: done, refusal };
  }

  /**
   * ADR-0095 section 10: splits a message into a new ticket of another product, with the reason and maybe a topic. It announces the new number; this ticket does not change
   * (only the reason note and the «Dividido a» mark are new), so the panel stays here. A refusal is not a toast: it answers its code and reason for the dialog that asked.
   */
  async function splitToProduct(messageId: string, request: SplitTicketRequest): Promise<{ split: boolean; refusal?: Refusal }> {
    const { done, refusal } = await refusedInDialog((onRefused) =>
      change(
        (id) => send(id, `messages/${messageId}/split`, 'POST', request) as Promise<TicketOpened>,
        (opened) => ok('tickets.toast.splitToProduct', { number: opened.number }),
        onRefused,
      ),
    );
    return refusal === undefined ? { split: done } : { split: done, refusal };
  }

  /** Runs a change whose refusal the dialog that asked says, by its code and reason, instead of a toast. */
  async function refusedInDialog(run: (onRefused: (code: string, error: unknown) => boolean) => Promise<boolean>): Promise<{ done: boolean; refusal?: Refusal }> {
    let refusal: Refusal | undefined;
    const done = await run((code, error) => {
      const reason = problemReason(error);
      refusal = reason === undefined ? { code } : { code, reason };
      return true;
    });
    return refusal === undefined ? { done } : { done, refusal };
  }

  return {
    state,
    open,
    reply,
    moveToProduct,
    splitToProduct,
    cancelReply,
    changeParticipants,
    /** ADR-0048 §9: a failed reply sent again, at once. */
    resendReply: (messageId: string) => change((id) => send(id, `replies/${messageId}/resend`, 'POST'), () => ok('tickets.toast.replyResent')),
    /** Reads the open ticket again without a word: the panel follows a reply on its way until it leaves, and reads a quiet ticket every few seconds. One read at a time. */
    refresh: (): Promise<void> => {
      if (refreshing !== undefined) return refreshing;
      if (state.id === undefined || state.busy || opening !== undefined) return Promise.resolve();
      refreshing = reload(state.id).finally(() => {
        refreshing = undefined;
      });
      return refreshing;
    },
    linkCompany,
    countOtherOpenTickets,
    /** An internal note, with the files the agent uploaded for it (ADR-0049). */
    addNote: (body: string, attachmentIds: readonly string[] = []) => change((id) => send(id, 'notes', 'POST', withFiles(body, attachmentIds)) as Promise<MessageCreated>, () => ok('tickets.toast.noteAdded')),
    changePriority,
    /** ADR-0042: any topic of the tree; a change never takes it out. The refusal stays in `state.failure` for the dialog that asked, next to the choice it keeps. */
    changeTopic: (topicId: string) =>
      change(
        (id) => send(id, 'topic', 'PUT', { topicId }),
        () => ok('tickets.toast.topicChanged'),
        () => true,
      ),
    /**
     * ADR-0091 §2: the tags to add and to take away, in one change (two agents tagging at once do not undo each other). It works on a closed or discarded ticket too. The refusal stays
     * in `state.failure` for the dialog that asked; a chip removed from the header says it in a toast.
     */
    changeTags: (tags: { readonly add: readonly string[]; readonly remove: readonly string[] }, quiet = false) =>
      change(
        (id) => send(id, 'tags', 'POST', { add: [...tags.add], remove: [...tags.remove] }),
        () => ok('tickets.toast.tagsChanged'),
        () => quiet,
      ),
    /** ADR-0173 §5: `null` takes the link away. With `quiet` the dialog that asked says the refusal. */
    changeBulletin: (bulletinId: string | null, quiet = false) =>
      change(
        (id) => send(id, 'bulletin', 'PUT', { bulletinId }),
        () => ok(bulletinId === null ? 'tickets.toast.bulletinUnlinked' : 'tickets.toast.bulletinLinked'),
        () => quiet,
      ),
    changeSubject: (subject: string | null) =>
      change(
        (id) => send(id, 'subject', 'PUT', { subject }),
        () => ok('tickets.toast.subjectChanged'),
        () => true, // the editor shows the reason next to the draft it keeps (`state.failure`), not a toast that would leave the draft without an explanation
      ),
    /** `null` takes the ticket away from who has it (ADR-0063 §3). */
    assign: (agentId: string | null) => change((id) => send(id, 'assignee', 'PUT', { agentId }), () => ok(agentId === null ? 'tickets.toast.unassigned' : 'tickets.toast.assigned')),
    /**
     * A change of status. `confirmOpenDependencies` repeats one the API refused for open dependencies, once the agent ticked «Resolver de todas formas» (ADR-0110 §3); that refusal is
     * kept in `dependencyRefusal` for the warning, not said as a toast.
     */
    transition: (statusId: string, statusName: string, confirmOpenDependencies = false) => {
      state.dependencyRefusal = undefined;
      return change(
        (id) => send(id, 'transitions', 'POST', confirmOpenDependencies ? { statusId, confirmOpenDependencies: true } : { statusId }),
        () => ok('tickets.toast.moved', { status: statusName }),
        (code, error) => {
          if (code === 'TICKET_HAS_OPEN_DEPENDENCIES') {
            state.dependencyRefusal = { statusId, statusName, openDependencies: problemOpenDependencies(error) };
            return true;
          }
          if (!BLOCKING_CODES.has(code)) return false;
          const reason = problemReason(error);
          state.blocked = { ...state.blocked, [statusId]: reason === undefined ? { code } : { code, reason } };
          return true; // shown on the move itself, with its reason, not as a toast
        },
      );
    },
    /** The agent gave up the change the API refused for open dependencies. */
    dismissDependencyRefusal: (): void => {
      state.dependencyRefusal = undefined;
    },
    setSatisfactionSurveySuppressed: (suppressed: boolean) =>
      change(
        (id) => send(id, 'satisfaction-survey-suppressed', 'PUT', { suppressed }),
        () => ok(suppressed ? 'tickets.toast.surveySuppressed' : 'tickets.toast.surveyUnsuppressed'),
      ),
    discard: (reason: 'SPAM' | 'AUTOMATED' | 'NOT_SUPPORT') => change((id) => send(id, 'discard', 'POST', { reason }), () => ok('tickets.toast.discarded')),
    restore: () => change((id) => send(id, 'restore', 'POST'), () => ok('tickets.toast.restored')),
    split: (messageId: string) => change((id) => send(id, `messages/${messageId}/split`, 'POST') as Promise<TicketOpened>, (opened) => ok('tickets.toast.split', { number: opened.number })),
  };
}

/** Why the API refused a change a dialog asked for: its code, and its fixed `reason` when it gave one. */
export interface Refusal {
  readonly code: string;
  readonly reason?: string;
}

export type TicketDetailStore = ReturnType<typeof createTicketDetailStore>;
