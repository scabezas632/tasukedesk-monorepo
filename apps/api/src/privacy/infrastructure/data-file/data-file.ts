import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type { DataFileInput } from '../../application/ports/data-file-writer.js';
import type { DisclosedFile, DisclosedTicket } from '../../application/ports/person-data.js';
import type { DataFileCounts } from '../../domain/data-file.js';
import { attachmentName } from './attachment-name.js';
import type { FileAttachment, FileHead, FileTail, FileTicket } from './data-file-model.js';
import { WORDS } from './data-file-words.js';
import { pageOf, type DataPage } from './data-page.js';
import { withoutOthers } from './other-people.js';
import { zipStream, type ZipEntry } from './zip-stream.js';

export interface DataFile {
  /** Read once. */
  readonly content: AsyncIterable<Uint8Array>;
  /** Right once the content was read to its end. */
  counts(): DataFileCounts;
}

const iso = (at: Date | null): string | null => (at === null ? null : at.toISOString());

/** The pieces of the page and of the JSON made while the tickets go by, each one compressed: in memory, so that nothing of a person is left on a disk. */
class Spool {
  private readonly pieces: Buffer[] = [];

  add(text: string): void {
    this.pieces.push(deflateRawSync(text));
  }

  get empty(): boolean {
    return this.pieces.length === 0;
  }

  *read(separator = ''): Iterable<string> {
    for (const [index, piece] of this.pieces.entries()) yield (index === 0 ? '' : separator) + inflateRawSync(piece).toString();
  }
}

/** ADR-0191 §3: the one file for seeing and for taking away, written as it is read. */
export function dataFile(input: DataFileInput): DataFile {
  const counts = { tickets: 0, messages: 0, files: 0, withheld: input.withheld };
  return { content: zipStream(entriesOf(input, counts)), counts: () => ({ ...counts }) };
}

async function* entriesOf(input: DataFileInput, counts: { tickets: number; messages: number; files: number }): AsyncIterable<ZipEntry> {
  const { language, preparedAt: modifiedAt } = input;
  const head: FileHead = {
    version: 1,
    language,
    timeZone: input.timeZone,
    organization: input.organizationName,
    requestNumber: input.requestNumber,
    preparedAt: modifiedAt.toISOString(),
    addresses: input.addresses,
    contacts: input.contacts,
  };
  const page = pageOf(head);
  const pages: Record<DisclosedTicket['of'], Spool> = { OPENED: new Spool(), TAKEN_PART: new Spool() };
  const json = new Spool();
  const numbers = new Map<string, string>();
  const everyone = new Set<string>();

  for await (const ticket of input.tickets) {
    for (const other of ticket.others) everyone.add(other);
    numbers.set(ticket.id, ticket.number);
    const told = yield* ticketEntries(input, ticket, counts);
    pages[ticket.of].add(page.ticket(told));
    json.add(JSON.stringify(told));
    counts.tickets += 1;
    counts.messages += told.messages.length;
  }

  const tail = tailOf(input, numbers, withoutOthers([...everyone], language, ownOf(input)));
  yield { name: 'index.html', content: pageContent(page, head, pages, tail), modifiedAt };
  yield { name: language === 'es' ? 'datos.json' : 'data.json', content: jsonContent(head, json, tail), modifiedAt };
}

const ownOf = ({ contacts, addresses }: DataFileInput): string[] => [...contacts.flatMap(({ name, email }) => [name, email]), ...addresses];

