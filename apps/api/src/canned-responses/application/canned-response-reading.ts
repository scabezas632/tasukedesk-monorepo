import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { renderCannedResponse } from '../../shared/kernel/canned-response-template.js';
import type { CannedResponseFileCopy } from '../../shared/kernel/canned-response-template.js';
import { plainTextOf } from '../../shared/kernel/message-body.js';
import type { MessageBodyFormat } from '../../shared/kernel/message-body.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import {
  CannedResponseArchivedError,
  CannedResponseInternalOnlyError,
  CannedResponseNotAllowedError,
  CannedResponseNotFoundError,
  CannedResponseTargetNotFoundError,
  InvalidCannedResponseQueryError,
} from '../domain/canned-response.errors.js';
import { CannedResponseComposer, CannedResponseScope, CannedResponseUsage, cannedResponseTitleKey, isOfferedIn } from '../domain/canned-response.js';
import type { CannedResponse, CannedResponseOwner, CannedResponseSnapshot, CannedResponseStatus } from '../domain/canned-response.js';
import type { CannedResponseRepository } from '../domain/canned-response.repository.js';
import type { CannedResponseAttachmentRepository } from '../domain/canned-response-attachment.repository.js';
import type { ScanStatus } from '../../shared/kernel/attachment-file.js';
import type { CannedResponsePolicy } from './canned-response.policy.js';
import type { CannedResponseAgentDirectory } from './ports/canned-response-agent.directory.js';
import type { CannedResponseAttachmentCopier, CannedResponseCopyRefusal } from './ports/canned-response-attachment.copier.js';
import type { CannedResponseProductDirectory } from './ports/canned-response-product.directory.js';
import type { CannedResponseTarget, CannedResponseTargetDirectory, CannedResponseTargetTicket } from './ports/canned-response-target.directory.js';
import type { CannedResponseTeam, CannedResponseTeamDirectory } from './ports/canned-response-team.directory.js';
import type { CannedResponseTopicDirectory } from './ports/canned-response-topic.directory.js';
import type { CannedResponseHistory, CannedResponseHistoryEntry } from './ports/canned-response.history.js';

export interface CannedResponseReadingDeps {
  readonly replies: CannedResponseRepository;
  readonly teams: CannedResponseTeamDirectory;
  readonly topics: CannedResponseTopicDirectory;
  readonly products: CannedResponseProductDirectory;
  readonly agents: CannedResponseAgentDirectory;
  readonly targets: CannedResponseTargetDirectory;
  readonly history: CannedResponseHistory;
  readonly policy: CannedResponsePolicy;
  /** The rows of the replies' own files (ADR-0080 §7). */
  readonly files: CannedResponseAttachmentRepository;
  /** Ticketing's copy of those files into pending uploads of a ticket (ADR-0080 §7). */
  readonly copier: CannedResponseAttachmentCopier;
}

/** One of a reply's own files as its configuration page shows it (ADR-0080 §7): never its bytes, which the store keeps. */
export interface ListedCannedResponseAttachment {
  readonly id: string;
  readonly fileName: string;
  readonly size: number;
  readonly scanStatus: ScanStatus;
}

/** ADR-0080 §6: how many replies the picker answers by default, and at most. */
export const DEFAULT_OFFERED_CANNED_RESPONSES = 50;
export const MAX_OFFERED_CANNED_RESPONSES = 100;

/** ADR-0080 §6: personal first, then team, then product. */
const SCOPE_ORDER: Readonly<Record<CannedResponseScope, number>> = { PERSONAL: 0, TEAM: 1, PRODUCT: 2 };

/** ADR-0080 §3, §9: the reply to the customer and the internal notes write on a ticket; the escalation's notes on an escalation. */
const fitsTarget = (composer: CannedResponseComposer, target: CannedResponseTarget): boolean =>
  (composer === CannedResponseComposer.ESCALATION_NOTE) === 'escalationId' in target && Object.values(CannedResponseComposer).includes(composer);

