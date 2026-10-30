import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import {
  CannedResponseLimitReachedError,
  CannedResponseNameTakenError,
  CannedResponseNotAllowedError,
  CannedResponseNotFoundError,
  InvalidCannedResponseError,
} from '../domain/canned-response.errors.js';
import type { CannedResponseArchivedError, CannedResponseNotArchivedError } from '../domain/canned-response.errors.js';
import { CannedResponse, CannedResponseScope, MAX_CANNED_RESPONSES } from '../domain/canned-response.js';
import type { CannedResponseContent, CannedResponseFileLimits, CannedResponseOwner } from '../domain/canned-response.js';
import type { CannedResponseAttachmentRepository } from '../domain/canned-response-attachment.repository.js';
import type { CannedResponseRepository } from '../domain/canned-response.repository.js';
import type { CannedResponsePolicy } from './canned-response.policy.js';
import type { CannedResponseFileStore } from './ports/canned-response-file.store.js';
import type { CannedResponseInlineImages } from './ports/canned-response-inline-images.js';
import type { CannedResponseProductDirectory } from './ports/canned-response-product.directory.js';
import type { CannedResponseTeamDirectory } from './ports/canned-response-team.directory.js';
import type { CannedResponseTopicDirectory } from './ports/canned-response-topic.directory.js';

export interface CannedResponseAdministrationDeps {
  readonly replies: CannedResponseRepository;
  readonly teams: CannedResponseTeamDirectory;
  readonly topics: CannedResponseTopicDirectory;
  /** Whether the product exists in the organization: a role naming a product is not proof of it. */
  readonly products: CannedResponseProductDirectory;
  readonly policy: CannedResponsePolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** The rows of the replies' own files (ADR-0080 §7). */
  readonly files: CannedResponseAttachmentRepository;
  /** Their bytes, in the attachment store (ticketing's, with the rules of ADR-0049). */
  readonly fileStore: CannedResponseFileStore;
  /** What one reply that goes out may carry (ADR-0049 §2): what a quick reply may carry too. */
  readonly fileLimits: CannedResponseFileLimits;
  /** Which of its files its text may show inline (ADR-0087 §2): ticketing's rule. */
  readonly inlineImages: CannedResponseInlineImages;
  /** For the bytes a store could not delete once their rows were gone: a line with ids, for an operator. */
  readonly logger: AppLogger;
}

/**
 * Deletes the bytes of files whose rows are already gone (committed). Idempotent; a store that fails leaves bytes nobody points to, which is logged by id (never
 * the name) and does not fail the change that committed.
 */
export async function deleteFileBytes(deps: Pick<CannedResponseAdministrationDeps, 'fileStore' | 'logger'>, tenantId: TenantId, cannedResponseId: string, attachmentIds: readonly string[]): Promise<void> {
  for (const attachmentId of attachmentIds) {
    try {
      await deps.fileStore.delete(tenantId, attachmentId);
    } catch {
      deps.logger.warn('canned_response_file_delete_failed', { cannedResponseId, attachmentId });
    }
  }
}

export interface CreateCannedResponseCommand extends CannedResponseContent {
  readonly actor: ActorRef;
  /** The caller's text. */
  readonly productId: string;
  readonly scope: CannedResponseScope;
  /** Read for the TEAM scope only. The caller's text. */
  readonly teamId?: string | undefined;
  readonly correlationId?: string | undefined;
}

export interface CannedResponseCommand {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly cannedResponseId: string;
  readonly correlationId?: string | undefined;
}

/** ADR-0080 §6: only the fields named change; a missing one keeps its value (`shortcut: null` clears it). */
export type UpdateCannedResponseCommand = CannedResponseCommand & Partial<CannedResponseContent>;

