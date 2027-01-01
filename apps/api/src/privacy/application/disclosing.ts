import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Disclosure, FileLanguage } from '../domain/data-file.js';
import type { DisclosureRefusal } from '../domain/personal-data-request.js';
import { InvalidPersonalDataRequestError, PersonalDataFileNotReadyError } from '../domain/privacy.errors.js';
import type { PersonalDataIdentityNotCheckedError, PersonalDataNotAllowedError, PersonalDataPersonNotMarkedError, PersonalDataRequestNotFoundError } from '../domain/privacy.errors.js';
import { givingUpOf, preparationOf } from './data-file-tasks.js';
import { disclosureScopeOf } from './disclosure-scope.js';
import type { DisclosureScope } from './disclosure-scope.js';
import type { ErasurePlanningDeps } from './erasure-planning.js';
import { MAX_MENTIONS } from './erasure-preview.js';
import { loadRequest } from './load-request.js';
import { changeRequest } from './personal-data-request-writing.js';
import type { RequestCommand, RequestRefusal } from './personal-data-request-writing.js';
import type { DataFileStore } from './ports/data-file.store.js';
import type { InternalText, PersonDataSources } from './ports/person-data.js';
import type { Mention } from './ports/person-tickets.js';

export interface DisclosingDeps extends ErasurePlanningDeps {
  readonly sources: PersonDataSources;
  readonly files: DataFileStore;
}

interface Query {
  readonly actor: ActorRef;
  readonly requestId: string;
}
type ReadRefusal = PersonalDataNotAllowedError | PersonalDataRequestNotFoundError | DisclosureRefusal;

/** What is marked in a request that may be read, and the name of who asked. */
async function toRead(deps: DisclosingDeps, query: Query): Promise<Result<{ readonly disclosure: Disclosure; readonly name: string | null }, ReadRefusal>> {
  const loaded = await loadRequest(deps, query);
  if (loaded.isErr()) return loaded;
  const request = loaded.unwrap();
  return request.disclosureToRead().map((disclosure) => ({ disclosure, name: request.toSnapshot().person?.name ?? null }));
}

export interface DisclosurePreview extends Pick<DisclosureScope, 'contacts' | 'tickets' | 'takenPart' | 'withheld'> {
  /** The addresses that are only in copy. */
  readonly copyAddresses: readonly string[];
  readonly mentions: readonly Mention[];
  readonly moreMentions: boolean;
  readonly extract: string;
}

/** ADR-0191 §3: what the file would tell, and where there is something that it leaves out. It changes nothing. */
export class PreviewDisclosure {
  constructor(private readonly deps: DisclosingDeps) {}

  async execute(query: Query): Promise<Result<DisclosurePreview, ReadRefusal>> {
    const found = await toRead(this.deps, query);
    if (found.isErr()) return found;
    const { disclosure, name } = found.unwrap();
    const { contacts, tickets, takenPart, mentions, withheld } = await disclosureScopeOf(this.deps, disclosure, name);
    return Ok({
      contacts,
      copyAddresses: disclosure.addresses,
      tickets,
      takenPart,
      mentions: mentions.slice(0, MAX_MENTIONS).map(({ textId, kind, ticketId, ticketNumber, writtenAt, around }) => ({ textId, kind, ticketId, ticketNumber, writtenAt, around })),
      moreMentions: mentions.length > MAX_MENTIONS,
      withheld,
      extract: disclosure.extract,
    });
  }
}

/**
 * What the team wrote among themselves about one ticket of the person, and in the internal requests born from it, whole: the officer decides what of it is told (golden rule 2).
 * Only of a ticket the person opened.
 */
export class ReadInternalTexts {
  constructor(private readonly deps: DisclosingDeps) {}

  async execute(query: Query & { readonly ticketId: string }): Promise<Result<readonly InternalText[], ReadRefusal | InvalidPersonalDataRequestError>> {
    const found = await toRead(this.deps, query);
    if (found.isErr()) return found;
    const ticketId = canonicalUuid(query.ticketId);
    const { personTickets, sources } = this.deps;
    const own = await personTickets.ownedBy(found.unwrap().disclosure.contactIds);
    if (ticketId === undefined || !own.some(({ id }) => id === ticketId)) return Err(new InvalidPersonalDataRequestError('ticketId'));
    const ids = [ticketId, ...((await personTickets.requestsFrom([ticketId])).get(ticketId) ?? [])];
    const texts = await Promise.all(ids.flatMap((id) => sources.internalTexts().map((source) => source.textsOf(id))));
    return Ok(texts.flat().sort((a, b) => (a.writtenAt?.getTime() ?? 0) - (b.writtenAt?.getTime() ?? 0)));
  }
}

/** What the officer tells of those texts, in their own words. It goes in the file as it is. */
export class WriteExtract {
  constructor(private readonly deps: DisclosingDeps) {}

  execute(command: RequestCommand & { readonly text: string }): Promise<Result<void, RequestRefusal | DisclosureRefusal | InvalidPersonalDataRequestError>> {
    return changeRequest(this.deps, command, (request, ctx) => request.writeExtract(command.text, ctx));
  }
}

/** ADR-0191 §3: the file is written in the background, with what there is then. */
export class AskDataFile {
  constructor(private readonly deps: DisclosingDeps) {}

  execute(
    command: RequestCommand & { readonly language: FileLanguage },
  ): Promise<Result<void, RequestRefusal | DisclosureRefusal | PersonalDataIdentityNotCheckedError | PersonalDataPersonNotMarkedError>> {
    return changeRequest(this.deps, command, async (request, ctx) => {
      const asked = request.askFile(command.language, ctx);
      const file = request.toSnapshot().disclosure?.file;
      if (asked.isOk() && request.hasChanges && file != null) {
        await this.deps.scheduler.schedule(preparationOf(request.id, file.id, ctx.now));
        await this.deps.scheduler.schedule(givingUpOf(request.id, file.id, ctx.now));
      }
      return asked;
    });
  }
}

export interface DataFileDownload {
  readonly filename: string;
  readonly size: number;
  readonly content: AsyncIterable<Uint8Array>;
}
const NAMES: Readonly<Record<FileLanguage, string>> = { es: 'datos-personales', en: 'personal-data' };

/** The officer takes the file, to give it to the person. It is written down before its content is opened: one that could not be read counts too. */
export class DownloadDataFile {
  constructor(private readonly deps: DisclosingDeps) {}

  async execute(command: RequestCommand): Promise<Result<DataFileDownload, RequestRefusal | DisclosureRefusal | PersonalDataFileNotReadyError>> {
    let file: { readonly id: string; readonly attempt: number; readonly size: number; readonly filename: string } | undefined;
    const taken = await changeRequest(this.deps, command, (request, ctx) =>
      request.fileToDownload(ctx).map(({ id, attempt, language, size }) => {
        file = { id, attempt: attempt ?? 0, size: size ?? 0, filename: `${NAMES[language]}-${request.number}.zip` };
      }),
    );
    if (taken.isErr()) return taken;
    const content = file === undefined ? undefined : await this.deps.files.open(file.id, file.attempt);
    return file === undefined || content === undefined ? Err(new PersonalDataFileNotReadyError()) : Ok({ filename: file.filename, size: file.size, content });
  }
}