/** The ticket a composer writes on, or why not: a composer that does not fit its target, or a target the caller does not read. */
async function targetTicket(deps: CannedResponseReadingDeps, actor: ActorRef, target: CannedResponseTarget, composer: CannedResponseComposer): Promise<Result<CannedResponseTargetTicket, InvalidCannedResponseQueryError | CannedResponseTargetNotFoundError>> {
  if (!fitsTarget(composer, target)) return Err(new InvalidCannedResponseQueryError('composer', 'INVALID'));
  const ticket = await deps.targets.ticketOf(actor, target);
  return ticket.isSome() ? Ok(ticket.unwrap()) : Err(new CannedResponseTargetNotFoundError());
}

/**
 * ADR-0080 §3 as amended: the usage a reply has NOW. A team reply of a team that is not the help desk (level 1) is INTERNAL_ONLY whatever was stored, since a
 * team's level can change (ADR-0019); a team that cannot be found is treated the same way (it fails closed).
 */
function effectiveUsageOf(reply: Pick<CannedResponseSnapshot, 'owner' | 'usage'>, teams: ReadonlyMap<string, CannedResponseTeam>): CannedResponseUsage {
  if (reply.owner.scope !== 'TEAM') return reply.usage;
  return teams.get(reply.owner.teamId)?.level === 1 ? reply.usage : CannedResponseUsage.INTERNAL_ONLY;
}

async function teamsById(deps: CannedResponseReadingDeps, teamIds: readonly string[]): Promise<Map<string, CannedResponseTeam>> {
  const found = await Promise.all([...new Set(teamIds)].map((teamId) => deps.teams.find(teamId)));
  return new Map(found.filter((team) => team.isSome()).map((team) => [team.unwrap().id, team.unwrap()]));
}

const teamIdOf = (owner: CannedResponseOwner): string | null => (owner.scope === 'TEAM' ? owner.teamId : null);

/** What the picker compares a search with: letter case, accents and the Unicode form do not count. */
const searchable = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export interface ListOfferedCannedResponsesCommand {
  readonly actor: ActorRef;
  readonly target: CannedResponseTarget;
  readonly composer: CannedResponseComposer;
  /** Looked for in the title, the shortcut and the text. */
  readonly search?: string | undefined;
  readonly scope?: CannedResponseScope | undefined;
  /** One of the agent's teams; any other team offers nothing. */
  readonly teamId?: string | undefined;
  readonly topicId?: string | undefined;
  readonly limit?: number | undefined;
}

/** One reply the picker offers (ADR-0080 §6): where it comes from (its scope and its team's name), its usage NOW and whether it has the ticket's topic. */
export interface OfferedCannedResponse {
  readonly id: string;
  readonly scope: CannedResponseScope;
  readonly teamId: string | null;
  readonly teamName: string | null;
  readonly usage: CannedResponseUsage;
  readonly title: string;
  readonly shortcut: string | null;
  readonly topicIds: readonly string[];
  /** The template, not the resolved text: the agent inserts it through `RenderCannedResponse`. */
  readonly text: string;
  readonly attachmentCount: number;
  readonly matchesTicketTopic: boolean;
}

export type ListOfferedCannedResponsesError = InvalidCannedResponseQueryError | CannedResponseTargetNotFoundError;

/**
 * ADR-0080 §2, §3, §6: the picker of a composer. Only the replies of the target's product the agent USES: the product's, those of the teams of the product the agent
 * belongs to, and their own; ACTIVE only; never an INTERNAL_ONLY one (stored, or derived from a team that is not the help desk) for the reply to the customer. The
 * replies with the ticket's topic or one of its ancestors come first, then by scope (personal, team, product) and title. Each owner keeps at most 500 replies, so
 * the replies are read whole and filtered here; the picker gets the first `limit`.
 */
export class ListOfferedCannedResponses {
  constructor(private readonly deps: CannedResponseReadingDeps) {}