/** Yields the attachments of a ticket and answers what is said of it, which depends on which of them could be opened. */
async function* ticketEntries(input: DataFileInput, ticket: DisclosedTicket, counts: { files: number }): AsyncGenerator<ZipEntry, FileTicket> {
  const clean = withoutOthers(ticket.others, input.language, ownOf(input));
  const may = (text: string | null): string | null => (text === null ? null : clean(text));
  const folder = `${input.language === 'es' ? 'archivos' : 'files'}/${clean(ticket.number).replace(/[^\p{L}\p{N}_-]/gu, '_')}`;
  const written = new Map<string, FileAttachment>();
  let position = 0;

  async function* attach(files: readonly DisclosedFile[]): AsyncGenerator<ZipEntry, FileAttachment[]> {
    const said: FileAttachment[] = [];
    for (const file of files) {
      let one = written.get(file.id);
      if (one === undefined) {
        const name = may(file.name);
        const content = file.state === 'INCLUDED' ? await input.openFile(file.id) : undefined;
        position += 1;
        // Cleaned again: removing a character may have joined a name.
        const path = content === undefined ? null : `${folder}/${clean(attachmentName(position, name ?? '', WORDS[input.language].file))}`;
        one = { name, size: file.size, state: file.state === 'INCLUDED' && content === undefined ? 'MISSING' : file.state, path };
        if (content !== undefined && path !== null) {
          yield { name: path, content, modifiedAt: input.preparedAt };
          counts.files += 1;
        }
        written.set(file.id, one);
      }
      said.push(one);
    }
    return said;
  }

  const fields: FileTicket['fields'][number][] = [];
  for (const field of ticket.fields) fields.push({ label: clean(field.label), text: clean(field.text), files: yield* attach(field.files) });
  const messages: FileTicket['messages'][number][] = [];
  for (const message of ticket.messages) {
    messages.push({ writtenAt: message.writtenAt.toISOString(), author: message.author, text: clean(message.text), files: yield* attach(message.files) });
  }
  const { context } = ticket;
  return {
    number: clean(ticket.number),
    of: ticket.of,
    productName: may(ticket.productName),
    topicName: may(ticket.topicName),
    subject: may(ticket.subject),
    openedAt: ticket.openedAt.toISOString(),
    solvedAt: iso(ticket.solvedAt),
    context: context === null ? null : {
      pageUrl: may(context.pageUrl), pageTitle: may(context.pageTitle), browser: may(context.browser),
      system: may(context.system), screen: may(context.screen), language: may(context.language),
    },
    fields,
    messages,
  };
}

/** `clean` takes out the other people of every ticket: what is said here is of none in particular. */
function tailOf(input: DataFileInput, numbers: ReadonlyMap<string, string>, clean: (text: string) => string): FileTail {
  const may = (text: string | null): string | null => (text === null ? null : clean(text));
  const { readings, exams, progress, certificates } = input.learning;
  const titled = <T extends { readonly title: string | null }>(items: readonly T[]): T[] => items.map((item) => ({ ...item, title: may(item.title) }));
  return {
    surveys: input.surveys.map((survey) => ({
      ticketNumber: numbers.get(survey.ticketId) ?? null,
      sentAt: survey.sentAt.toISOString(),
      answeredAt: iso(survey.answeredAt),
      rating: may(survey.rating),
      reasons: survey.reasons.map(clean),
      comment: may(survey.comment),
    })),
    learning: { readings: titled(readings), exams: titled(exams), progress: titled(progress), certificates },
    incidents: input.incidents.map((incident) => ({ title: may(incident.title), at: incident.at.toISOString() })),
    internalTexts: { extract: input.extract === '' ? null : clean(input.extract), notIncluded: input.withheld },
    externalServices: input.external,
    retention: { filesKeptDays: input.filesKeptDays },
  };
}

function* pageContent(page: DataPage, head: FileHead, pages: Record<DisclosedTicket['of'], Spool>, tail: FileTail): Iterable<string> {
  yield page.start(head);
  for (const kind of ['OPENED', 'TAKEN_PART'] as const) {
    yield page.heading(kind);
    if (pages[kind].empty) yield page.none(kind);
    else yield* pages[kind].read();
  }
  yield page.end(tail);
}

function* jsonContent(head: FileHead, tickets: Spool, tail: FileTail): Iterable<string> {
  yield `${JSON.stringify(head).slice(0, -1)},"tickets":[\n`;
  yield* tickets.read(',\n');
  yield `\n],${JSON.stringify(tail).slice(1)}\n`;
}
