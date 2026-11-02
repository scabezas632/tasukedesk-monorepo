import { createHash } from 'node:crypto';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { AttachmentState } from '../domain/attachment.js';
import { MEDIA_TYPE_OF } from '../domain/attachment-type.js';
import type { AttachmentType } from '../domain/attachment-type.js';
import type { AttachmentContentKey, AttachmentStore, StoredAttachmentContent } from './ports/attachment.store.js';

/**
 * The states whose content is copied (ADR-0072 §4 step 2): an allow-list, so a row being deleted (`DELETING`) and any state added later (the expiry's
 * `EXPIRING` and `EXPIRED`) are skipped by construction. A pending upload is copied too: it may still be linked.
 */
export const COPYABLE_ATTACHMENT_STATES: readonly AttachmentState[] = Object.freeze([AttachmentState.PENDING, AttachmentState.LINKED]);

/**
 * What the walk asks of the source: the copyable rows and the ones the expiry claimed (`EXPIRING`). A claim either ends in `EXPIRED` or is given back to `LINKED`
 * (ADR-0072 §10), so a claimed row is not copied but not passed over either: the checkpoint stays before it.
 */
const WALKED_ATTACHMENT_STATES: readonly AttachmentState[] = Object.freeze([...COPYABLE_ATTACHMENT_STATES, AttachmentState.EXPIRING]);

/** What the copy needs of an `attachments` row: never its file name (golden rule 7). */
export interface CopyableAttachment {
  readonly attachmentId: string;
  readonly type: string;
  readonly size: number;
  readonly sha256: string;
  /** The expiry claimed it (`EXPIRING`): it has no copy to make now, and may come back. */
  readonly claimed?: true;
}

/** The two stores a copy goes between, as `attachmentStoreIdentity` names them (never a credential): what a checkpoint belongs to. */
export interface StorePair {
  readonly previous: string;
  readonly current: string;
}

/** The `attachments` rows of every organization. */
export interface AttachmentCopySource {
  /** Every organization, in a stable order. */
  organizations(): Promise<readonly TenantId[]>;
  /** Up to `limit` rows of `tenantId` in one of `states`, in `_id` order, after `after` (exclusive; `undefined`, from the first). */
  rowsAfter(tenantId: TenantId, after: string | undefined, states: readonly string[], limit: number): Promise<readonly CopyableAttachment[]>;
  /** The state of the row `attachmentId` of `tenantId` now (`undefined`, the row is gone). */
  stateOf(tenantId: TenantId, attachmentId: string): Promise<string | undefined>;
}

/** The last attachment a copy between `pair` went past, per organization: where a rerun resumes. */
export interface AttachmentCopyCheckpoints {
  lastCopied(tenantId: TenantId, pair: StorePair): Promise<string | undefined>;
  advance(tenantId: TenantId, pair: StorePair, attachmentId: string): Promise<void>;
}

/** Constant event lines with ids, counts and bytes only. */
export interface AttachmentCopyLog {
  log(line: string): void;
  warn(line: string): void;
}

export interface OrganizationCopyCounts {
  readonly tenantId: TenantId;
  /** Written into the current store and measured with the SHA-256 of its row. */
  readonly copied: number;
  /** Already in the current one measuring the SHA-256 of its row (a run before copied it, it was uploaded after the change, or copied by hand): not written again. */
  readonly alreadyPresent: number;
  /** In neither store. */
  readonly missing: number;
  /** Written, but measured with another SHA-256 than its row's: not counted as copied. */
  readonly mismatched: number;
  /** Claimed by the expiry: not copied now, and looked at again by the next run, since its claim may be given back. */
  readonly claimed: number;
  /** The bytes copied. */
  readonly bytes: number;
  readonly missingIds: readonly string[];
  readonly mismatchedIds: readonly string[];
  readonly claimedIds: readonly string[];
}

export interface CopyReport {
  readonly organizations: readonly OrganizationCopyCounts[];
  readonly total: Omit<OrganizationCopyCounts, 'tenantId' | 'missingIds' | 'mismatchedIds' | 'claimedIds'>;
  /** Nothing missing, mismatched nor claimed in this run. */
  readonly complete: boolean;
}

export interface OrganizationVerifyCounts {
  readonly tenantId: TenantId;
  /** In the current store, measuring the SHA-256 of its row. */
  readonly present: number;
  readonly missing: number;
  /** In the current store with another content. */
  readonly mismatched: number;
  /** Claimed by the expiry: if the claim is given back, the row needs its bytes in the current store. */
  readonly claimed: number;
  /** The bytes present. */
  readonly bytes: number;
  readonly missingIds: readonly string[];
  readonly mismatchedIds: readonly string[];
  readonly claimedIds: readonly string[];
}