  async execute(command: ListOfferedCannedResponsesCommand): Promise<Result<OfferedCannedResponse[], ListOfferedCannedResponsesError>> {
    const { actor, composer } = command;
    const found = await targetTicket(this.deps, actor, command.target, composer);
    if (found.isErr()) return found;
    const ticket = found.unwrap();
    const { productId } = ticket;
    if (actor.type !== 'AGENT') return Ok([]);
    const teams = new Map([...(await teamsById(this.deps, actor.teamIds))].filter(([, team]) => team.productId === productId));
    const wantedTeam = command.teamId === undefined ? undefined : (canonicalUuid(command.teamId) ?? '');
    const candidates: CannedResponseOwner[] = [{ scope: 'PRODUCT' }, ...[...teams.keys()].map((teamId): CannedResponseOwner => ({ scope: 'TEAM', teamId })), { scope: 'PERSONAL', agentId: actor.agentId }];
    const owners = candidates.filter((owner) => (command.scope === undefined || owner.scope === command.scope) && (wantedTeam === undefined || teamIdOf(owner) === wantedTeam));
    const usable = owners.filter((owner) => this.deps.policy.canUse(actor, productId, owner));
    const replies = (await this.deps.replies.listByOwners(productId, usable, { includeArchived: false })).map((reply) => reply.toSnapshot());
    const lineage = new Set(ticket.topicId === null ? [] : await this.deps.topics.lineageOf(productId, ticket.topicId));
    const topicId = command.topicId === undefined ? undefined : (canonicalUuid(command.topicId) ?? '');
    const search = command.search === undefined ? '' : searchable(command.search.trim());
    const offered = replies
      .map((reply): OfferedCannedResponse => {
        const teamId = teamIdOf(reply.owner);
        return {
          id: reply.id,
          scope: reply.owner.scope,
          teamId,
          teamName: teamId === null ? null : (teams.get(teamId)?.name ?? null),
          usage: effectiveUsageOf(reply, teams),
          title: reply.title,
          shortcut: reply.shortcut,
          topicIds: reply.topicIds,
          text: reply.text,
          attachmentCount: reply.attachments.length,
          matchesTicketTopic: reply.topicIds.some((id) => lineage.has(id)),
        };
      })
      .filter((reply) => isOfferedIn(reply.usage, composer))
      .filter((reply) => topicId === undefined || reply.topicIds.includes(topicId))
      .filter((reply) => search === '' || [reply.title, reply.shortcut ?? '', reply.text].some((text) => searchable(text).includes(search)))
      .sort(
        (a, b) =>
          Number(b.matchesTicketTopic) - Number(a.matchesTicketTopic) ||
          SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope] ||
          cannedResponseTitleKey(a.title).localeCompare(cannedResponseTitleKey(b.title)) ||
          a.id.localeCompare(b.id),
      );
    return Ok(offered.slice(0, command.limit ?? DEFAULT_OFFERED_CANNED_RESPONSES));
  }
}

export interface RenderCannedResponseCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly cannedResponseId: string;
  readonly target: CannedResponseTarget;
  readonly composer: CannedResponseComposer;
}

/** A copy of one of the reply's files, now a pending upload of the ticket for the caller: its id is what the note or the reply links. */
export interface RenderedCannedResponseAttachment {
  readonly id: string;
  readonly fileName: string;
  readonly size: number;
  readonly scanStatus: ScanStatus;
}

/**
 * Why a file of the reply was not inserted (ADR-0080 §7): the scanner is still at it or found something; the composer takes no files (the escalation's notes);
 * the caller may not upload on the ticket; or it could not be copied now.
 */
export type CannedResponseSkipReason = 'SCAN_PENDING' | 'INFECTED' | 'COMPOSER_WITHOUT_FILES' | CannedResponseCopyRefusal;

export interface SkippedCannedResponseAttachment {
  readonly fileName: string;
  readonly reason: CannedResponseSkipReason;
}

export interface RenderedCannedResponse {
  readonly cannedResponseId: string;
  /** Markdown of the subset (ADR-0087 §6) for the ticket's composers; the plain text of it for an escalation's notes, which are plain text. */
  readonly text: string;
  readonly textFormat: MessageBodyFormat;
  readonly attachments: readonly RenderedCannedResponseAttachment[];
  readonly skipped: readonly SkippedCannedResponseAttachment[];
}

export type RenderCannedResponseError =
  | InvalidCannedResponseQueryError
  | CannedResponseTargetNotFoundError
  | CannedResponseNotFoundError
  | CannedResponseNotAllowedError
  | CannedResponseArchivedError
  | CannedResponseInternalOnlyError;

