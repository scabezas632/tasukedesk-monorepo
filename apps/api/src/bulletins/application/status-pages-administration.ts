import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ComponentGroupNotFoundError, ServiceCatalogNotAllowedError } from '../domain/service-catalog.errors.js';
import type { ServiceCatalogRepository } from '../domain/service-catalog.repository.js';
import type { InvalidStatusPageDataError, StatusPageAddressTakenError } from '../domain/status-pages.errors.js';
import type { StatusPagesRepository } from '../domain/status-pages.repository.js';
import { StatusPages } from '../domain/status-pages.js';
import type { StatusPageAddress, StatusPageOf, StatusPagesSettings } from '../domain/status-pages.js';
import type { StatusPageLinks } from './ports/status-page-links.js';
import type { ServiceCatalogPolicy } from './service-catalog.policy.js';
import { groupsOf, statusPageOf } from './status-pages-reading.js';

export interface StatusPagesAdministrationDeps {
  readonly pages: StatusPagesRepository;
  readonly catalogs: Pick<ServiceCatalogRepository, 'findByTenant'>;
  /** The domains that a page may have. */
  readonly links: Pick<StatusPageLinks, 'domains'>;
  readonly policy: ServiceCatalogPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

interface Command {
  readonly actor: ActorRef;
  readonly correlationId?: string;
}

interface OfOnePage extends Command {
  /** `null`: the general page. */
  readonly groupId: string | null;
}

type Refusal = ServiceCatalogNotAllowedError | ConcurrencyError;
type Groups = ReturnType<typeof groupsOf>;

/**
 * ADR-0173 §9: only the administrator of the organization changes its public pages. Policy first, store second; those of the groups that are not there any more are forgotten, which frees
 * their addresses, and they are saved under their version only when something changed.
 */
async function change<T, E>(deps: StatusPagesAdministrationDeps, { actor, correlationId }: Command, decide: (pages: StatusPages, groups: Groups, ctx: DomainContext) => Result<T, E>): Promise<Result<T, E | Refusal>> {
  const allowed = deps.policy.mayDefine(actor);
  if (allowed.isErr()) return allowed;
  const ctx = deps.contexts.create({ actor, correlationId });
  return deps.unitOfWork.run(async (): Promise<Result<T, E | ConcurrencyError>> => {
    const stored = await deps.pages.findByTenant(actor.tenantId);
    const catalog = await deps.catalogs.findByTenant(actor.tenantId);
    const pages = stored.isSome() ? stored.unwrap() : StatusPages.open(actor.tenantId);
    const groups = catalog.isSome() ? groupsOf(catalog.unwrap().toSnapshot()) : [];
    pages.keepOnly(new Set(groups.map(({ id }) => id)));
    const decided = decide(pages, groups, ctx);
    if (decided.isErr() || !pages.hasChanges) return decided;
    const saved = await deps.pages.save(pages);
    return saved.isErr() ? saved : decided;
  });
}

const changePage = <E>(deps: StatusPagesAdministrationDeps, command: OfOnePage, decide: (pages: StatusPages, page: StatusPageOf, ctx: DomainContext) => Result<void, E>): Promise<Result<void, E | Refusal | ComponentGroupNotFoundError>> =>
  change<void, E | ComponentGroupNotFoundError>(deps, command, (pages, groups, ctx) => {
    const page = statusPageOf(command.groupId, groups);
    return page.isErr() ? page : decide(pages, page.unwrap(), ctx);
  });

/** Turns a page on or off. The first one that is turned on gives all of them the zone of whoever does it, when it is said. */
export class SwitchStatusPage {
  constructor(private readonly deps: StatusPagesAdministrationDeps) {}

  execute(command: OfOnePage & { readonly on: boolean; readonly timeZone?: string | undefined }) {
    return changePage<InvalidStatusPageDataError>(this.deps, command, (pages, page, ctx) => {
      if (!command.on) return Ok(pages.turnOff(page.groupId, ctx));
      const zoned = pages.timeZone === null ? pages.configure({ timeZone: command.timeZone }, ctx) : Ok(undefined);
      return zoned.isErr() ? zoned : Ok(pages.turnOn(page, this.deps.links.domains, ctx));
    });
  }
}

export class ChangeStatusPageAddress {
  constructor(private readonly deps: StatusPagesAdministrationDeps) {}

  execute(command: OfOnePage & StatusPageAddress) {
    const { domain, slug } = command;
    return changePage<InvalidStatusPageDataError | StatusPageAddressTakenError>(this.deps, command, (pages, page, ctx) => pages.changeAddress(page, { domain, slug }, this.deps.links.domains, ctx));
  }
}

/** What all the pages share. What is left out stays as it is. */
export class ConfigureStatusPages {
  constructor(private readonly deps: StatusPagesAdministrationDeps) {}

  execute(command: Command & StatusPagesSettings) {
    return change(this.deps, command, (pages, _, ctx) => pages.configure({ timeZone: command.timeZone, showsUngrouped: command.showsUngrouped, history: command.history }, ctx));
  }
}
