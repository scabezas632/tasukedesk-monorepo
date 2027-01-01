import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { PersonalDataRequest } from '../domain/personal-data-request.js';
import { deletionOf } from './data-file-tasks.js';
import type { DisclosingDeps } from './disclosing.js';
import { disclosureScopeOf } from './disclosure-scope.js';
import type { DisclosureScope } from './disclosure-scope.js';
import type { DataFileInput, DataFileWriter } from './ports/data-file-writer.js';
import type { OrganizationFacts } from './ports/organization-facts.js';
import type { PersonConversations } from './ports/person-data.js';

/** The officer may change the request meanwhile: what happened to the file is written over what they left. */
const WRITE_TRIES = 5;

export interface DataFileRunningDeps extends DisclosingDeps {
  readonly conversations: PersonConversations;
  readonly organization: OrganizationFacts;
  readonly writer: DataFileWriter;
  readonly logger: AppLogger;
}

export interface DataFileCommand {
  readonly tenantId: TenantId;
  readonly requestId: string;
  readonly fileId: string;
}

const systemOf = (tenantId: TenantId): ActorRef => ({ type: 'SYSTEM', tenantId, reason: 'personal-data-file' });
/** What a log line may say of a failure: its message could name the person. */
const nameOf = (failure: unknown): string => (failure instanceof Error ? failure.name : 'unknown');

/** Writes a change of the file, unless the request or the file are not there any more, or the change is none. Answers whether it was written. */
async function writeFile(
  deps: Pick<DataFileRunningDeps, 'requests' | 'unitOfWork' | 'contexts' | 'scheduler'>,
  { tenantId, requestId, fileId }: DataFileCommand,
  change: (request: PersonalDataRequest, ctx: DomainContext) => void,
): Promise<boolean> {
  for (let tries = 1; ; tries += 1) {
    const found = await deps.requests.findById(requestId);
    if (found.isNone()) return false;
    const request = found.unwrap();
    const ctx = deps.contexts.create({ actor: systemOf(tenantId) });
    change(request, ctx);
    if (!request.hasChanges) return false;
    const saved = await deps.unitOfWork.run(async () => {
      const written = await deps.requests.save(request);
      const file = request.toSnapshot().disclosure?.file;
      if (written.isOk() && file?.state === 'READY' && file.expiresAt !== null) await deps.scheduler.schedule(deletionOf(requestId, fileId, file.expiresAt));
      return written;
    });
    if (saved.isOk()) return true;
    if (tries >= WRITE_TRIES) throw saved.unwrapErr();
  }
}

/** Deletes the content of a file that nobody can take. A task may be delivered twice (ADR-0021): the one that is ready stays, whoever wrote it. */
async function discardUnlessReady({ files, requests }: Pick<DataFileRunningDeps, 'files' | 'requests'>, { requestId, fileId }: DataFileCommand): Promise<void> {
  const found = await requests.findById(requestId);
  const file = found.isSome() ? found.unwrap().toSnapshot().disclosure?.file : undefined;
  if (file?.id !== fileId || file.state !== 'READY') await files.delete(fileId);
}

/**
 * ADR-0191 §3: writes the file into the store and says that it is ready. Its content is under its own id, so one that stopped being wanted while it was written is deleted here,
 * and a try that left half of it is replaced by the next. It throws when it breaks, so that the scheduler tries again.
 */
export class PrepareDataFile {
  constructor(private readonly deps: DataFileRunningDeps) {}

  async execute(command: DataFileCommand & { readonly lastAttempt: boolean }): Promise<void> {
    const { files, logger } = this.deps;
    const { fileId, requestId } = command;
    const input = await this.inputOf(command);
    if (input === undefined) return discardUnlessReady(this.deps, command);
    try {
      const file = this.deps.writer.write(input);
      const size = await files.put(fileId, file.content);
      if (!(await writeFile(this.deps, command, (request, ctx) => request.fileReady(fileId, { size, counts: file.counts() }, ctx)))) await discardUnlessReady(this.deps, command);
    } catch (error) {
      if (command.lastAttempt) {
        try {
          // First what it is, and then its content: from here on no other runner can say that it is ready.
          await writeFile(this.deps, command, (request, ctx) => request.fileFailed(fileId, ctx));
          await discardUnlessReady(this.deps, command);
        } catch (failure) {
          // Why it broke is what has to be known, not that its end could not be written either: whoever gives it up later writes it.
          logger.error('data_file_end_not_written', { requestId, reason: nameOf(failure) });
        }
      }
      throw error;
    }
  }