export type SaveError = ConcurrencyError | CannedResponseNameTakenError;
export type AccessError = CannedResponseNotFoundError | CannedResponseNotAllowedError;
export type CreateCannedResponseError = CannedResponseNotAllowedError | InvalidCannedResponseError | CannedResponseLimitReachedError | SaveError;
export type UpdateCannedResponseError = AccessError | InvalidCannedResponseError | CannedResponseArchivedError | SaveError;
export type ArchiveCannedResponseError = AccessError | SaveError;
export type RestoreCannedResponseError = AccessError | SaveError;
export type DeleteCannedResponseError = AccessError | CannedResponseNotArchivedError | SaveError;

/** The owner the command names, or the field it got wrong. A personal reply always belongs to whoever creates it. */
function ownerOf(command: CreateCannedResponseCommand): Result<CannedResponseOwner, CannedResponseNotAllowedError | InvalidCannedResponseError> {
  switch (command.scope) {
    case CannedResponseScope.PRODUCT:
      return Ok({ scope: 'PRODUCT' });
    case CannedResponseScope.TEAM: {
      const teamId = command.teamId === undefined ? undefined : canonicalUuid(command.teamId);
      return teamId === undefined ? Err(new InvalidCannedResponseError('teamId', command.teamId === undefined ? 'REQUIRED' : 'INVALID')) : Ok({ scope: 'TEAM', teamId });
    }
    case CannedResponseScope.PERSONAL:
      return command.actor.type === 'AGENT' ? Ok({ scope: 'PERSONAL', agentId: command.actor.agentId }) : Err(new CannedResponseNotAllowedError());
    default:
      return Err(new InvalidCannedResponseError('scope', 'INVALID'));
  }
}

/** The checks of a reply's content that need another context or the other replies: its product exists, its team is of it, active topics, and names free for its owner. */
async function checkPlacement(deps: CannedResponseAdministrationDeps, reply: CannedResponse): Promise<Result<void, InvalidCannedResponseError | CannedResponseNameTakenError>> {
  const { productId, owner, topicIds } = reply.toSnapshot();
  if ((await deps.products.nameOf(productId)).isNone()) return Err(new InvalidCannedResponseError('productId', 'INVALID'));
  if (owner.scope === 'TEAM') {
    const team = await deps.teams.find(owner.teamId);
    if (team.isNone() || team.unwrap().productId !== productId) return Err(new InvalidCannedResponseError('teamId', 'INVALID'));
  }
  if (!(await deps.topics.areActiveTopicsOf(productId, topicIds))) return Err(new InvalidCannedResponseError('topicIds', 'INVALID'));
  return checkNames(deps, reply);
}

/** ADR-0080 §6: the title and shortcut free among the ACTIVE replies of the owner. The unique indexes decide a race this read cannot. */
async function checkNames(deps: CannedResponseAdministrationDeps, reply: CannedResponse): Promise<Result<void, CannedResponseNameTakenError>> {
  const taken = await deps.replies.findNameConflict({ productId: reply.productId, owner: reply.owner }, { titleKey: reply.titleKey, shortcut: reply.shortcut, exceptId: reply.id });
  return taken.isSome() ? Err(new CannedResponseNameTakenError(taken.unwrap())) : Ok(undefined);
}

/**
 * ADR-0080 §2, §6: a new quick reply of a product in one scope. Who may create comes first (the policy), then the content (the aggregate), then what needs a
 * read: the team of a TEAM reply belongs to the product, the topics are active topics of it, the owner is under its limit and the names are free. Answers the id.
 */
export class CreateCannedResponse {
  constructor(private readonly deps: CannedResponseAdministrationDeps) {}

