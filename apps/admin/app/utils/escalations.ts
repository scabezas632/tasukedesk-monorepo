import type { AgentMe, Escalation, EscalationInformationRequest, EscalationState, EscalationSummary, ProductAgent, Team } from '@tasuke/sdk';
import { agentsMeFirst, cellText } from './directory';
import { isFrozen } from './frozen-data';
import type { FrozenMark } from './frozen-data';
import type { Lookup } from './directory';
import { problemMessageKey } from './problem';
import { ticketPath } from './ticket-links';
import type { Priority } from './triage';

/** ADR-0055 §5: an escalation is open while it is pending, in progress or waiting for information; resolved and returned are terminal. */
const OPEN_STATES: ReadonlySet<string> = new Set<EscalationState>(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION']);
export const isOpenEscalation = (state: string): boolean => OPEN_STATES.has(state);

/** The states of the queue's filter, in the order of the work; no state is the API's default, the open ones. */
export const ESCALATION_STATES: readonly EscalationState[] = ['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED'];

/** Why the panel does not offer to escalate a ticket (ADR-0055 §8; a SOLVED one would break golden rule 6, a CLOSED one is immutable). The API refuses with `TICKET_NOT_ESCALATABLE` anyway. */
export type NotEscalatableReason = 'DISCARDED' | 'FROZEN' | 'SOLVED' | 'CLOSED';

export function notEscalatableReason(ticket: { readonly discard: unknown; readonly statusCategory: string; readonly frozenAt?: string }): NotEscalatableReason | undefined {
  if (ticket.discard !== null && ticket.discard !== undefined) return 'DISCARDED';
  if (ticket.frozenAt !== undefined) return 'FROZEN'; // ADR-0191 §5
  if (ticket.statusCategory === 'SOLVED' || ticket.statusCategory === 'CLOSED') return ticket.statusCategory;
  return undefined;
}

const byName = (teams: readonly Team[]): Team[] => [...teams].sort((a, b) => a.name.localeCompare(b.name));

/** The teams an escalation can go to (ADR-0004, ADR-0055 §3): level 2 or more, of the same product, never the one it is at. The API decides; this only fills the choice. */
export function escalationTargets(teams: readonly Team[], productId: string, exceptTeamId?: string): Team[] {
  return byName(teams.filter((team) => team.productId === productId && team.level >= 2 && team.id !== exceptTeamId));
}

const supervises = (me: AgentMe, productId: string): boolean => me.memberships.some((membership) => membership.productId === productId && (membership.role === 'SUPERVISOR' || membership.role === 'PRODUCT_ADMIN'));

/** The queues an agent can read (ADR-0055 §1, ADR-0017): the specialist teams they belong to, or every one of the product for its supervisors. */
export function queueTeams(me: AgentMe, productId: string | undefined, teams: readonly Team[]): Team[] {
  if (productId === undefined) return [];
  const all = supervises(me, productId);
  return byName(teams.filter((team) => team.productId === productId && team.level >= 2 && (all || me.teamIds.includes(team.id))));
}

/** ADR-0056 §5: the agent's help desk teams (level 1) in the product, where they hold a role: «Mis derivaciones» is theirs. The API decides what it lists. */
export function helpDeskTeams(me: AgentMe, productId: string | undefined, teams: readonly Team[]): Team[] {
  if (productId === undefined || !me.memberships.some((membership) => membership.productId === productId)) return [];
  return byName(teams.filter((team) => team.productId === productId && team.level === 1 && me.teamIds.includes(team.id)));
}

/** ADR-0134 §2: the queue filtered to the escalations the agent holds, which is «Mis derivaciones» for an agent outside the help desk. */
export const OWN_QUEUE_PATH = '/escalations?assignee=me';

export interface EscalationRailEntries {
  readonly escalations: boolean;
  readonly escalationsActive: boolean;
  readonly myEscalations: boolean;
  readonly myEscalationsTo: string;
  readonly myEscalationsActive: boolean;
}

/**
 * The escalation entries of the rail. «Derivaciones» for whoever has a queue. «Mis derivaciones» is the help desk's page (ADR-0056 §5); for an agent with a queue and no
 * help desk team it is their queue with «Asignada a: Mí» (ADR-0134 §2), and then it is the current entry there while «Derivaciones» is the current one everywhere else
 * in the queue and its escalations.
 */
export function escalationRailEntries(where: { readonly path: string; readonly query: Readonly<Record<string, unknown>>; readonly hasQueue: boolean; readonly hasHelpDesk: boolean }): EscalationRailEntries {
  const ownQueue = !where.hasHelpDesk && where.hasQueue;
  const onOwnQueue = ownQueue && where.path === '/escalations' && where.query.assignee === 'me';
  return {
    escalations: where.hasQueue,
    escalationsActive: where.path.startsWith('/escalations') && !onOwnQueue,
    myEscalations: where.hasHelpDesk || where.hasQueue,
    myEscalationsTo: ownQueue ? OWN_QUEUE_PATH : '/my-escalations',
    myEscalationsActive: where.path === '/my-escalations' || onOwnQueue,
  };
}

export interface EscalationCapabilities {
  readonly take: boolean;
  readonly requestInformation: boolean;
  readonly provideInformation: boolean;
  readonly resolve: boolean;
  readonly return: boolean;
  readonly redirect: boolean;
  /** The target team would redirect, but the escalation was already redirected as many times as allowed: shown disabled, with why. */
  readonly redirectLimitReached: boolean;
  readonly note: boolean;
  /** ADR-0066 §1: the help desk that owns the ticket links other tickets of the product to the escalation while it is open. */
  readonly link: boolean;
  /** ADR-0066 §5: the same people unlink them, never the origin ticket (`canUnlinkTicket`). */
  readonly unlink: boolean;
}

/** ADR-0055 §3: an escalation is redirected twice at most. */
export const REDIRECT_LIMIT = 2;

type Parties = Pick<Escalation, 'productId' | 'ownerTeamId' | 'teamId' | 'takerId' | 'state' | 'redirectCount'> & Partial<Pick<Escalation, 'frozenAt' | 'ticketIds' | 'tickets'>>;

/**
 * ADR-0191 §5: an escalation is of the customer of the ticket it was opened for, the first one: with the data of that ticket frozen nobody changes it. Its page says it of the
 * escalation, and a list only of its tickets.
 */
export const isFrozenEscalation = ({ frozenAt, ticketIds, tickets }: Partial<Pick<Escalation, 'frozenAt' | 'ticketIds' | 'tickets'>>): boolean => frozenAt !== undefined || tickets?.find(({ id }) => id === ticketIds?.[0])?.frozenAt !== undefined;

const NO_CAPABILITY: EscalationCapabilities = { take: false, requestInformation: false, provideInformation: false, resolve: false, return: false, redirect: false, redirectLimitReached: false, note: false, link: false, unlink: false };

/**
 * What the panel OFFERS on an escalation (ADR-0055 §1): the team it is at takes, asks, redirects and returns; only whoever took it, or a supervisor of the product in that
 * team, resolves; the help desk that owns the ticket answers the questions; both sides add notes while it is open (ADR-0056 §1). This only hides what the API would refuse; the API decides, and a refusal is shown as what it is.
 */
export function escalationCapabilities(me: AgentMe, escalation: Parties): EscalationCapabilities {
  if (isFrozenEscalation(escalation)) return NO_CAPABILITY;
  const role = me.memberships.some((membership) => membership.productId === escalation.productId);
  const target = role && me.teamIds.includes(escalation.teamId);
  const helpDesk = role && me.teamIds.includes(escalation.ownerTeamId);
  const { state } = escalation;
  const movable = target && (state === 'PENDING' || state === 'IN_PROGRESS');
  const limit = escalation.redirectCount >= REDIRECT_LIMIT;
  return {
    take: target && state === 'PENDING',
    requestInformation: target && state === 'IN_PROGRESS',
    provideInformation: helpDesk && state === 'AWAITING_INFORMATION',
    resolve: target && state === 'IN_PROGRESS' && (escalation.takerId === me.id || supervises(me, escalation.productId)),
    return: movable,
    redirect: movable && !limit,
    redirectLimitReached: movable && limit,
    note: (target || helpDesk) && isOpenEscalation(state),
    link: helpDesk && isOpenEscalation(state),
    unlink: helpDesk && isOpenEscalation(state),
  };
}

/** Whether the viewer must act on it: they can take it or resolve it, or it waits for the help desk they belong to. A row of the ticket's escalations opens by itself only then. */
export function mustActOnEscalation(capabilities: Pick<EscalationCapabilities, 'take' | 'resolve' | 'provideInformation'>): boolean {
  return capabilities.take || capabilities.resolve || capabilities.provideInformation;
}

/** The open escalations first and the closed ones last, each in the order given. */
export function openEscalationsFirst<T extends { readonly state: string }>(escalations: readonly T[]): T[] {
  return [...escalations.filter((escalation) => isOpenEscalation(escalation.state)), ...escalations.filter((escalation) => !isOpenEscalation(escalation.state))];
}

type RowStorage = Pick<Storage, 'getItem' | 'setItem'>;
const rowsKey = (agentId: string, ticketId: string): string => `tasuke.ticket.escalation-rows.${agentId}.${ticketId}`;
/** Reading the global itself throws where the browser denies the storage, so it stays inside a guard: it runs as a default parameter, outside the try of who uses it. */
const sessionRows = (): RowStorage | null => {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
};

/** The rows of a ticket this agent opened or closed by hand, by escalation, kept for the session of this tab. What cannot be read is as if nothing had been chosen. */
export function readEscalationRows(agentId: string, ticketId: string, storage: RowStorage | null = sessionRows()): Record<string, boolean> {
  try {
    const read: unknown = JSON.parse(storage?.getItem(rowsKey(agentId, ticketId)) ?? '{}');
    if (typeof read !== 'object' || read === null || Array.isArray(read) || Object.values(read).some((value) => typeof value !== 'boolean')) return {};
    return read as Record<string, boolean>;
  } catch {
    return {};
  }
}

/** A storage that refuses is not an error: the choice lasts while the page does. */
export function storeEscalationRows(agentId: string, ticketId: string, rows: Readonly<Record<string, boolean>>, storage: RowStorage | null = sessionRows()): void {
  try {
    storage?.setItem(rowsKey(agentId, ticketId), JSON.stringify(rows));
  } catch {
    // Kept in memory by the caller.
  }
}

/**
 * ADR-0130 §5, §6: a `PENDING` escalation with a holder is assigned, not taken: the panel says «Asignada a …» and keeps «Tomar» for the team. Once taken (or while it is
 * worked) the holder is who took it.
 */
export function isAssignedEscalation(escalation: Pick<Escalation, 'state' | 'takerId'>): boolean {
  return escalation.state === 'PENDING' && escalation.takerId !== null;
}

/** Where a row or a card goes: the escalation in a team's queue (ADR-0055 §1), its (first) ticket at its escalations in «Mis derivaciones» (ADR-0056 §5). */
export const escalationLink = (item: Pick<EscalationSummary, 'id' | 'ticketIds'>, variant: 'queue' | 'mine'): string => (variant === 'queue' ? `/escalations/${item.id}` : ticketPath(item.ticketIds[0] ?? '', { escalations: true }));

/** ADR-0071: whether the panel offers to choose who holds the escalation («Asignar») and to let go of who holds it («Soltar»). */
export interface EscalationStaffing {
  readonly assign: boolean;
  readonly release: boolean;
}

/**
 * ADR-0071 §2, §9, ADR-0130 §4: the team it is at and the SUPERVISORs and above of the product assign an open escalation and release one somebody holds, assigned or worked; the help desk does
 * not for being it. This only hides what the API would refuse; the API decides.
 */
export function escalationStaffing(me: AgentMe, escalation: Parties): EscalationStaffing {
  const role = me.memberships.some((membership) => membership.productId === escalation.productId);
  const allowed = (role && me.teamIds.includes(escalation.teamId)) || supervises(me, escalation.productId);
  const open = isOpenEscalation(escalation.state) && !isFrozenEscalation(escalation);
  return { assign: allowed && open, release: allowed && open && escalation.takerId !== null };
}

/** ADR-0071 §1: whom an escalation can be assigned to: the active members of the team it is at, by name (the logged-in agent first, ADR-0134 §3), but who holds it already. The API decides. */
export function escalationAssignees(lookup: Lookup, escalation: Pick<Escalation, 'teamId' | 'takerId'>, meId?: string): ProductAgent[] {
  const team = lookup.teams().find((candidate) => candidate.id === escalation.teamId);
  if (team === undefined) return [];
  return agentsMeFirst(
    team.memberIds
      .filter((id) => id !== escalation.takerId)
      .map((id) => lookup.agent(id))
      .filter((agent): agent is ProductAgent => agent !== undefined && agent.active),
    meId,
  );
}

/**
 * ADR-0076 §3, §8: «Responder a todos los tickets» is offered to the help desk that owns the tickets of the escalation, open or closed (a fix is often announced once it is
 * resolved), while one of them takes it: none does when the data of every one are frozen (ADR-0191 §5). The API decides.
 */
export function canReplyToEscalationTickets(me: AgentMe, escalation: Pick<Escalation, 'productId' | 'ownerTeamId'> & Partial<Pick<Escalation, 'tickets'>>): boolean {
  if (escalation.tickets !== undefined && escalation.tickets.length > 0 && escalation.tickets.every(isFrozen)) return false;
  return me.memberships.some((membership) => membership.productId === escalation.productId) && me.teamIds.includes(escalation.ownerTeamId);
}

/** ADR-0066 §2: an escalation keeps 50 tickets at most. */
export const MAX_LINKED_TICKETS = 50;

/** ADR-0066 §5: the ticket the escalation was created for, which the API names; an escalation read before it did is the first linked one. */
export function isOriginTicket(escalation: Pick<Escalation, 'originTicketId' | 'ticketIds'>, ticketId: string): boolean {
  return (escalation.originTicketId ?? escalation.ticketIds[0]) === ticketId;
}

/** Whether the panel offers to unlink this ticket: the help desk, while the escalation is open, any ticket but the origin one. The API refuses the origin with `TICKET_NOT_UNLINKABLE`. */
export function canUnlinkTicket(me: AgentMe, escalation: Parties & Pick<Escalation, 'originTicketId' | 'ticketIds'>, ticketId: string): boolean {
  return escalationCapabilities(me, escalation).unlink && !isOriginTicket(escalation, ticketId);
}

/**
 * The open escalations a ticket can join (ADR-0066 §2): of its product and its help desk, not holding it yet and with room for one more ticket, once each and in the order given (the
 * help desk's «Mis derivaciones», «Todas»). The API decides; this only fills the choice.
 */
export function linkCandidates(
  ticket: { readonly id: string; readonly productId: string; readonly ownerTeamId: string },
  escalations: readonly EscalationSummary[],
): EscalationSummary[] {
  const seen = new Set<string>();
  return escalations.filter((escalation) => {
    if (seen.has(escalation.id)) return false;
    seen.add(escalation.id);
    return (
      isOpenEscalation(escalation.state) &&
      escalation.productId === ticket.productId &&
      escalation.ownerTeamId === ticket.ownerTeamId &&
      !escalation.ticketIds.includes(ticket.id) &&
      escalation.ticketIds.length < MAX_LINKED_TICKETS
    );
  });
}

/** Whether the panel offers to link the ticket to an open escalation (ADR-0066 §1, §2): to its help desk, on a ticket that takes escalations. The API decides. */
export function canLinkTicket(me: AgentMe, ticket: { readonly productId: string; readonly ownerTeamId: string; readonly discard: unknown; readonly statusCategory: string; readonly erasedAt?: string; readonly frozenAt?: string }): boolean {
  if (ticket.erasedAt !== undefined) return false; // ADR-0191 §4
  return me.memberships.some((membership) => membership.productId === ticket.productId) && me.teamIds.includes(ticket.ownerTeamId) && notEscalatableReason(ticket) === undefined;
}

/** The BFF route of the tickets of an escalation: linking posts to it, unlinking deletes one ticket of it (ADR-0066 §6). */
export function escalationTicketsUrl(escalationId: string, ticketId?: string): string {
  const base = `/api/escalations/${encodeURIComponent(escalationId)}/tickets`;
  return ticketId === undefined ? base : `${base}/${encodeURIComponent(ticketId)}`;
}

/**
 * The words of a refused link or unlink: why the ticket cannot be linked by its `reason`, that the escalation is full of tickets, that the origin ticket stays; anything else by its
 * code (`errors.<code>`). A reason the catalog has no words for says the generic error, never the code.
 */
export function ticketLinkErrorKey(code: string, reason: string | undefined, hasMessage: (key: string) => boolean): string {
  const specific =
    code === 'TICKET_NOT_LINKABLE' && reason !== undefined ? `escalations.link.notLinkable.${reason}`
    : code === 'ESCALATION_LIMIT_REACHED' ? 'escalations.link.limitReached'
    : code === 'TICKET_NOT_UNLINKABLE' ? 'escalations.unlink.origin'
    : undefined;
  if (specific !== undefined) return hasMessage(specific) ? specific : 'errors.UNKNOWN';
  return problemMessageKey(code, hasMessage);
}

/** The question the help desk has to answer: the last one asked that has no answer yet. */
export function pendingQuestion(escalation: Pick<Escalation, 'informationRequests'>): EscalationInformationRequest | undefined {
  return [...escalation.informationRequests].reverse().find((request) => request.answer === null);
}

type EscalationLeg = Escalation['legs'][number];
type EscalationNote = Escalation['notes'][number];
type EscalationClosure = NonNullable<Escalation['closure']>;

/**
 * One entry of the activity of an escalation, read as a conversation: a question of the team it is at, the help desk's answer to it, a note of either side, a redirect (with the team
 * it left) and how it closed. `at` is when it happened.
 */
/** ADR-0191 §5: an escalation whose texts are withheld, with `words` in the place of each one: who wrote it and when stay. */
export function withWordsInPlace(escalation: Escalation, words: string): Escalation {
  if (escalation.contentWithheld !== true) return escalation;
  const { informationRequests, notes, closure } = escalation;
  return {
    ...escalation,
    informationRequests: informationRequests.map((request) => ({ ...request, question: words, answer: request.answer === null ? null : words })),
    notes: notes.map((note) => ({ ...note, body: words })),
    closure: closure === null ? null : { ...closure, text: words },
  };
}

export type EscalationTimelineItem =
  /** `teamId`: the team the escalation was at when it asked, by its route; `undefined` when the escalation carries no route. */
  /** `pending`: the question the help desk has to answer now, while the escalation waits for it (`pendingQuestion`). */
  | { readonly kind: 'question'; readonly at: string; readonly request: EscalationInformationRequest; readonly teamId: string | undefined; readonly pending: boolean }
  | { readonly kind: 'answer'; readonly at: string; readonly request: EscalationInformationRequest }
  | { readonly kind: 'note'; readonly at: string; readonly note: EscalationNote }
  | { readonly kind: 'redirect'; readonly at: string; readonly leg: EscalationLeg; readonly fromTeamId: string }
  | { readonly kind: 'closure'; readonly at: string; readonly closure: EscalationClosure };

const momentOf = (iso: string): number => {
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
};

/** When an entry happened, or `undefined` when its moment cannot be read. */
const timeOf = (iso: string): number | undefined => {
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? undefined : parsed;
};

/**
 * The activity of an escalation as one chronological thread, oldest first. The first leg is the escalation being opened, said apart, so only the redirects after it are entries; an
 * answer without its moment stays right under its question. Entries of the same moment keep the order route, questions with their answers, notes, closure. An entry whose moment
 * cannot be read has no place in time: it goes after every dated one, in that same order, so the thread never depends on how the engine sorts what it cannot compare.
 */
export function escalationTimeline(escalation: Pick<Escalation, 'state' | 'legs' | 'informationRequests' | 'notes' | 'closure'>): EscalationTimelineItem[] {
  const waitingFor = escalation.state === 'AWAITING_INFORMATION' ? pendingQuestion(escalation) : undefined;
  const items: EscalationTimelineItem[] = [];
  escalation.legs.forEach((leg, index) => {
    const from = escalation.legs[index - 1];
    if (from !== undefined) items.push({ kind: 'redirect', at: leg.startedAt, leg, fromTeamId: from.teamId });
  });
  for (const request of escalation.informationRequests) {
    const asking = [...escalation.legs].reverse().find((leg) => momentOf(leg.startedAt) <= momentOf(request.askedAt)) ?? escalation.legs[0];
    items.push({ kind: 'question', at: request.askedAt, request, teamId: asking?.teamId, pending: request === waitingFor });
    if (request.answer !== null) items.push({ kind: 'answer', at: request.answeredAt ?? request.askedAt, request });
  }
  for (const note of escalation.notes) items.push({ kind: 'note', at: note.createdAt, note });
  if (escalation.closure !== null) items.push({ kind: 'closure', at: escalation.closure.at, closure: escalation.closure });
  const placed = items.map((item, order) => ({ item, order, moment: timeOf(item.at) }));
  const dated = placed.filter((entry): entry is (typeof entry & { moment: number }) => entry.moment !== undefined).sort((a, b) => a.moment - b.moment || a.order - b.order);
  const undated = placed.filter((entry) => entry.moment === undefined);
  return [...dated, ...undated].map(({ item }) => item);
}

/** What the composer at the foot of an escalation's activity writes: a note, the team's question for the help desk, or the help desk's answer to the waiting question. */
export type ComposerKind = Extract<TextActionKind, 'note' | 'request-information' | 'provide-information'>;

/**
 * The modes of the composer an agent may use (ADR-0055 §4, ADR-0056 §1), from what the panel offers: a note to both sides while it is open, a question to the team it is at while it
 * works it, the answer to the help desk while a question waits for it. The answer comes first and is the default while it is offered; otherwise a note is. The API decides.
 */
export function composerModes(capabilities: Pick<EscalationCapabilities, 'note' | 'requestInformation' | 'provideInformation'>): readonly ComposerKind[] {
  const modes: ComposerKind[] = [];
  if (capabilities.provideInformation) modes.push('provide-information');
  if (capabilities.note) modes.push('note');
  if (capabilities.requestInformation) modes.push('request-information');
  return modes;
}

/** Everything an agent does to an escalation. The text is the question, the answer, the resolution note, the reason or the note, as the action needs. */
export type EscalationAction =
  | { readonly kind: 'take' }
  /** ADR-0071: who holds it from now on, and letting go of who holds it. */
  | { readonly kind: 'assign'; readonly agentId: string }
  | { readonly kind: 'release' }
  | { readonly kind: 'request-information' | 'provide-information' | 'resolve' | 'return' | 'note'; readonly text: string }
  | { readonly kind: 'redirect'; readonly text: string; readonly teamId: string };

export type EscalationActionKind = EscalationAction['kind'];
/** The actions that carry words. */
export type TextActionKind = Exclude<EscalationActionKind, 'take' | 'assign' | 'release'>;
/** The actions with words asked for in a dialog; the others with words (a note, a question, an answer) are written in the composer of the activity. */
export type DialogActionKind = Exclude<TextActionKind, ComposerKind>;
/** The kinds `EscalationActionDialog` asks the words of: the ones of the detail's dialogs, and the question and the answer when a card of the board is moved (ADR-0129 §5; the detail writes those in its composer). */
export type AskedActionKind = DialogActionKind | Extract<ComposerKind, 'request-information' | 'provide-information'>;
export const isDialogActionKind = (kind: EscalationActionKind): kind is DialogActionKind => kind === 'resolve' || kind === 'return' || kind === 'redirect';

/**
 * What the queue shows of the ticket of an escalation (the BFF names it): its number, its subject and the start of its first customer message (ADR-0039; the team reads the whole conversation anyway,
 * ADR-0055 §6) and its priority, never the customer. `null` when it cannot be read.
 */
export interface QueueTicket extends FrozenMark {
  readonly number: string;
  readonly subject: string | null;
  readonly excerpt: string;
  readonly priority: Priority;
  /** ADR-0155: its topic (`null` or absent: none) and its tags, by id, named from the product's directory. */
  readonly topicId?: string | null;
  readonly tagIds?: readonly string[];
}

/** ADR-0155: the topic of the ticket as its whole path («Facturación › Cobros»): nothing without a topic, a dash for one the directory cannot name. */
export function topicPathText(ticket: QueueTicket | null, lookup: Lookup, separator: string): string | undefined {
  const topicId = ticket?.topicId ?? null;
  return topicId === null ? undefined : cellText(topicId, lookup.topicPath(topicId)?.join(separator));
}

export interface EscalationRequest {
  readonly url: string;
  /** Every action is a POST but the assignment (ADR-0071 §8). */
  readonly method?: 'PUT';
  readonly body?: Record<string, string>;
  readonly successKey: string;
}

/** The BFF request of an action and the sentence that says it worked. */
export function escalationRequestOf(escalationId: string, action: EscalationAction): EscalationRequest {
  const base = `/api/escalations/${encodeURIComponent(escalationId)}`;
  switch (action.kind) {
    case 'take':
      return { url: `${base}/take`, successKey: 'escalations.toast.taken' };
    case 'assign':
      return { url: `${base}/assignee`, method: 'PUT', body: { agentId: action.agentId }, successKey: 'escalations.toast.assigned' };
    case 'release':
      return { url: `${base}/release`, successKey: 'escalations.toast.released' };
    case 'request-information':
      return { url: `${base}/request-information`, body: { question: action.text }, successKey: 'escalations.toast.informationRequested' };
    case 'provide-information':
      return { url: `${base}/provide-information`, body: { answer: action.text }, successKey: 'escalations.toast.informationProvided' };
    case 'resolve':
      return { url: `${base}/resolve`, body: { resolution: action.text }, successKey: 'escalations.toast.resolved' };
    case 'return':
      return { url: `${base}/return`, body: { reason: action.text }, successKey: 'escalations.toast.returned' };
    case 'redirect':
      return { url: `${base}/redirect`, body: { teamId: action.teamId, reason: action.text }, successKey: 'escalations.toast.redirected' };
    case 'note':
      return { url: `${base}/notes`, body: { body: action.text }, successKey: 'escalations.toast.noteAdded' };
  }
}