  /** Everything the file says; `undefined` when it is not the one that is wanted any more. */
  private async inputOf({ tenantId, requestId, fileId }: DataFileCommand): Promise<DataFileInput | undefined> {
    const { contexts, conversations, organization, requests, sources } = this.deps;
    const found = await requests.findById(requestId);
    if (found.isNone()) return undefined;
    const request = found.unwrap();
    const { disclosure, person } = request.toSnapshot();
    const file = disclosure?.file ?? null;
    if (disclosure === null || file?.id !== fileId || file.state !== 'PREPARING') return undefined;
    const { contactIds } = disclosure;
    const scope = await disclosureScopeOf(this.deps, disclosure, person?.name ?? null);
    const [contacts, surveys, learning, incidents, facts, external] = await Promise.all([
      sources.of('contacts').read(contactIds),
      sources.of('satisfaction').read(contactIds),
      sources.of('knowledge').read(contactIds),
      sources.of('bulletins').read(contactIds),
      organization.factsFor(file.askedBy),
      this.externalOf(scope),
    ]);
    return {
      language: file.language,
      timeZone: facts.timeZone,
      organizationName: facts.name,
      requestNumber: request.number,
      preparedAt: contexts.create({ actor: systemOf(tenantId) }).now,
      contacts,
      addresses: scope.addresses,
      tickets: conversations.ofPerson({ contactIds, addresses: scope.addresses }),
      openFile: (id) => conversations.openFile(id),
      surveys,
      learning,
      incidents,
      extract: disclosure.extract,
      withheld: scope.withheld,
      external,
      filesKeptDays: facts.filesKeptDays,
    };
  }

  /** In how many of the tickets that the file tells each service has something. What an internal request copied there is of the ticket it was born from. */
  private async externalOf({ tickets, requests, takenPart }: DisclosureScope): Promise<DataFileInput['external']> {
    const told = new Map([...tickets, ...takenPart].map(({ id }) => [id, id]));
    for (const [id, born] of requests) for (const request of born) told.set(request, id);
    const found = await Promise.all(this.deps.external.all().map(async (source) => ({ destination: source.destination, tickets: new Set((await source.copiesOf([...told.keys()])).map(({ ticketId }) => told.get(ticketId))).size })));
    return found.filter((one) => one.tickets > 0);
  }
}

/** Its seven days are over, something took its place, or nobody said how its preparation ended and it is given up. One that may still be downloaded stays. */
export class DeleteDataFile {
  constructor(private readonly deps: Pick<DataFileRunningDeps, 'requests' | 'unitOfWork' | 'contexts' | 'scheduler' | 'files'>) {}

  async execute(command: DataFileCommand): Promise<void> {
    const { contexts, files, requests } = this.deps;
    const found = await requests.findById(command.requestId);
    const file = found.isSome() ? found.unwrap().toSnapshot().disclosure?.file : undefined;
    const state = file?.id === command.fileId ? file.state : undefined;
    if (state === 'READY' && file?.expiresAt != null && file.expiresAt > contexts.create({ actor: systemOf(command.tenantId) }).now) return;
    if (state === 'PREPARING') {
      await writeFile(this.deps, command, (request, ctx) => request.fileFailed(command.fileId, ctx));
      return discardUnlessReady(this.deps, command); // somebody may have finished it meanwhile
    }
    await files.delete(command.fileId); // first, so that what says that it is deleted is always true
    await writeFile(this.deps, command, (request, ctx) => request.fileDeleted(command.fileId, ctx));
  }
}
