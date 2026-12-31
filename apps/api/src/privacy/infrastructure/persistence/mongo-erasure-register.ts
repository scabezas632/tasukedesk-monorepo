import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { AttachmentContentKey, AttachmentStore } from '../../../ticketing/application/ports/attachment.store.js';
import type { ErasedRecords } from '../../../ticketing/application/ports/erased-records.js';
import type { ErasureNote, ErasureRegister, RegisteredErasure } from '../../application/ports/erasure-register.js';
import type { ErasureRegisterDoc } from './erasure-register.schema.js';

const LISTS = ['contactIds', 'erased', 'inCopy', 'kept', 'texts', 'imports', 'mails', 'addresses'] as const;
type List = (typeof LISTS)[number];
const OF_IDS: ReadonlySet<List> = new Set(['contactIds', 'erased', 'inCopy', 'kept', 'texts']);

const uuids = z.array(z.uuid());
const prints = z.array(z.string());
const entrySchema = z.strictObject({
  requestId: z.uuid(), at: z.iso.datetime(), contactIds: uuids, erased: uuids, inCopy: uuids, kept: uuids, texts: uuids, imports: prints, mails: prints, addresses: prints,
});
type Entry = z.infer<typeof entrySchema>;
const fileSchema = z.strictObject({ version: z.literal(1), erasures: z.array(entrySchema) });

/** 132 bits: enough to tell one from another, and it says nothing to whoever reads it. */
const print = (text: string): string => createHash('sha256').update(text).digest('base64url').slice(0, 22);
/** Of one erasure only: the same address in two of them does not look the same. */
const printOfAddress = (requestId: string, address: string): string => print(`${requestId}:${address}`);

/** Where the file of an organization is, in the store of the attachments: an id of its own, because organizations may share a database and GridFS keeps their files together. */
export function registerFileKeyOf(tenantId: TenantId): AttachmentContentKey {
  const hash = createHash('sha256').update(`erasure-register:${tenantId}`).digest('hex');
  return { tenantId, attachmentId: `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}` };
}

/** One entry for each erasure, with everything that any of them says of it, in an order that does not depend on theirs. */
function merged(entries: readonly Entry[]): Entry[] {
  const found = new Map<string, Entry>();
  for (const entry of entries) {
    const known = found.get(entry.requestId) ?? entry;
    const lists = Object.fromEntries(LISTS.map((list) => [list, [...new Set([...known[list], ...entry[list]])].sort()])) as Pick<Entry, List>;
    found.set(entry.requestId, { requestId: entry.requestId, at: known.at < entry.at ? known.at : entry.at, ...lists });
  }
  return [...found.values()].sort((a, b) => a.at.localeCompare(b.at) || a.requestId.localeCompare(b.requestId));
}
const same = (one: readonly Entry[], other: readonly Entry[]): boolean => JSON.stringify(one) === JSON.stringify(other);
/** Whether those entries already say everything the others do. */
const covers = (entries: readonly Entry[], others: readonly Entry[]): boolean => same(merged(entries), merged([...entries, ...others]));
/** The erasures of the first that the others do not have whole. */
const lacking = (entries: readonly Entry[], others: readonly Entry[]): number => entries.filter((entry) => !covers(others, [entry])).length;

const WRITE_TRIES = 5;

export interface ErasureRegisterStatus {
  readonly erasures: number;
  /** The file has them and this database does not: a backup brought the people back. */
  readonly toReapply: number;
  /** This database has them and the file does not: a backup of it would lose them. */
  readonly notCopied: number;
}

/**
 * Implements the register of erasures (ADR-0191 §8) over a collection and a file in the store of the attachments. The collection says what was erased in THIS database, and the file
 * everything that ever was: what the file has and the collection lacks is what a restored backup brought back.
 */
export class MongoErasureRegister implements ErasureRegister, ErasedRecords {
  constructor(
    private readonly rows: TenantScopedCollection<ErasureRegisterDoc>,
    private readonly files: Pick<AttachmentStore, 'put' | 'open'>,
  ) {}

  async note({ requestId, at, contactIds, erased, inCopy, kept, texts, addresses, traces }: ErasureNote): Promise<void> {
    await this.addRow({
      requestId, at: at.toISOString(), contactIds: [...contactIds], erased: [...erased], inCopy: [...inCopy], kept: [...kept], texts: [...texts],
      imports: [...traces.imports], mails: traces.mails.map(print), addresses: addresses.map((address) => printOfAddress(requestId, address)),
    });
    await this.copyOut();
  }

