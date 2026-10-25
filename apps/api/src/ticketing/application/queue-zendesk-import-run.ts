import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ZendeskImportRun } from '../domain/zendesk-import-run.js';
import type { ZendeskImportRunStart } from '../domain/zendesk-import-run.js';
import type { ZendeskImportRunRepository } from '../domain/zendesk-import-run.repository.js';
import { ZendeskImportRunAlreadyActiveError } from '../domain/zendesk-import.errors.js';
import { zendeskImportCleanupTaskOf, zendeskImportSweepTaskOf } from './zendesk-import-housekeeping.js';
import type { InvalidZendeskImportRunError } from '../domain/zendesk-import.errors.js';

export interface QueueZendeskImportRunCommand {
  /** The `SYSTEM` actor with reason `import` of the organization (the `import zendesk` command). The panel's start adds its own policy (ADR-0079 §1). */
  readonly actor: Extract<ActorRef, { readonly type: 'SYSTEM' }>;
  readonly dryRun: boolean;
  readonly includeClosed: boolean;
  readonly start: ZendeskImportRunStart;
  /** `--created-since` (or the cutoff the state file kept): only tickets created at or after it. Absent: none. */
  readonly createdSince?: Date;
  readonly correlationId: string;
}

export type QueueZendeskImportRunError = InvalidZendeskImportRunError | ZendeskImportRunAlreadyActiveError | ConcurrencyError;

/**
 * Queues a run of the Zendesk import engine (ADR-0079 §4) for the organization of the actor. It schedules no batch: the `import zendesk` command drives the
 * run in the foreground itself, so the API's scheduler never takes it. It does schedule the organization's sweep (which ends the run as `ABANDONED` if the
 * command dies and it stops progressing) and the cleanup of old items, in the same unit of work. An organization has at most one run queued or running: the check here gives the
 * answer early, and the repository's unique index settles a race.
 */
export class QueueZendeskImportRun {
  constructor(
    private readonly runs: ZendeskImportRunRepository,
    private readonly scheduler: Scheduler,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: QueueZendeskImportRunCommand): Promise<Result<{ readonly runId: string }, QueueZendeskImportRunError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    if ((await this.runs.findActive()).isSome()) return Err(new ZendeskImportRunAlreadyActiveError());
    const queued = ZendeskImportRun.queue(
      { dryRun: command.dryRun, includeClosed: command.includeClosed, start: command.start, ...(command.createdSince === undefined ? {} : { createdSince: command.createdSince }) },
      ctx,
    );
    if (queued.isErr()) return Err(queued.unwrapErr());
    const run = queued.unwrap();
    const saved = await this.unitOfWork.run(async () => {
      const written = await this.runs.save(run);
      if (written.isErr()) return written;
      await this.scheduler.schedule(zendeskImportSweepTaskOf(run.id, ctx.now));
      await this.scheduler.schedule(zendeskImportCleanupTaskOf(ctx.now));
      return written;
    });
    return saved.isErr() ? Err(saved.unwrapErr()) : Ok({ runId: run.id });
  }
}