export interface VerifyReport {
  readonly organizations: readonly OrganizationVerifyCounts[];
  readonly total: Omit<OrganizationVerifyCounts, 'tenantId' | 'missingIds' | 'mismatchedIds' | 'claimedIds'>;
  /** Every copyable attachment is in the current store with its content and no claim is open: the transition can close. */
  readonly complete: boolean;
}

export interface AttachmentStoreCopyDeps {
  readonly previous: AttachmentStore;
  readonly current: AttachmentStore;
  readonly source: AttachmentCopySource;
  readonly checkpoints: AttachmentCopyCheckpoints;
  readonly pair: StorePair;
  readonly log: AttachmentCopyLog;
  /** Rows read per query (default 100). */
  readonly batchSize?: number;
}

const DEFAULT_BATCH_SIZE = 100;

/** Reads `content` to its end, measuring it. */
async function measure(content: AsyncIterable<Uint8Array>): Promise<{ readonly size: number; readonly sha256: string }> {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of content) {
    hash.update(chunk);
    size += chunk.length;
  }
  return { size, sha256: hash.digest('hex') };
}

/**
 * Closes a stream that will not be read (a store's response body would otherwise hold its socket). A Node stream is destroyed: `return()` on the iterator of
 * a stream never read ends the generator without running its cleanup, so it would leave the stream open.
 */
async function release(content: AsyncIterable<Uint8Array>): Promise<void> {
  const destroy = (content as { destroy?: unknown }).destroy;
  if (typeof destroy === 'function') destroy.call(content);
  else await content[Symbol.asyncIterator]().return?.();
}

const mediaTypeOf = (type: string): string => MEDIA_TYPE_OF[type as AttachmentType] ?? 'application/octet-stream';

/**
 * `attachments copy-store` (ADR-0072 §4 step 2): copies the content of every pending and linked attachment, of every quick reply's own file (ADR-0080 §7) and
 * of every product signature's file that still has its bytes (ADR-0087 §5, attached or detached; one its retention purged is skipped, and a claim waits), from the
 * previous store to the current one, organization by organization and in `_id` order, and `--verify` counts what the current store still lacks.
 *
 * - A copy is checked with the SHA-256 the current store measured while it wrote, against the row's: a mismatch is not counted as copied and is reported by
 *   id. So is an attachment in neither store, and one the current store holds with another content when the previous one has nothing to replace it with.
 * - A row whose copy already measures its SHA-256 is counted as already present and not written again, so a rerun over rows it walked before (a checkpoint held
 *   by a claim, or lost) counts neither a copy nor a byte twice. A copy that does not measure it is written again from the previous store.
 * - Idempotent and resumable: after each row it records the row as the checkpoint of its organization and of the pair of
 *   stores, and a rerun starts after it. A failure of a store (it throws) stops the run before the checkpoint moves, so the rerun tries that row again. A
 *   missing or mismatched row is a fact about the data, not a failure of the run: the checkpoint moves past it (a rerun would find the same), and `verify`,
 *   which ignores the checkpoint and measures what the current store holds, keeps reporting it until it is fixed.
 * - A copy whose row left the copyable states (or was removed) while it was written is withdrawn from the current store and not counted: deleted content
 *   never comes back. A withdraw the store fails is counted with the mismatches (by id, `attachment_copy_withdraw_failed`): the run is not complete, and
 *   the copy goes on.
 * - A row the expiry claimed (`EXPIRING`) is not copied, and the checkpoint stops moving at it, also when the claim came while its copy was written: a claim given
 *   back leaves a `LINKED` row that a checkpoint already past it would never copy. The rerun walks from there again and finds it copyable or gone. The
 *   run is not complete while a claim is open, and neither is `verify`: a transition closed over one would leave a row given back without its bytes.
 */
export class AttachmentStoreCopy {
  private readonly batchSize: number;

  constructor(private readonly deps: AttachmentStoreCopyDeps) {
    this.batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;
  }