  async execute(command: CreateCannedResponseCommand): Promise<Result<{ readonly cannedResponseId: string }, CreateCannedResponseError>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const owner = ownerOf(command);
    if (owner.isErr()) return owner;
    if (!this.deps.policy.canManage(command.actor, productId, owner.unwrap())) return Err(new CannedResponseNotAllowedError());
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const created = CannedResponse.create({ productId, owner: owner.unwrap(), usage: command.usage, title: command.title, shortcut: command.shortcut, topicIds: command.topicIds, text: command.text }, ctx);
    if (created.isErr()) return created;
    const reply = created.unwrap();
    return this.deps.unitOfWork.run(async (): Promise<Result<{ readonly cannedResponseId: string }, CreateCannedResponseError>> => {
      const limit = MAX_CANNED_RESPONSES[reply.scope];
      if ((await this.deps.replies.countByOwner({ productId: reply.productId, owner: reply.owner })) >= limit) return Err(new CannedResponseLimitReachedError(limit));
      const placed = await checkPlacement(this.deps, reply);
      if (placed.isErr()) return placed;
      const saved = await this.deps.replies.save(reply);
      return saved.isErr() ? saved : Ok({ cannedResponseId: reply.id });
    });
  }
}

/**
 * The one shape of every change to an existing reply: load it, hide it from whoever may not see it (404: nobody learns it exists, ADR-0080 §9), refuse whoever
 * sees it and may not manage it (403), let the aggregate decide, check what needs a read, and save it with its events. A change that records nothing saves nothing.
 */
export abstract class CannedResponseChange<C extends CannedResponseCommand, E> {
  constructor(protected readonly deps: CannedResponseAdministrationDeps) {}

  protected abstract decide(reply: CannedResponse, command: C, ctx: DomainContext): Result<void, E>;

  /** What the change needs checked against the other replies or the products context before it is saved. */
  protected abstract check(reply: CannedResponse): Promise<Result<void, E>>;

  execute(command: C): Promise<Result<void, E | AccessError | SaveError>> {
    return this.change(command, () => Promise.resolve());
  }

  /** The change, with `saved`: what else it writes in the same unit of work once the reply is saved. */
  protected change(command: C, saved: (reply: CannedResponse) => Promise<void>): Promise<Result<void, E | AccessError | SaveError>> {
    return this.deps.unitOfWork.run(async (): Promise<Result<void, E | AccessError | SaveError>> => {
      const found = await this.deps.replies.findById(command.cannedResponseId);
      if (found.isNone()) return Err(new CannedResponseNotFoundError());
      const reply = found.unwrap();
      if (!this.deps.policy.canSee(command.actor, reply.productId, reply.owner)) return Err(new CannedResponseNotFoundError());
      if (!this.deps.policy.canManage(command.actor, reply.productId, reply.owner)) return Err(new CannedResponseNotAllowedError());
      const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
      const decided = this.decide(reply, command, ctx);
      if (decided.isErr() || reply.peekEvents().length === 0) return decided;
      const checked = await this.check(reply);
      if (checked.isErr()) return checked;
      const written = await this.deps.replies.save(reply);
      if (written.isOk()) await saved(reply);
      return written;
    });
  }
}

/** ADR-0080 §6: changes the content of an active reply, the fields the command names. Its scope and owner never change: moving a reply is duplicating it (§2). */
export class UpdateCannedResponse extends CannedResponseChange<UpdateCannedResponseCommand, InvalidCannedResponseError | CannedResponseArchivedError | CannedResponseNameTakenError> {
  protected decide(reply: CannedResponse, command: UpdateCannedResponseCommand, ctx: DomainContext): Result<void, InvalidCannedResponseError | CannedResponseArchivedError> {
    const current = reply.toSnapshot();
    return reply.update(
      {
        usage: command.usage ?? current.usage,
        title: command.title ?? current.title,
        shortcut: command.shortcut === undefined ? current.shortcut : command.shortcut,
        topicIds: command.topicIds ?? current.topicIds,
        text: command.text ?? current.text,
      },
      ctx,
    );
  }

  protected async check(reply: CannedResponse): Promise<Result<void, InvalidCannedResponseError | CannedResponseNameTakenError>> {
    const files = await checkInlineFiles(this.deps, reply);
    return files.isErr() ? files : checkPlacement(this.deps, reply);
  }
}

