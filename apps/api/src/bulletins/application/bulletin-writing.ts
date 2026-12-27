import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { BulletinDraftLimitReachedError } from '../domain/bulletin.errors.js';
import type { BulletinNotAllowedError, BulletinNotFoundError, InvalidBulletinDataError } from '../domain/bulletin.errors.js';
import { Bulletin } from '../domain/bulletin.js';
import type { BulletinDescription, BulletinDraftInput, BulletinUpdateInput, Nameable } from '../domain/bulletin.js';
import type { BulletinRepository } from '../domain/bulletin.repository.js';
import type { ServiceCatalog } from '../domain/service-catalog.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import { planForgetting } from './affected-customers.js';
import type { BulletinPolicy } from './bulletin.policy.js';
import { findBulletin } from './find-bulletin.js';
import { planReminders } from './maintenance-reminders.js';
import type { AlertedIncidents } from './ports/alerted-incidents.js';
import type { BulletinCompanies } from './ports/bulletin-companies.js';

/** Nobody works on so many at once: they are forgotten ones, and the list of the panel shows them all. */
export const MAX_BULLETIN_DRAFTS = 100;

export interface BulletinWritingDeps {
  readonly bulletins: BulletinRepository;
  readonly alerted: Pick<AlertedIncidents, 'alertsOf'>;
  readonly catalogs: ServiceCatalogRepository;
  readonly companies: Pick<BulletinCompanies, 'namesOf'>;
  readonly policy: BulletinPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly scheduler: Pick<Scheduler, 'schedule'>;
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

const spelled = (id: string): string => canonicalUuid(id) ?? id;

/** Any spelling of an id finds its component or its company. */
const canonical = <T extends BulletinDescription | BulletinDraftInput>(input: T): T => ({
  ...input,
  components: (input.components as ReadonlyArray<{ readonly componentId: string }>).map((c) => ({ ...c, componentId: spelled(c.componentId) })),
  audience: input.audience.kind === 'ALL' ? input.audience : { kind: 'SOME', companyIds: input.audience.companyIds.map(spelled) },
});

const activeIn = (catalog: Option<ServiceCatalog>): Nameable['component'] => (id) => catalog.isSome() && catalog.unwrap().isActive(id);

/** For what starts to name components: none of them is deleted until this unit of work ends. A company is never deleted. */
async function nameable(deps: BulletinWritingDeps, { tenantId }: ActorRef, { audience }: Pick<BulletinDescription, 'audience'>): Promise<Nameable> {
  const component = activeIn(await deps.catalogs.findToName(tenantId));
  const companies = audience.kind === 'ALL' || audience.companyIds.length === 0 ? new Map<string, string>() : await deps.companies.namesOf(audience.companyIds);
  return { component, company: (id) => companies.has(id) };
}

async function load(deps: BulletinWritingDeps, { bulletinId, version }: ChangeCommand): Promise<Result<Bulletin, BulletinNotFoundError | ConcurrencyError>> {
  const found = await findBulletin(deps.bulletins, bulletinId);
  if (found.isErr() || found.unwrap().version === version) return found;
  return Err(new ConcurrencyError('Bulletin', found.unwrap().id));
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
    if (saved.isErr()) return saved;
    await planReminders(deps.scheduler, bulletin, ctx.now);
    await planForgetting(deps.scheduler, bulletin);
    return Ok({ version: command.version + 1 });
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
      const draft = canonical(command.draft);
      const drafted = Bulletin.draft(draft, await nameable(deps, command.actor, draft), ctx);
      if (drafted.isErr()) return drafted;
      if ((await deps.bulletins.countDrafts('PEOPLE')) >= MAX_BULLETIN_DRAFTS) return Err(new BulletinDraftLimitReachedError(MAX_BULLETIN_DRAFTS));
      const bulletin = drafted.unwrap();
      const saved = await deps.bulletins.save(bulletin);
      return saved.isErr() ? saved : Ok({ bulletinId: bulletin.id, version: 1 });
    });
  }
}

export class ChangeBulletinDraft {
  constructor(private readonly deps: BulletinWritingDeps) {}

  execute(command: ChangeCommand & { readonly draft: BulletinDraftInput }) {
    const draft = canonical(command.draft);
    return change(this.deps, command, 'mayDraft', async (bulletin) => {
      const known = await nameable(this.deps, command.actor, draft);
      return bulletin.changeDraft(draft, known, (await this.deps.alerted.alertsOf([bulletin.id])).size > 0);
    });
  }
}

export class DiscardBulletinDraft {
  constructor(private readonly deps: BulletinWritingDeps) {}

  execute(command: ChangeCommand) {
    return change(this.deps, command, 'mayDraft', (bulletin, ctx) => bulletin.discard(ctx));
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

/** The title, the components, the companies and, of a maintenance, the hours of a published one; of a closed one, its title. */
export class ChangeBulletin {
  constructor(private readonly deps: BulletinWritingDeps) {}

  execute(command: ChangeCommand & { readonly description: BulletinDescription }) {
    const description = canonical(command.description);
    return change(this.deps, command, 'mayPublish', async (bulletin, ctx) => bulletin.describe(description, await nameable(this.deps, command.actor, description), ctx));
  }
}