  async copy(): Promise<CopyReport> {
    const organizations: OrganizationCopyCounts[] = [];
    for (const tenantId of await this.deps.source.organizations()) organizations.push(await this.copyOrganization(tenantId));
    const total = {
      copied: sum(organizations, 'copied'),
      alreadyPresent: sum(organizations, 'alreadyPresent'),
      missing: sum(organizations, 'missing'),
      mismatched: sum(organizations, 'mismatched'),
      claimed: sum(organizations, 'claimed'),
      bytes: sum(organizations, 'bytes'),
    };
    const complete = total.missing === 0 && total.mismatched === 0 && total.claimed === 0;
    const line = `attachments_copy_finished organizations=${organizations.length} copied=${total.copied} alreadyPresent=${total.alreadyPresent} missing=${total.missing} mismatched=${total.mismatched} claimed=${total.claimed} bytes=${total.bytes}`;
    if (complete) this.deps.log.log(line);
    else this.deps.log.warn(line);
    return { organizations, total, complete };
  }

  async verify(): Promise<VerifyReport> {
    const organizations: OrganizationVerifyCounts[] = [];
    for (const tenantId of await this.deps.source.organizations()) organizations.push(await this.verifyOrganization(tenantId));
    const total = { present: sum(organizations, 'present'), missing: sum(organizations, 'missing'), mismatched: sum(organizations, 'mismatched'), claimed: sum(organizations, 'claimed'), bytes: sum(organizations, 'bytes') };
    const complete = total.missing === 0 && total.mismatched === 0 && total.claimed === 0;
    const line = `attachments_verify_finished organizations=${organizations.length} present=${total.present} missing=${total.missing} mismatched=${total.mismatched} claimed=${total.claimed} bytes=${total.bytes}`;
    if (complete) this.deps.log.log(line);
    else this.deps.log.warn(line);
    return { organizations, total, complete };
  }

  private async copyOrganization(tenantId: TenantId): Promise<OrganizationCopyCounts> {
    const { previous, checkpoints, pair, log } = this.deps;
    const counts = { copied: 0, alreadyPresent: 0, missing: 0, mismatched: 0, claimed: 0, bytes: 0 };
    const missingIds: string[] = [];
    const mismatchedIds: string[] = [];
    const claimedIds: string[] = [];
    /** Once a claim is open the checkpoint stays where it is, for the rerun to find the row again. */
    let held = false;
    const hold = (attachmentId: string): void => {
      held = true;
      counts.claimed += 1;
      claimedIds.push(attachmentId);
      log.log(`attachment_copy_claimed tenant=${tenantId} attachment=${attachmentId}`);
    };
    const resumedAfter = await checkpoints.lastCopied(tenantId, pair);
    if (resumedAfter !== undefined) log.log(`attachments_copy_resumed tenant=${tenantId} after=${resumedAfter}`);
    for await (const row of this.rowsOf(tenantId, resumedAfter)) {
      if (row.claimed === true) {
        hold(row.attachmentId);
        continue;
      }
      const key: AttachmentContentKey = { tenantId, attachmentId: row.attachmentId };
      const target = await this.targetCopyOf(key, row.sha256);
      if (target === 'SAME') {
        counts.alreadyPresent += 1;
        if (!held) await checkpoints.advance(tenantId, pair, row.attachmentId);
        continue;
      }
      const content = await previous.open(key);
      if (content.isSome()) {
        const stored = await this.put(key, content.unwrap(), row.type);
        const state = await this.deps.source.stateOf(key.tenantId, key.attachmentId);
        if (state === undefined || !(COPYABLE_ATTACHMENT_STATES as readonly string[]).includes(state)) {
          // The pending purge and the expiry claim the row (DELETING, EXPIRING) or remove it before they delete its content from both stores, so a delete
          // that ran while this put wrote has missed the bytes just written: withdraw them. A delete that claims the row after this check deletes them itself.
          if (await this.withdraw(key)) log.log(`attachment_copy_withdrawn tenant=${tenantId} attachment=${row.attachmentId}`);
          else {
            // Bytes nobody points to stay in the current store, and the row is no longer copyable (a rerun would not list it): reported by id, with the
            // mismatches, so the run is not complete and an operator removes them; the copy goes on with the next row.
            counts.mismatched += 1;
            mismatchedIds.push(row.attachmentId);
            log.warn(`attachment_copy_withdraw_failed tenant=${tenantId} attachment=${row.attachmentId}`);
          }
          if (state === AttachmentState.EXPIRING) hold(row.attachmentId);
        } else if (stored.sha256 === row.sha256) {
          counts.copied += 1;
          counts.bytes += stored.size;
        } else {
          counts.mismatched += 1;
          mismatchedIds.push(row.attachmentId);
          log.warn(`attachment_copy_mismatch tenant=${tenantId} attachment=${row.attachmentId} bytes=${stored.size}`);
        }
      } else if (target === 'DIFFERENT') {
        counts.mismatched += 1;
        mismatchedIds.push(row.attachmentId);
        log.warn(`attachment_copy_mismatch tenant=${tenantId} attachment=${row.attachmentId}`);
      } else {
        counts.missing += 1;
        missingIds.push(row.attachmentId);
        log.warn(`attachment_copy_missing tenant=${tenantId} attachment=${row.attachmentId}`);
      }
      if (!held) await checkpoints.advance(tenantId, pair, row.attachmentId);
    }
    log.log(`attachments_copy_organization tenant=${tenantId} copied=${counts.copied} alreadyPresent=${counts.alreadyPresent} missing=${counts.missing} mismatched=${counts.mismatched} claimed=${counts.claimed} bytes=${counts.bytes}`);
    return { tenantId, ...counts, missingIds, mismatchedIds, claimedIds };
  }