/**
 * ADR-0087 §2, §6: what the aggregate cannot see of the files its text shows and names inline (all its own: the aggregate checked it), since their rows say it:
 * an inline image is a raster image a browser draws (a PDF may only be named), and no referenced file is held back by the scanner. A file the scanner holds
 * back later is left out when the reply is inserted, and its reference becomes text.
 */
async function checkInlineFiles(deps: CannedResponseAdministrationDeps, reply: CannedResponse): Promise<Result<void, InvalidCannedResponseError>> {
  const { images, files } = reply.inlineReferences();
  if (images.length === 0 && files.length === 0) return Ok(undefined);
  const rows = new Map((await deps.files.listOf([reply.id])).map((file) => [file.id, file]));
  for (const id of [...images, ...files]) {
    const row = rows.get(id);
    if (row === undefined || !row.isCopyable) return Err(new InvalidCannedResponseError('text', 'ATTACHMENT_NOT_AVAILABLE'));
  }
  if (images.some((id) => !deps.inlineImages.showsInline(rows.get(id)?.toSnapshot().type ?? ''))) return Err(new InvalidCannedResponseError('text', 'ATTACHMENT_NOT_INLINE_IMAGE'));
  return Ok(undefined);
}

/** ADR-0080 §8: an archived reply is not offered; it keeps its files and frees its title and shortcut. */
export class ArchiveCannedResponse extends CannedResponseChange<CannedResponseCommand, never> {
  protected decide(reply: CannedResponse, _command: CannedResponseCommand, ctx: DomainContext): Result<void, never> {
    return reply.archive(ctx);
  }

  protected check(): Promise<Result<void, never>> {
    return Promise.resolve(Ok(undefined));
  }
}

/** ADR-0080 §8: offered again, as long as no other active reply of its owner took its title or shortcut meanwhile. */
export class RestoreCannedResponse extends CannedResponseChange<CannedResponseCommand, CannedResponseNameTakenError> {
  protected decide(reply: CannedResponse, _command: CannedResponseCommand, ctx: DomainContext): Result<void, never> {
    return reply.restore(ctx);
  }

  protected check(reply: CannedResponse): Promise<Result<void, CannedResponseNameTakenError>> {
    return checkNames(this.deps, reply);
  }
}

/**
 * ADR-0080 §7-§8: the definitive delete, of an archived product or team reply, or of a personal reply. Its own files go with it: their rows in the delete's unit of
 * work, their bytes once it committed. Copies already sent on tickets are attachments of those tickets and are not touched (ADR-0072 retention).
 */
export class DeleteCannedResponse extends CannedResponseChange<CannedResponseCommand, CannedResponseNotArchivedError> {
  override async execute(command: CannedResponseCommand): Promise<Result<void, CannedResponseNotArchivedError | AccessError | SaveError>> {
    let removed: { readonly cannedResponseId: string; readonly attachmentIds: readonly string[] } | undefined;
    const outcome = await this.change(command, async (reply) => {
      const rows = await this.deps.files.listOf([reply.id]); // its rows, whatever the reply listed: none stays behind
      const attachmentIds = [...new Set([...reply.attachmentIds, ...rows.map((row) => row.id)])];
      await this.deps.files.remove(attachmentIds);
      removed = { cannedResponseId: reply.id, attachmentIds };
    });
    if (outcome.isOk() && removed !== undefined) await deleteFileBytes(this.deps, command.actor.tenantId, removed.cannedResponseId, removed.attachmentIds);
    return outcome;
  }

  protected decide(reply: CannedResponse, _command: CannedResponseCommand, ctx: DomainContext): Result<void, CannedResponseNotArchivedError> {
    return reply.delete(ctx);
  }

  protected check(): Promise<Result<void, never>> {
    return Promise.resolve(Ok(undefined));
  }
}
