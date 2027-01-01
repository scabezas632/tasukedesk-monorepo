import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { MAX_FILE_ATTEMPTS } from '../domain/data-file.js';
import type { DataFile } from '../domain/data-file.js';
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

/** The number of the content that whoever begins now has for themselves. Not the one of the run of the task: a shutdown gives it back while its handler may still be writing. */
async function begin({ requests, unitOfWork }: Pick<DataFileRunningDeps, 'requests' | 'unitOfWork'>, { requestId, fileId }: DataFileCommand): Promise<number | undefined> {
  for (let tries = 1; ; tries += 1) {
    const found = await requests.findById(requestId);
    const request = found.isSome() ? found.unwrap() : undefined;
    const attempt = request?.fileAttempted(fileId);
    if (request === undefined || attempt === undefined) return undefined;
    const saved = await unitOfWork.run(() => requests.save(request));
    if (saved.isOk()) return attempt;
    if (tries >= WRITE_TRIES) throw saved.unwrapErr();
  }
}

/** Each of them has a content of its own in the store. */
const ATTEMPTS = Array.from({ length: MAX_FILE_ATTEMPTS }, (_, begun) => begun + 1);

/** The file of a command, while it is the one of its request. */
async function fileOf({ requests }: Pick<DataFileRunningDeps, 'requests'>, { requestId, fileId }: DataFileCommand): Promise<DataFile | undefined> {
  const found = await requests.findById(requestId);
  const file = found.isSome() ? found.unwrap().toSnapshot().disclosure?.file : undefined;
  return file?.id === fileId ? file : undefined;
}

/** Deletes what the tries of a file left, never the one that may be downloaded. While it is being prepared, another runner may be about to say that its own is ready: only `own` goes. */
async function discard(deps: Pick<DataFileRunningDeps, 'files' | 'requests'>, command: DataFileCommand, own?: number): Promise<void> {
  const file = await fileOf(deps, command);
  const gone = file?.state === 'PREPARING' ? ATTEMPTS.filter((attempt) => attempt === own) : ATTEMPTS.filter((attempt) => file?.state !== 'READY' || attempt !== file.attempt);
  for (const attempt of gone) await deps.files.delete(command.fileId, attempt);
}

/**
 * ADR-0191 §3: writes the file into the store and says that it is ready. A task may be delivered twice (ADR-0021), even while another runner still writes: each one writes a
 * content of its own, and the file is the one of who ends first. It throws when it breaks, so that the scheduler tries again.
 */
export class PrepareDataFile {
  constructor(private readonly deps: DataFileRunningDeps) {}

  async execute(command: DataFileCommand & { readonly lastAttempt: boolean }): Promise<void> {
    const { files, logger } = this.deps;
    const { fileId, requestId } = command;
    let attempt: number | undefined;
    try {
      attempt = await begin(this.deps, command);
      const input = attempt === undefined ? undefined : await this.inputOf(command);
      if (attempt === undefined || input === undefined) return await discard(this.deps, command);
      const own = attempt;
      const file = this.deps.writer.write(input);
      const size = await files.put(fileId, own, file.content);
      if (!(await writeFile(this.deps, command, (request, ctx) => request.fileReady(fileId, { attempt: own, size, counts: file.counts() }, ctx)))) await discard(this.deps, command);
    } catch (error) {
      try {
        if (command.lastAttempt) await writeFile(this.deps, command, (request, ctx) => request.fileFailed(fileId, ctx));
        await discard(this.deps, command, attempt);
      } catch (failure) {
        // Why it broke is what has to be known, not that its end could not be written either: whoever gives it up later writes it.
        logger.error('data_file_end_not_written', { requestId, reason: nameOf(failure) });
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
    const file = await fileOf(this.deps, command);
    const { now } = this.deps.contexts.create({ actor: systemOf(command.tenantId) });
    if (file?.state === 'READY' && file.expiresAt !== null && file.expiresAt <= now) {
      for (const attempt of ATTEMPTS) await this.deps.files.delete(command.fileId, attempt); // first, so that what says that it is deleted is always true
      await writeFile(this.deps, command, (request, ctx) => request.fileDeleted(command.fileId, ctx));
      return;
    }
    if (file?.state === 'PREPARING') await writeFile(this.deps, command, (request, ctx) => request.fileFailed(command.fileId, ctx));
    await discard(this.deps, command); // another runner may have ended it meanwhile
  }
}
