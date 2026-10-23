import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ZendeskImportConnectionRepository } from '../domain/zendesk-import-connection.repository.js';
import { ZendeskImportSetup } from '../domain/zendesk-import-setup.js';
import type { ZendeskImportMapping, ZendeskImportSetupSource, ZendeskPriority } from '../domain/zendesk-import-setup.js';
import type { ZendeskImportSetupRepository } from '../domain/zendesk-import-setup.repository.js';
import { ZendeskImportFinishedError, ZendeskImportSetupIncompleteError, ZendeskImportSetupRefusedError } from '../domain/zendesk-import.errors.js';
import type { InvalidZendeskImportSetupError } from '../domain/zendesk-import.errors.js';
import type { TicketPriority } from '../domain/ticket-vocabulary.js';
import { compareZendeskIds } from './ports/zendesk-import-item.repository.js';
import type { ImportMailboxDirectory } from './ports/import-mailbox.directory.js';
import type { ProductIntakeDirectory } from './ports/product-intake.directory.js';
import type { ProductTeamDirectory } from './ports/product-team.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { ZendeskMappingShape } from './ports/zendesk-mapping.shape.js';
import type { ZendeskImportTarget, ZendeskImportTargetDirectory } from './ports/zendesk-import-target.directory.js';

/** What the panel shows of the setup (ADR-0079 §3). */
export interface ZendeskImportSetupView {
  readonly mapping: ZendeskImportMapping;
  readonly updatedAt: Date;
  readonly finishedAt: Date | null;
  /** A run can start from it: at least one brand is mapped. */
  readonly complete: boolean;
}

/** The mapping in the format of the command's file (ADR-0078 §3): the optional sections only when they hold something. */
export interface ZendeskMappingFile {
  readonly brands: Readonly<Record<string, { readonly productId: string; readonly mailboxAddress: string }>>;
  readonly groups?: Readonly<Record<string, string>>;
  readonly customStatuses?: Readonly<Record<string, string>>;
  readonly priorities?: Readonly<Partial<Record<ZendeskPriority, TicketPriority>>>;
}

export interface ZendeskImportSetupDeps {
  readonly setups: ZendeskImportSetupRepository;
  readonly connections: ZendeskImportConnectionRepository;
  readonly products: ProductIntakeDirectory;
  readonly teams: ProductTeamDirectory;
  readonly mailboxes: ImportMailboxDirectory;
  readonly statuses: Pick<StatusDirectory, 'categoryOf'>;
  /** The shape a run reads the mapping with: what the panel saves, a run can read. */
  readonly mappingShape: ZendeskMappingShape;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/** ADR-0079 §1: only the organization's administrator (TENANT_ADMIN) reads and changes the import; roles come from Tasuke (golden rule 9). */
export const allowedToImportFromZendesk = (actor: ActorRef): Result<void, InsufficientRoleError> => (isTenantAdmin(actor) ? Ok(undefined) : Err(new InsufficientRoleError('TENANT_ADMIN')));

export const zendeskImportSetupViewOf = (setup: ZendeskImportSetup): ZendeskImportSetupView => {
  const snapshot = setup.toSnapshot();
  return { mapping: snapshot.mapping, updatedAt: snapshot.updatedAt, finishedAt: snapshot.finishedAt, complete: setup.isComplete };
};

const nonEmpty = <V>(record: Readonly<Record<string, V>>): boolean => Object.keys(record).length > 0;

export function zendeskMappingFileOf(mapping: ZendeskImportMapping): ZendeskMappingFile {
  return {
    brands: mapping.brands,
    ...(nonEmpty(mapping.groups) ? { groups: mapping.groups } : {}),
    ...(nonEmpty(mapping.customStatuses) ? { customStatuses: mapping.customStatuses } : {}),
    ...(nonEmpty(mapping.priorities) ? { priorities: mapping.priorities } : {}),
  };
}

const entriesInOrder = <V>(record: Readonly<Record<string, V>>): Array<[string, V]> => Object.entries(record).sort(([a], [b]) => compareZendeskIds(a, b));

/**
 * What Tasuke refuses of a mapping (ADR-0079 §3), the first refusal in a fixed order (brands, then groups, then statuses, each by Zendesk id): a brand's
 * product that takes no tickets or a mailbox that is not a connected mailbox of it; a group's team or a custom status's status that belongs to none of the
 * mapped products (a ticket of a brand whose product does not own them is rejected at import, ADR-0078 §3).
 */
export async function checkZendeskMapping(
  deps: Pick<ZendeskImportSetupDeps, 'products' | 'teams' | 'mailboxes' | 'statuses'>,
  mapping: ZendeskImportMapping,
): Promise<Result<void, ZendeskImportSetupRefusedError>> {
  for (const [, brand] of entriesInOrder(mapping.brands)) {
    if ((await deps.products.intakeFor(brand.productId)).isNone()) return Err(new ZendeskImportSetupRefusedError('brands', 'PRODUCT_NOT_READY'));
    if (!(await deps.mailboxes.isConnectedMailboxOf(brand.productId, brand.mailboxAddress))) return Err(new ZendeskImportSetupRefusedError('brands', 'MAILBOX_NOT_CONNECTED'));
  }
  const products = [...new Set(Object.values(mapping.brands).map((brand) => brand.productId))];
  const someProduct = async (owns: (productId: string) => Promise<boolean>): Promise<boolean> => {
    for (const productId of products) if (await owns(productId)) return true;
    return false;
  };
  for (const [, teamId] of entriesInOrder(mapping.groups)) {
    if (!(await someProduct((productId) => deps.teams.isTeamOf(productId, teamId)))) return Err(new ZendeskImportSetupRefusedError('groups', 'TEAM_NOT_OF_PRODUCT'));
  }
  for (const [, statusId] of entriesInOrder(mapping.customStatuses)) {
    if (!(await someProduct(async (productId) => (await deps.statuses.categoryOf(productId, statusId)).isSome()))) {
      return Err(new ZendeskImportSetupRefusedError('customStatuses', 'STATUS_NOT_OF_PRODUCT'));
    }
  }
  return Ok(undefined);
}

/**
 * ADR-0079 §7: a finished migration is read-only history, until the organization connects again (a connection made after it finished) to import more.
 */
export async function isFinishedForGood(setup: ZendeskImportSetup, connections: ZendeskImportConnectionRepository): Promise<boolean> {
  const finishedAt = setup.finishedAt;
  if (finishedAt === null) return false;
  const found = await connections.find();
  const connectedAt = found.isSome() && found.unwrap().isConnected ? found.unwrap().toSnapshot().connectedAt : null;
  return connectedAt === null || connectedAt.getTime() <= finishedAt.getTime();
}

/** ADR-0079 §3: the setup as the panel shows it, `null` while the organization saved none. */
export class GetZendeskImportSetup {
  constructor(private readonly setups: ZendeskImportSetupRepository) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<ZendeskImportSetupView | null, InsufficientRoleError>> {
    const permitted = allowedToImportFromZendesk(query.actor);
    if (permitted.isErr()) return permitted;
    const found = await this.setups.find();
    return Ok(found.isSome() ? zendeskImportSetupViewOf(found.unwrap()) : null);
  }
}

export interface SaveZendeskImportSetupCommand {
  readonly actor: ActorRef;
  readonly mapping: ZendeskImportMapping;
  /** The editor of the panel, or a file in the command's format (the import of ADR-0079 §3). */
  readonly source: ZendeskImportSetupSource;
  readonly correlationId?: string;
}

export type SaveZendeskImportSetupError = InsufficientRoleError | InvalidZendeskImportSetupError | ZendeskImportSetupRefusedError | ZendeskImportFinishedError | ConcurrencyError;

/**
 * ADR-0079 §3: the organization administrator saves the mapping of the import, from the editor or from the command's file (the same content). The shape is
 * the aggregate's and the one a run reads it with (`mappingShape`, so a saved mapping never fails a run); then Tasuke checks what it names (`checkZendeskMapping`). The whole mapping replaces the previous one and records
 * `ticketing.zendesk-import-setup-changed`. A finished migration refuses it (`ZENDESK_IMPORT_FINISHED`) until the organization connected again.
 */
export class SaveZendeskImportSetup {
  constructor(private readonly deps: ZendeskImportSetupDeps) {}