  /** What the current store holds of a row, measured against its SHA-256 (ADR-0072 §4): only the measure proves a copy needs no writing. */
  private async targetCopyOf(key: AttachmentContentKey, sha256: string): Promise<'ABSENT' | 'SAME' | 'DIFFERENT'> {
    const copy = await this.deps.current.open(key);
    if (copy.isNone()) return 'ABSENT';
    return (await measure(copy.unwrap())).sha256 === sha256 ? 'SAME' : 'DIFFERENT';
  }

  /** Deletes a copy that must not stay; false when the store failed (its error is not logged: a store's message may carry a key or a host). */
  private async withdraw(key: AttachmentContentKey): Promise<boolean> {
    try {
      await this.deps.current.delete(key);
      return true;
    } catch {
      return false;
    }
  }

  private async verifyOrganization(tenantId: TenantId): Promise<OrganizationVerifyCounts> {
    const { current, log } = this.deps;
    const counts = { present: 0, missing: 0, mismatched: 0, claimed: 0, bytes: 0 };
    const missingIds: string[] = [];
    const mismatchedIds: string[] = [];
    const claimedIds: string[] = [];
    for await (const row of this.rowsOf(tenantId, undefined)) {
      if (row.claimed === true) {
        counts.claimed += 1;
        claimedIds.push(row.attachmentId);
        log.log(`attachment_verify_claimed tenant=${tenantId} attachment=${row.attachmentId}`);
        continue;
      }
      const content = await current.open({ tenantId, attachmentId: row.attachmentId });
      if (content.isNone()) {
        counts.missing += 1;
        missingIds.push(row.attachmentId);
        log.warn(`attachment_verify_missing tenant=${tenantId} attachment=${row.attachmentId}`);
        continue;
      }
      const measured = await measure(content.unwrap());
      if (measured.sha256 === row.sha256) {
        counts.present += 1;
        counts.bytes += measured.size;
      } else {
        counts.mismatched += 1;
        mismatchedIds.push(row.attachmentId);
        log.warn(`attachment_verify_mismatch tenant=${tenantId} attachment=${row.attachmentId} bytes=${measured.size}`);
      }
    }
    log.log(`attachments_verify_organization tenant=${tenantId} present=${counts.present} missing=${counts.missing} mismatched=${counts.mismatched} claimed=${counts.claimed} bytes=${counts.bytes}`);
    return { tenantId, ...counts, missingIds, mismatchedIds, claimedIds };
  }

  /** Writes `content` into the current store, releasing it when the store fails before reading it to its end. */
  private async put(key: AttachmentContentKey, content: AsyncIterable<Uint8Array>, type: string): Promise<StoredAttachmentContent> {
    try {
      return await this.deps.current.put(key, content, { contentType: mediaTypeOf(type) });
    } catch (error) {
      await release(content);
      throw error;
    }
  }

  /** The copyable and the claimed rows of `tenantId` after `after`, one batch at a time. */
  private async *rowsOf(tenantId: TenantId, after: string | undefined): AsyncGenerator<CopyableAttachment> {
    let cursor = after;
    for (;;) {
      const batch = await this.deps.source.rowsAfter(tenantId, cursor, WALKED_ATTACHMENT_STATES, this.batchSize);
      yield* batch;
      const last = batch.at(-1);
      if (last === undefined || batch.length < this.batchSize) return;
      cursor = last.attachmentId;
    }
  }
}

function sum<K extends string>(items: ReadonlyArray<Readonly<Record<K, number>>>, key: K): number {
  return items.reduce((total, item) => total + item[key], 0);
}
