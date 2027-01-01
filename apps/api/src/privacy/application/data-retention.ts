import type { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { cutsOf, termsOf } from '../domain/data-retention.js';
import type { DataRetention, RetentionTerms } from '../domain/data-retention.js';
import type { DataRetentionRepository } from '../domain/data-retention.repository.js';
import { DataRetentionReachGrewError, InvalidDataRetentionError } from '../domain/privacy.errors.js';
import { heldBack } from './held-back.js';
import type { HeldBackDeps } from './held-back.js';
import type { ExpiredTickets } from './ports/expired-tickets.js';
import type { PrivacyPolicy } from './privacy.policy.js';
import { retentionTaskOf } from './retention-applying.js';

export interface DataRetentionDeps extends HeldBackDeps {
  readonly retention: DataRetentionRepository;
  readonly expired: Pick<ExpiredTickets, 'count'>;
  readonly products: { exists(productId: string): Promise<boolean> };
  readonly policy: PrivacyPolicy;
  readonly scheduler: Pick<Scheduler, 'schedule'>;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly clock: Clock;
}

export interface DataRetentionView extends RetentionTerms {
  /** 0 while nobody saved it. */
  readonly version: number;
  readonly configuredAt: Date | null;
}

const viewOf = (retention: DataRetention): DataRetentionView => ({ ...retention.terms, version: retention.version, configuredAt: retention.configuredAt });

/** ADR-0191 §6: how long the organization keeps its data, or what is proposed while nobody saved it. */
export class GetDataRetention {
  constructor(private readonly deps: Pick<DataRetentionDeps, 'retention' | 'policy'>) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<Result<DataRetentionView, InsufficientRoleError>> {
    const allowed = this.deps.policy.mayReadRetention(actor);
    return allowed.isErr() ? allowed : Ok(viewOf(await this.deps.retention.current()));
  }
}

async function reachOf(deps: DataRetentionDeps, asked: RetentionTerms): Promise<Result<{ readonly tickets: number; readonly discarded: number }, InvalidDataRetentionError>> {
  const valid = termsOf(asked);
  if (valid.isErr()) return valid;
  const terms = valid.unwrap();
  for (const { productId } of terms.products) if (!(await deps.products.exists(productId))) return Err(new InvalidDataRetentionError('products'));
  const { tickets: held } = await heldBack(deps);
  return Ok(await deps.expired.count(cutsOf(terms, deps.clock.now()).tickets, held));
}

/** ADR-0191 §6: how many tickets would be erased today with those periods: what is confirmed before they are saved. */
export class PreviewDataRetention {
  constructor(private readonly deps: DataRetentionDeps) {}

  async execute({ actor, ...terms }: RetentionTerms & { readonly actor: ActorRef }): Promise<Result<{ readonly tickets: number; readonly discarded: number }, InsufficientRoleError | InvalidDataRetentionError>> {
    const allowed = this.deps.policy.mayReadRetention(actor);
    return allowed.isErr() ? allowed : reachOf(this.deps, terms);
  }
}

export interface ConfigureDataRetentionCommand extends RetentionTerms {
  readonly actor: ActorRef;
  /** The one that was read: two administrators never save over each other. */
  readonly expectedVersion: number;
  /** How many tickets whoever saves it saw that it erases. */
  readonly confirmedTickets: number;
  readonly correlationId?: string | undefined;
}

/**
 * ADR-0191 §6: saves how long data is kept, which is what lets anything be deleted. What it reaches is counted again: when it is more than what was confirmed, nothing is saved,
 * because there is no way back. From then on a task deletes every day; when there is one already, it takes the new periods in its next run.
 */
export class ConfigureDataRetention {
  constructor(private readonly deps: DataRetentionDeps) {}

  async execute(command: ConfigureDataRetentionCommand): Promise<Result<DataRetentionView, InsufficientRoleError | InvalidDataRetentionError | DataRetentionReachGrewError | ConcurrencyError>> {
    const { contexts, policy, retention, scheduler, unitOfWork } = this.deps;
    const { actor, ticketMonths, auditMonths, products } = command;
    const allowed = policy.mayConfigureRetention(actor);
    if (allowed.isErr()) return allowed;
    const reach = await reachOf(this.deps, { ticketMonths, auditMonths, products });
    if (reach.isErr()) return reach;
    const { tickets } = reach.unwrap();
    if (tickets > command.confirmedTickets) return Err(new DataRetentionReachGrewError());
    const ctx = contexts.create({ actor, correlationId: command.correlationId });
    const saved = await unitOfWork.run(async (): Promise<Result<void, InvalidDataRetentionError | ConcurrencyError>> => {
      const current = await retention.current();
      if (current.version !== command.expectedVersion) return Err(new ConcurrencyError('DataRetention', current.id));
      const changed = current.configure({ ticketMonths, auditMonths, products }, tickets, ctx);
      if (changed.isErr()) return changed;
      await scheduler.schedule(retentionTaskOf(ctx.now)); // also when nothing changed: saving again starts one that had stopped
      return changed.unwrap() ? retention.save(current) : Ok(undefined);
    });
    return saved.isErr() ? saved : Ok(viewOf(await retention.current()));
  }
}
