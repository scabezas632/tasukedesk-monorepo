import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { BulletinDraftLimitReachedError, BulletinNotFoundError } from '../domain/bulletin.errors.js';
import type { BulletinNotAllowedError, InvalidBulletinDataError } from '../domain/bulletin.errors.js';
import { Bulletin } from '../domain/bulletin.js';
import type { BulletinDescription, BulletinDraftInput, BulletinUpdateInput, KnownComponent } from '../domain/bulletin.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';
import type { ServiceCatalog } from '../domain/service-catalog.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import type { BulletinPolicy } from './bulletin.policy.js';

/** Nobody works on so many at once: they are forgotten ones, and the list of the panel shows them all. */
export const MAX_BULLETIN_DRAFTS = 100;

export interface BulletinWritingDeps {
  readonly bulletins: BulletinRepository;
  readonly catalogs: ServiceCatalogRepository;
  readonly policy: BulletinPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

interface Command {
  readonly actor: ActorRef;
  readonly correlationId?: string;
}

interface ChangeCommand extends Command {
  readonly bulletinId: string;
  /** The version the caller read. Changed since: 409, so two people never tell the customers the same thing twice nor write over each other. */
  readonly version: number;
}

/** The version the bulletin is left with: what the next change of the same caller names. */
export interface BulletinSaved {
  readonly version: number;
}

type Refusal = BulletinNotAllowedError | BulletinNotFoundError | ConcurrencyError;

/** Any spelling of an id finds its component. */
const canonical = <T extends BulletinDescription>(input: T): T => ({ ...input, components: input.components.map((c) => ({ ...c, componentId: canonicalUuid(c.componentId) ?? c.componentId })) });

const activeIn = (catalog: Option<ServiceCatalog>): KnownComponent => (id) => catalog.isSome() && catalog.unwrap().isActive(id);

/** For what starts to name components: none of them is deleted until this unit of work ends. */
const nameable = async (deps: BulletinWritingDeps, { tenantId }: ActorRef): Promise<KnownComponent> => activeIn(await deps.catalogs.findToName(tenantId));

async function load(deps: BulletinWritingDeps, { bulletinId, version }: ChangeCommand): Promise<Result<Bulletin, BulletinNotFoundError | ConcurrencyError>> {
  const id = canonicalUuid(bulletinId);
  const found = id === undefined ? undefined : await deps.bulletins.findById(id);
  if (found === undefined || found.isNone()) return Err(new BulletinNotFoundError());
  const bulletin = found.unwrap();
  return bulletin.version === version ? Ok(bulletin) : Err(new ConcurrencyError('Bulletin', bulletin.id));
}

/** Policy first, store second: whoever may not is told nothing of what there is. Reads inside a unit of work go one after the other: they share its transaction. */
async function change<E>(
  deps: BulletinWritingDeps,
  command: ChangeCommand,
  may: 'mayDraft' | 'mayPublish',
  decide: (bulletin: Bulletin, ctx: DomainContext) => Result<void, E> | Promise<Result<void, E>>,
): Promise<Result<BulletinSaved, E | Refusal>> {
  const allowed = deps.policy[may](command.actor);
  if (allowed.isErr()) return allowed;
  const ctx = deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
  return deps.unitOfWork.run(async (): Promise<Result<BulletinSaved, E | Refusal>> => {
    const loaded = await load(deps, command);
    if (loaded.isErr()) return loaded;
    const bulletin = loaded.unwrap();
    const decided = await decide(bulletin, ctx);
    if (decided.isErr()) return decided;
    const saved = await deps.bulletins.save(bulletin);
    return saved.isErr() ? saved : Ok({ version: command.version + 1 });
  });
}

export class CreateBulletinDraft {
  constructor(private readonly deps: BulletinWritingDeps) {}

  async execute(command: Command & { readonly draft: BulletinDraftInput }): Promise<Result<BulletinSaved & { readonly bulletinId: string }, BulletinNotAllowedError | BulletinDraftLimitReachedError | InvalidBulletinDataError | ConcurrencyError>> {
    const { deps } = this;
    const allowed = deps.policy.mayDraft(command.actor);
    if (allowed.isErr()) return allowed;
    const ctx = deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return deps.unitOfWork.run(async (): Promise<Result<BulletinSaved & { readonly bulletinId: string }, BulletinDraftLimitReachedError | InvalidBulletinDataError | ConcurrencyError>> => {
      const drafted = Bulletin.draft(canonical(command.draft), await nameable(deps, command.actor), ctx);
      if (drafted.isErr()) return drafted;
      if ((await deps.bulletins.countDrafts()) >= MAX_BULLETIN_DRAFTS) return Err(new BulletinDraftLimitReachedError(MAX_BULLETIN_DRAFTS));
      const bulletin = drafted.unwrap();
      const saved = await deps.bulletins.save(bulletin);
      return saved.isErr() ? saved : Ok({ bulletinId: bulletin.id, version: 1 });
    });
  }
}

export class ChangeBulletinDraft {
  constructor(private readonly deps: BulletinWritingDeps) {}

  execute(command: ChangeCommand & { readonly draft: BulletinDraftInput }) {
    return change(this.deps, command, 'mayDraft', async (bulletin) => bulletin.changeDraft(canonical(command.draft), await nameable(this.deps, command.actor)));
  }
}

export class DiscardBulletinDraft {
  constructor(private readonly deps: BulletinWritingDeps) {}

  async execute(command: ChangeCommand) {
    const allowed = this.deps.policy.mayDraft(command.actor);
    if (allowed.isErr()) return allowed;
    const loaded = await load(this.deps, command);
    if (loaded.isErr()) return loaded;
    const discarded = loaded.unwrap().mayBeDiscarded();
    return discarded.isErr() ? discarded : this.deps.bulletins.discard(loaded.unwrap());
  }
}

/** ADR-0173 §2: from here on the customers see it, and there is no undo window. */
export class PublishBulletin {
  constructor(private readonly deps: BulletinWritingDeps) {}

  execute(command: ChangeCommand) {
    return change(this.deps, command, 'mayPublish', async (bulletin, ctx) => bulletin.publish(activeIn(await this.deps.catalogs.findByTenant(command.actor.tenantId)), ctx));
  }
}

export class PostBulletinUpdate {
  constructor(private readonly deps: BulletinWritingDeps) {}

  execute(command: ChangeCommand & { readonly update: BulletinUpdateInput }) {
    return change(this.deps, command, 'mayPublish', (bulletin, ctx) => bulletin.post(command.update, ctx));
  }
}

export class CorrectBulletinUpdate {
  constructor(private readonly deps: BulletinWritingDeps) {}

  execute(command: ChangeCommand & { readonly updateId: string; readonly text: string }) {
    return change(this.deps, command, 'mayPublish', (bulletin, ctx) => bulletin.correct(canonicalUuid(command.updateId) ?? command.updateId, command.text, ctx));
  }
}

/** The title and the components of a published one; of a resolved one, its title. */
export class ChangeBulletin {
  constructor(private readonly deps: BulletinWritingDeps) {}

  execute(command: ChangeCommand & { readonly description: BulletinDescription }) {
    return change(this.deps, command, 'mayPublish', async (bulletin, ctx) => bulletin.describe(canonical(command.description), await nameable(this.deps, command.actor), ctx));
  }
}