  async all(): Promise<readonly RegisteredErasure[]> {
    return (await this.everything()).map(({ requestId, at, contactIds, erased, inCopy, kept, texts, addresses }) => {
      const theirs = new Set(addresses);
      return { requestId, at: new Date(at), contactIds, erased, inCopy, kept, texts, isTheirs: (address) => theirs.has(printOfAddress(requestId, address)) };
    });
  }

  async reapplied(requestId: string): Promise<void> {
    const entry = (await this.everything()).find((one) => one.requestId === requestId);
    if (entry !== undefined) await this.addRow(entry);
  }

  async hasImport(externalId: string): Promise<boolean> {
    return (await this.rows.driver.countDocuments({ imports: externalId })) > 0;
  }

  async hasEmail(messageId: string): Promise<boolean> {
    return (await this.rows.driver.countDocuments({ mails: print(messageId) })) > 0;
  }

  async status(): Promise<ErasureRegisterStatus> {
    const [file, rows] = [await this.readFile(), await this.readRows()];
    return { erasures: merged([...file, ...rows]).length, toReapply: lacking(file, rows), notCopied: lacking(rows, file) };
  }

  /**
   * Adds to the file what the database has. Two erasures may write it at the same time: whoever writes looks at the database again afterwards, so that the last one to write is never
   * without what the other had already written down.
   */
  copyOut(): Promise<void> {
    return this.addToFile([]);
  }

  /** Of a change of store (ADR-0072 §4): what the file of the previous one has. */
  async copyFrom(previous: MongoErasureRegister): Promise<void> {
    await this.addToFile(await previous.readFile());
  }

  async missingFrom(previous: MongoErasureRegister): Promise<number> {
    return lacking(await previous.readFile(), await this.readFile());
  }

  private async addToFile(more: readonly Entry[]): Promise<void> {
    for (let tries = 0; tries < WRITE_TRIES; tries += 1) {
      const file = await this.readFile();
      const everything = merged([...file, ...more, ...(await this.readRows())]);
      if (!same(everything, merged(file))) await this.writeFile(everything);
      if (covers(everything, await this.readRows())) return;
    }
    throw new Error('The register of erasures changed every time it was copied');
  }

  private async everything(): Promise<Entry[]> {
    return merged([...(await this.readFile()), ...(await this.readRows())]);
  }

  private async addRow({ requestId, at, ...entry }: Entry): Promise<void> {
    const added = Object.fromEntries(LISTS.map((list) => [list, { $each: OF_IDS.has(list) ? entry[list].map(toBinary) : entry[list] }]));
    await this.rows.updateOne({ _id: toBinary(requestId) }, { $setOnInsert: { at: new Date(at) }, $addToSet: added }, { upsert: true });
  }

  private async readRows(): Promise<Entry[]> {
    const rows = await this.rows.driver.find({});
    return rows.map((row) => ({
      requestId: fromBinary(row._id), at: row.at.toISOString(), contactIds: row.contactIds.map(fromBinary), erased: row.erased.map(fromBinary), inCopy: row.inCopy.map(fromBinary),
      kept: row.kept.map(fromBinary), texts: row.texts.map(fromBinary), imports: row.imports, mails: row.mails, addresses: row.addresses,
    }));
  }

  /** Nothing before the first erasure. One it cannot read is never taken for an empty one: writing over it would forget them all. */
  private async readFile(): Promise<Entry[]> {
    const found = await this.files.open(registerFileKeyOf(this.rows.tenantId()));
    if (found.isNone()) return [];
    const chunks: Uint8Array[] = [];
    for await (const chunk of found.unwrap()) chunks.push(chunk);
    let content: unknown;
    try {
      content = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      content = undefined;
    }
    const parsed = fileSchema.safeParse(content);
    if (!parsed.success) throw new Error('The register of erasures cannot be read');
    return parsed.data.erasures;
  }

  private async writeFile(erasures: readonly Entry[]): Promise<void> {
    await this.files.put(registerFileKeyOf(this.rows.tenantId()), [Buffer.from(JSON.stringify({ version: 1, erasures }))], { contentType: 'application/json' });
  }
}