/**
 * ADR-0080 §5: the text of a reply with its fields resolved at insert time, for the ticket (or the escalation's origin ticket) and the agent who inserts it. It
 * sends nothing and records nothing: the text goes only to the caller's composer. Who may not see the reply, or the reply of another product, is 404; who sees it
 * and does not use it (a PRODUCT_ADMIN outside its team) is 403; an archived reply is 409; an INTERNAL_ONLY reply (stored, or of a team that is not the help desk
 * NOW) is refused for the reply to the customer at the API (golden rule 2).
 */
export class RenderCannedResponse {
  constructor(private readonly deps: CannedResponseReadingDeps) {}

  async execute(command: RenderCannedResponseCommand): Promise<Result<RenderedCannedResponse, RenderCannedResponseError>> {
    const { actor, composer } = command;
    const found = await targetTicket(this.deps, actor, command.target, composer);
    if (found.isErr()) return found;
    const ticket = found.unwrap();
    const loaded = await this.deps.replies.findById(command.cannedResponseId);
    if (loaded.isNone()) return Err(new CannedResponseNotFoundError());
    const reply = loaded.unwrap().toSnapshot();
    if (reply.productId !== ticket.productId || !this.deps.policy.canSee(actor, reply.productId, reply.owner)) return Err(new CannedResponseNotFoundError());
    if (!this.deps.policy.canUse(actor, reply.productId, reply.owner)) return Err(new CannedResponseNotAllowedError());
    if (reply.status === 'ARCHIVED') return Err(new CannedResponseArchivedError());
    const teams = await teamsById(this.deps, reply.owner.scope === 'TEAM' ? [reply.owner.teamId] : []);
    if (!isOfferedIn(effectiveUsageOf(reply, teams), composer)) return Err(new CannedResponseInternalOnlyError());
    const [productName, agentDisplayName] = await Promise.all([
      this.deps.products.nameOf(ticket.productId),
      actor.type === 'AGENT' ? this.deps.agents.displayNameOf(actor.agentId) : Promise.resolve(undefined),
    ]);
    const { copies, ...files } = await this.insertFiles(actor, reply, ticket, composer);
    // ADR-0087 §6: the references of the text point at the copies; one to a file that was not copied becomes its text (see renderCannedResponse).
    const text = renderCannedResponse(
      reply.text,
      {
        contactFirstName: ticket.contactFirstName,
        ticketNumber: ticket.ticketNumber,
        productName: productName.unwrapOr(''),
        agentDisplayName: agentDisplayName?.unwrapOr('') ?? '',
        // ADR-0118 §13, golden rule 1: the reply to the customer shows only the fields the customer sees; any other one is filled with nothing.
        customFields: composer === CannedResponseComposer.CUSTOMER_REPLY ? ticket.customFields.customer : ticket.customFields.internal,
      },
      copies,
    );
    // The notes of an escalation are plain text (ADR-0056), not of the subset: they take the plain text of the reply, never its marks.
    if (composer === CannedResponseComposer.ESCALATION_NOTE) return Ok({ cannedResponseId: reply.id, text: plainTextOf(text, 'MARKDOWN'), textFormat: 'PLAIN', ...files });
    return Ok({ cannedResponseId: reply.id, text, textFormat: 'MARKDOWN', ...files });
  }