  async execute(command: SaveZendeskImportSetupCommand): Promise<Result<ZendeskImportSetupView, SaveZendeskImportSetupError>> {
    const permitted = allowedToImportFromZendesk(command.actor);
    if (permitted.isErr()) return permitted;
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const found = await this.deps.setups.find();
    let setup: ZendeskImportSetup;
    if (found.isSome()) {
      setup = found.unwrap();
      if (await isFinishedForGood(setup, this.deps.connections)) return Err(new ZendeskImportFinishedError());
      const replaced = setup.replace(command.mapping, command.source, ctx);
      if (replaced.isErr()) return replaced;
    } else {
      const defined = ZendeskImportSetup.define(command.mapping, command.source, ctx);
      if (defined.isErr()) return defined;
      setup = defined.unwrap();
    }
    const readable = this.deps.mappingShape.check(zendeskMappingFileOf(setup.mapping));
    if (readable.isErr()) return readable;
    const checked = await checkZendeskMapping(this.deps, setup.mapping);
    if (checked.isErr()) return checked;
    const saved = await this.deps.unitOfWork.run(() => this.deps.setups.save(setup));
    if (saved.isErr()) return saved;
    return Ok(zendeskImportSetupViewOf(setup));
  }
}

/**
 * ADR-0079 §3: the saved mapping in the command's file format, to try it with `import zendesk`. `ZENDESK_IMPORT_SETUP_INCOMPLETE` while none with a brand was
 * saved (also the empty setup a finish leaves when none was).
 */
export class ExportZendeskImportSetup {
  constructor(private readonly setups: ZendeskImportSetupRepository) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<ZendeskMappingFile, InsufficientRoleError | ZendeskImportSetupIncompleteError>> {
    const permitted = allowedToImportFromZendesk(query.actor);
    if (permitted.isErr()) return permitted;
    const found = await this.setups.find();
    if (found.isNone() || !found.unwrap().isComplete) return Err(new ZendeskImportSetupIncompleteError());
    return Ok(zendeskMappingFileOf(found.unwrap().mapping));
  }
}

/**
 * ADR-0079 §3: what the mapping editor maps to (products that take tickets with their connected mailboxes, teams and active statuses), for the organization administrator
 * only, who may hold no role in any product: the product reads are its members' (ADR-0038), and the import is the organization's. Sorted by name for people.
 */
export class GetZendeskImportTargets {
  constructor(private readonly directory: ZendeskImportTargetDirectory) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<readonly ZendeskImportTarget[], InsufficientRoleError>> {
    const permitted = allowedToImportFromZendesk(query.actor);
    if (permitted.isErr()) return permitted;
    const targets = await this.directory.targets();
    return Ok([...targets].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })));
  }
}