  /**
   * ADR-0080 §7: each `CLEAN` or `NOT_SCANNED` file of the reply becomes a pending upload of the ticket for the caller (ticketing copies it); a `PENDING` or
   * `INFECTED` one is held back with its reason. The escalation's notes take no files: only the text goes in, and every file is reported left out. The limits of
   * a message hold when the note or the reply links them, together with what the draft already carries (ADR-0049 §2). `copies`: each copy and its file's name, by
   * the id of the file it copies, what the references of the text are rewritten to.
   */
  private async insertFiles(
    actor: ActorRef,
    reply: CannedResponseSnapshot,
    ticket: CannedResponseTargetTicket,
    composer: CannedResponseComposer,
  ): Promise<Pick<RenderedCannedResponse, 'attachments' | 'skipped'> & { readonly copies: ReadonlyMap<string, CannedResponseFileCopy> }> {
    const copies = new Map<string, CannedResponseFileCopy>();
    if (reply.attachments.length === 0) return { attachments: [], skipped: [], copies };
    const rows = new Map((await this.deps.files.listOf([reply.id])).map((file) => [file.id, file]));
    const files = reply.attachments.flatMap(({ id }) => {
      const row = rows.get(id);
      return row === undefined ? [] : [row];
    });
    if (composer === CannedResponseComposer.ESCALATION_NOTE) return { attachments: [], skipped: files.map((file) => ({ fileName: file.toSnapshot().filename, reason: 'COMPOSER_WITHOUT_FILES' })), copies };
    const copyable = files.filter((file) => file.isCopyable).map((file) => file.toSnapshot());
    const made = copyable.length === 0 ? [] : await this.deps.copier.copyIntoTicket(actor, ticket.ticketId, copyable.map(({ id, filename, type, size, sha256, scanStatus }) => ({ id, filename, type, size, sha256, scanStatus })));
    const outcomes = new Map(made.map((copy) => [copy.fileId, copy]));
    const attachments: RenderedCannedResponseAttachment[] = [];
    const skipped: SkippedCannedResponseAttachment[] = [];
    for (const file of files) { // in the order the reply keeps its files
      const { id, filename, size, scanStatus } = file.toSnapshot();
      if (!file.isCopyable) {
        skipped.push({ fileName: filename, reason: scanStatus === 'PENDING' ? 'SCAN_PENDING' : 'INFECTED' });
        continue;
      }
      const copy = outcomes.get(id);
      if (copy === undefined) throw new Error('Ticketing did not answer a file it was asked to copy'); // a broken adapter
      if (copy.copied) {
        attachments.push({ id: copy.attachmentId, fileName: filename, size, scanStatus });
        copies.set(id, { id: copy.attachmentId, fileName: filename });
      } else skipped.push({ fileName: filename, reason: copy.reason });
    }
    return { attachments, skipped, copies };
  }
}

export interface ListCannedResponsesCommand {
  readonly actor: ActorRef;
  /** The caller's text. */
  readonly productId: string;
  readonly scope: CannedResponseScope;
  /** Required for the TEAM scope; a team of the product. The caller's text. */
  readonly teamId?: string | undefined;
  readonly includeArchived?: boolean | undefined;
}

/** One reply as its configuration page lists it: its stored usage and the one it has now (a team reply of a specialist team is INTERNAL_ONLY, ADR-0080 §3). */
export interface ListedCannedResponse {
  readonly id: string;
  readonly productId: string;
  readonly scope: CannedResponseScope;
  readonly teamId: string | null;
  readonly usage: CannedResponseUsage;
  readonly effectiveUsage: CannedResponseUsage;
  readonly title: string;
  readonly shortcut: string | null;
  readonly topicIds: readonly string[];
  readonly text: string;
  readonly status: CannedResponseStatus;
  readonly attachmentCount: number;
  /** Its own files, in the order they were added. */
  readonly attachments: readonly ListedCannedResponseAttachment[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export type ListCannedResponsesError = InvalidCannedResponseQueryError | CannedResponseNotAllowedError;

/**
 * ADR-0080 §2, §9: the replies of ONE owner for its configuration page (Producto › Respuestas rápidas, the team's page, «Mis respuestas rápidas»): who sees the
 * scope reads it (`CannedResponsePolicy.canSee`); the personal scope is always the caller's own. ACTIVE first, then archived (on request), each by title.
 */
export class ListCannedResponses {
  constructor(private readonly deps: CannedResponseReadingDeps) {}

  async execute(command: ListCannedResponsesCommand): Promise<Result<ListedCannedResponse[], ListCannedResponsesError>> {
    const { actor } = command;
    const productId = canonicalUuid(command.productId);
    if (productId === undefined) return Err(new InvalidCannedResponseQueryError('productId', 'INVALID'));
    const owner = await this.ownerOf(command, productId);
    if (owner.isErr()) return owner;
    if (!this.deps.policy.canSee(actor, productId, owner.unwrap())) return Err(new CannedResponseNotAllowedError());
    const replies = await this.deps.replies.listByOwners(productId, [owner.unwrap()], { includeArchived: command.includeArchived === true });
    const teams = await teamsById(this.deps, [teamIdOf(owner.unwrap())].filter((id) => id !== null));
    const rows = new Map((await this.deps.files.listOf(replies.map((reply) => reply.id))).map((file) => [file.id, file.toSnapshot()]));
    return Ok(
      replies
        .map((reply: CannedResponse) => reply.toSnapshot())
        .sort((a, b) => Number(a.status === 'ARCHIVED') - Number(b.status === 'ARCHIVED') || cannedResponseTitleKey(a.title).localeCompare(cannedResponseTitleKey(b.title)) || a.id.localeCompare(b.id))
        .map((reply) => ({
          id: reply.id,
          productId: reply.productId,
          scope: reply.owner.scope,
          teamId: teamIdOf(reply.owner),
          usage: reply.usage,
          effectiveUsage: effectiveUsageOf(reply, teams),
          title: reply.title,
          shortcut: reply.shortcut,
          topicIds: reply.topicIds,
          text: reply.text,
          status: reply.status,
          attachmentCount: reply.attachments.length,
          attachments: reply.attachments.flatMap(({ id }) => {
            const row = rows.get(id);
            return row === undefined ? [] : [{ id, fileName: row.filename, size: row.size, scanStatus: row.scanStatus }];
          }),
          createdAt: reply.createdAt,
          updatedAt: reply.updatedAt,
        })),
    );
  }

  private async ownerOf(command: ListCannedResponsesCommand, productId: string): Promise<Result<CannedResponseOwner, InvalidCannedResponseQueryError | CannedResponseNotAllowedError>> {
    switch (command.scope) {
      case CannedResponseScope.PRODUCT:
        return Ok({ scope: 'PRODUCT' });
      case CannedResponseScope.TEAM: {
        if (command.teamId === undefined) return Err(new InvalidCannedResponseQueryError('teamId', 'REQUIRED'));
        const teamId = canonicalUuid(command.teamId);
        const team = teamId === undefined ? undefined : await this.deps.teams.find(teamId);
        if (teamId === undefined || team === undefined || team.isNone() || team.unwrap().productId !== productId) return Err(new InvalidCannedResponseQueryError('teamId', 'INVALID'));
        return Ok({ scope: 'TEAM', teamId });
      }
      case CannedResponseScope.PERSONAL:
        return command.actor.type === 'AGENT' ? Ok({ scope: 'PERSONAL', agentId: command.actor.agentId }) : Err(new CannedResponseNotAllowedError());
      default:
        return Err(new InvalidCannedResponseQueryError('scope', 'INVALID'));
    }
  }
}

export type GetCannedResponseHistoryError = CannedResponseNotFoundError | CannedResponseNotAllowedError;

/**
 * ADR-0080 §10 as amended: who changed a product or team reply, what kind of change and when, newest first, from its audit entries; never the text. Allowed by the
 * rule that manages it (404 to who does not see it, 403 to who sees it without managing it). A personal reply is never audited, so its history is empty.
 */
export class GetCannedResponseHistory {
  constructor(private readonly deps: CannedResponseReadingDeps) {}

  async execute(command: { readonly actor: ActorRef; readonly cannedResponseId: string }): Promise<Result<readonly CannedResponseHistoryEntry[], GetCannedResponseHistoryError>> {
    const loaded = await this.deps.replies.findById(command.cannedResponseId);
    if (loaded.isNone()) return Err(new CannedResponseNotFoundError());
    const reply = loaded.unwrap();
    if (!this.deps.policy.canSee(command.actor, reply.productId, reply.owner)) return Err(new CannedResponseNotFoundError());
    if (!this.deps.policy.canManage(command.actor, reply.productId, reply.owner)) return Err(new CannedResponseNotAllowedError());
    if (reply.scope === CannedResponseScope.PERSONAL) return Ok([]);
    return Ok(await this.deps.history.entriesOf(reply.id));
  }
}
