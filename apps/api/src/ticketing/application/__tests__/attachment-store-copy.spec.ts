import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import { AttachmentState } from '../../domain/attachment.js';
import { AttachmentStoreCopy, COPYABLE_ATTACHMENT_STATES } from '../attachment-store-copy.js';
import type { AttachmentCopyCheckpoints, AttachmentCopySource, CopyableAttachment, StorePair } from '../attachment-store-copy.js';
import type { AttachmentContentKey, ByteSource, StoredAttachmentContent } from '../ports/attachment.store.js';

const ACME = TenantId('00000000-0000-7000-8000-0000000000a1');
const GLOBEX = TenantId('00000000-0000-7000-8000-0000000000b2');
const PAIR: StorePair = { previous: 'gridfs', current: 's3:aws/bucket/attachments' };

const idOf = (n: number): string => `00000000-0000-7000-8000-${n.toString().padStart(12, '0')}`;
const sha256Of = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

interface Row extends CopyableAttachment {
  readonly tenantId: TenantId;
  readonly state: string;
}

/** The `attachments` rows of every organization, served as the Mongo source serves them: by organization, in `_id` order, in the asked states. */
class InMemoryCopySource implements AttachmentCopySource {
  readonly rows: Row[] = [];

  organizations(): Promise<readonly TenantId[]> {
    return Promise.resolve([...new Set(this.rows.map((row) => row.tenantId))].sort());
  }

  rowsAfter(tenantId: TenantId, after: string | undefined, states: readonly string[], limit: number): Promise<readonly CopyableAttachment[]> {
    const rows = this.rows
      .filter((row) => row.tenantId === tenantId && states.includes(row.state) && (after === undefined || row.attachmentId > after))
      .sort((a, b) => a.attachmentId.localeCompare(b.attachmentId))
      .slice(0, limit)
      .map(({ attachmentId, type, size, sha256, state }) => ({ attachmentId, type, size, sha256, ...(state === AttachmentState.EXPIRING ? { claimed: true as const } : {}) }));
    return Promise.resolve(rows);
  }

  stateOf(tenantId: TenantId, attachmentId: string): Promise<string | undefined> {
    return Promise.resolve(this.rows.find((row) => row.tenantId === tenantId && row.attachmentId === attachmentId)?.state);
  }

  /** Replaces the state of a row, or removes it with `undefined`: what a purge or an expiry does to it. */
  change(tenantId: TenantId, attachmentId: string, state: string | undefined): void {
    const index = this.rows.findIndex((row) => row.tenantId === tenantId && row.attachmentId === attachmentId);
    const found = this.rows[index];
    if (found === undefined) return;
    if (state === undefined) this.rows.splice(index, 1);
    else this.rows[index] = { ...found, state };
  }
}

class InMemoryCheckpoints implements AttachmentCopyCheckpoints {
  readonly last = new Map<string, string>();

  lastCopied(tenantId: TenantId, pair: StorePair): Promise<string | undefined> {
    return Promise.resolve(this.last.get(this.keyOf(tenantId, pair)));
  }

  advance(tenantId: TenantId, pair: StorePair, attachmentId: string): Promise<void> {
    this.last.set(this.keyOf(tenantId, pair), attachmentId);
    return Promise.resolve();
  }

  private keyOf(tenantId: TenantId, pair: StorePair): string {
    return JSON.stringify([tenantId, pair.previous, pair.current]);
  }
}

/**
 * A current store that fails its `put` number `failAt` (1-based), as a store that loses the network mid-copy would, and runs `duringPut` while it writes:
 * what a purge or an expiry running at the same time does.
 */
class CrashingStore extends InMemoryAttachmentStore {
  puts = 0;
  failAt: number | undefined;
  duringPut: ((key: AttachmentContentKey) => void) | undefined;
  /** The content of every `put`, as it was handed over. */
  readonly handed: ByteSource[] = [];
  /** Makes every `delete` fail, as a store that lost the network does. */
  failDeletes = false;

  override delete(key: AttachmentContentKey): Promise<void> {
    return this.failDeletes ? Promise.reject(new Error('connection reset')) : super.delete(key);
  }

  override async put(key: AttachmentContentKey, content: ByteSource, options?: { readonly contentType: string }): Promise<StoredAttachmentContent> {
    this.puts += 1;
    this.handed.push(content);
    if (this.puts === this.failAt) throw new Error('connection reset');
    const stored = await super.put(key, content, options);
    this.duringPut?.(key);
    return stored;
  }
}

describe('AttachmentStoreCopy (ADR-0072 §4 step 2: attachments copy-store)', () => {
  let previous: InMemoryAttachmentStore;
  let current: CrashingStore;
  let source: InMemoryCopySource;
  let checkpoints: InMemoryCheckpoints;
  let lines: string[];

  const copier = (batchSize = 2): AttachmentStoreCopy =>
    new AttachmentStoreCopy({ previous, current, source, checkpoints, pair: PAIR, batchSize, log: { log: (line) => lines.push(line), warn: (line) => lines.push(line) } });

  /** A row and, unless told otherwise, its content in the previous store. */
  async function given(tenantId: TenantId, n: number, options: { state?: string; inPrevious?: boolean; storedSha?: string; content?: string } = {}): Promise<Buffer> {
    const bytes = Buffer.from(options.content ?? `content of ${tenantId} ${n}`);
    source.rows.push({ tenantId, attachmentId: idOf(n), state: options.state ?? AttachmentState.LINKED, type: 'pdf', size: bytes.length, sha256: options.storedSha ?? sha256Of(bytes) });
    if (options.inPrevious ?? true) await previous.put({ tenantId, attachmentId: idOf(n) }, [bytes], { contentType: 'application/pdf' });
    return bytes;
  }

  beforeEach(() => {
    previous = new InMemoryAttachmentStore();
    current = new CrashingStore();
    source = new InMemoryCopySource();
    checkpoints = new InMemoryCheckpoints();
    lines = [];
  });

  it('copies every pending and linked attachment of every organization into the current store, with its media type, and sums what it copied', async () => {
    await given(ACME, 1);
    await given(ACME, 2, { state: AttachmentState.PENDING });
    await given(ACME, 3);
    const globex = await given(GLOBEX, 4);

    const report = await copier().copy();

    expect([1, 2, 3].every((n) => current.has({ tenantId: ACME, attachmentId: idOf(n) }))).toBe(true);
    expect(current.has({ tenantId: GLOBEX, attachmentId: idOf(4) })).toBe(true);
    expect(current.contentTypes.get(`${ACME}/${idOf(1)}`)).toBe('application/pdf');
    expect(report.organizations.map(({ tenantId, copied }) => [tenantId, copied])).toEqual([
      [ACME, 3],
      [GLOBEX, 1],
    ]);
    expect(report.total).toMatchObject({ copied: 4, alreadyPresent: 0, missing: 0, mismatched: 0 });
    expect(report.organizations[1]?.bytes).toBe(globex.length);
    expect(report.complete).toBe(true);
  });

  it('copies only the pending and linked states: a row being deleted or in any other state is skipped by construction', async () => {
    expect(COPYABLE_ATTACHMENT_STATES).toEqual([AttachmentState.PENDING, AttachmentState.LINKED]);
    await given(ACME, 1, { state: AttachmentState.DELETING });
    await given(ACME, 2, { state: 'EXPIRING' });
    await given(ACME, 3, { state: 'EXPIRED' });
    await given(ACME, 4);

    const report = await copier().copy();

    expect([1, 2, 3].some((n) => current.has({ tenantId: ACME, attachmentId: idOf(n) }))).toBe(false);
    expect(report.total.copied).toBe(1);
  });

  describe('a row the expiry has claimed may be given back (ADR-0072 §10)', () => {
    it('does not move the checkpoint past it, so the rerun after its release copies it without any manual step', async () => {
      for (const n of [1, 2, 3]) await given(ACME, n);
      source.change(ACME, idOf(2), AttachmentState.EXPIRING);

      const first = await copier().copy();

      expect(first.organizations[0]).toMatchObject({ copied: 2, claimed: 1, claimedIds: [idOf(2)] });
      expect(first.complete).toBe(false);
      expect(current.has({ tenantId: ACME, attachmentId: idOf(2) })).toBe(false);
      expect(await checkpoints.lastCopied(ACME, PAIR)).toBe(idOf(1));

      source.change(ACME, idOf(2), AttachmentState.LINKED);
      const second = await copier().copy();

      expect(current.has({ tenantId: ACME, attachmentId: idOf(2) })).toBe(true);
      expect(second.organizations[0]).toMatchObject({ claimed: 0 });
      expect(second.complete).toBe(true);
      expect(await checkpoints.lastCopied(ACME, PAIR)).toBe(idOf(3));
      expect((await copier().verify()).complete).toBe(true);
    });

    it('moves on once the claim ends in expiry: the row is no longer listed, and nothing of it is copied', async () => {
      for (const n of [1, 2]) await given(ACME, n);
      source.change(ACME, idOf(1), AttachmentState.EXPIRING);
      await copier().copy();

      source.change(ACME, idOf(1), 'EXPIRED');
      const report = await copier().copy();

      expect(report.complete).toBe(true);
      expect(current.has({ tenantId: ACME, attachmentId: idOf(1) })).toBe(false);
      expect(await checkpoints.lastCopied(ACME, PAIR)).toBe(idOf(2));
    });

    it('holds the checkpoint too for a row claimed while its copy was written, and copies it after the release', async () => {
      for (const n of [1, 2]) await given(ACME, n);
      current.duringPut = (key) => {
        if (key.attachmentId === idOf(1)) source.change(ACME, idOf(1), AttachmentState.EXPIRING);
      };
      const first = await copier().copy();

      expect(current.has({ tenantId: ACME, attachmentId: idOf(1) })).toBe(false);
      expect(first.complete).toBe(false);
      expect(await checkpoints.lastCopied(ACME, PAIR)).toBeUndefined();

      current.duringPut = undefined;
      source.change(ACME, idOf(1), AttachmentState.LINKED);
      await copier().copy();

      expect(current.has({ tenantId: ACME, attachmentId: idOf(1) })).toBe(true);
    });

    it('does not let verify close the transition over a claimed row, whose only copy may come back', async () => {
      await given(ACME, 1);
      source.change(ACME, idOf(1), AttachmentState.EXPIRING);

      const report = await copier().verify();

      expect(report.organizations[0]).toMatchObject({ present: 0, missing: 0, claimed: 1, claimedIds: [idOf(1)] });
      expect(report.complete).toBe(false);
    });
  });

  it('resumes after the last copied attachment of each organization when a run stops halfway', async () => {
    for (const n of [1, 2, 3, 4, 5]) await given(ACME, n);
    current.failAt = 4;

    await expect(copier().copy()).rejects.toThrow('connection reset');
    expect(await checkpoints.lastCopied(ACME, PAIR)).toBe(idOf(3));

    const resumed = await copier().copy();

    expect(resumed.total.copied).toBe(2); // the fourth and the fifth only
    expect(current.puts).toBe(6);
    expect([1, 2, 3, 4, 5].every((n) => current.has({ tenantId: ACME, attachmentId: idOf(n) }))).toBe(true);
  });

  it('releases the content opened from the previous store when the current store fails to write it', async () => {
    await given(ACME, 1);
    current.failAt = 1;

    await expect(copier().copy()).rejects.toThrow('connection reset');

    expect((current.handed[0] as Readable).destroyed).toBe(true);
  });

  it.each([
    { by: 'removed by the pending purge', state: undefined },
    { by: 'claimed by the pending purge', state: AttachmentState.DELETING },
    { by: 'claimed by the expiry', state: 'EXPIRING' },
  ])('withdraws a copy whose row was $by while it was written, so deleted content never comes back', async ({ state }) => {
    const claimed = state === 'EXPIRING'; // a claim may be given back: the run stays open and the checkpoint before it
    await given(ACME, 1);
    await given(ACME, 2);
    current.duringPut = (key) => {
      if (key.attachmentId === idOf(1)) source.change(ACME, idOf(1), state);
    };

    const report = await copier().copy();

    expect(current.has({ tenantId: ACME, attachmentId: idOf(1) })).toBe(false);
    expect(current.has({ tenantId: ACME, attachmentId: idOf(2) })).toBe(true);
    expect(report.total).toMatchObject({ copied: 1, alreadyPresent: 0, missing: 0, mismatched: 0 });
    expect(report.complete).toBe(!claimed);
    expect(lines).toContain(`attachment_copy_withdrawn tenant=${ACME} attachment=${idOf(1)}`);
    expect(await checkpoints.lastCopied(ACME, PAIR)).toBe(claimed ? undefined : idOf(2));
  });

  // A withdraw that fails leaves bytes nobody points to in the current store, and the row is no longer copyable, so a rerun would never list it: the run says
  // so (not complete, with the id) and goes on with the next row instead of stopping.
  it('reports a copy it could not withdraw as not complete, by id, and goes on with the next row', async () => {
    await given(ACME, 1);
    await given(ACME, 2);
    current.duringPut = (key) => {
      if (key.attachmentId === idOf(1)) {
        source.change(ACME, idOf(1), 'EXPIRING');
        current.failDeletes = true;
      } else current.failDeletes = false;
    };

    const report = await copier().copy();

    expect(current.has({ tenantId: ACME, attachmentId: idOf(2) })).toBe(true);
    expect(report.complete).toBe(false);
    expect(report.total).toMatchObject({ copied: 1, mismatched: 1 });
    expect(report.organizations[0]?.mismatchedIds).toEqual([idOf(1)]);
    expect(lines).toContain(`attachment_copy_withdraw_failed tenant=${ACME} attachment=${idOf(1)}`);
    expect(lines.join('\n')).not.toContain('connection reset');
  });

  it('keeps one checkpoint per pair of stores: a copy towards another store starts from the beginning', async () => {
    await given(ACME, 1);
    await copier().copy();
    const other = new AttachmentStoreCopy({ previous, current: new CrashingStore(), source, checkpoints, pair: { previous: 'gridfs', current: 's3:aws/other/attachments' }, log: { log: () => undefined, warn: () => undefined } });

    expect((await other.copy()).total.copied).toBe(1);
  });

  it('does not count as copied an attachment whose content does not measure the SHA-256 of its row, and reports it by id only', async () => {
    await given(ACME, 1, { storedSha: 'f'.repeat(64), content: 'Jane Canary RUT' });
    await given(ACME, 2);

    const report = await copier().copy();

    expect(report.total).toMatchObject({ copied: 1, mismatched: 1 });
    expect(report.organizations[0]?.mismatchedIds).toEqual([idOf(1)]);
    expect(report.complete).toBe(false);
    expect(lines.some((line) => line.includes(idOf(1)) && line.includes('mismatch'))).toBe(true);
    expect(lines.join('\n')).not.toMatch(/Canary|f{64}/);
  });

  it('counts an attachment the previous store lacks as already present when the current store has it, and as missing otherwise', async () => {
    const bytes = await given(ACME, 1, { inPrevious: false });
    await current.put({ tenantId: ACME, attachmentId: idOf(1) }, [bytes], { contentType: 'application/pdf' });
    await given(ACME, 2, { inPrevious: false });

    const report = await copier().copy();

    expect(report.total).toMatchObject({ copied: 0, alreadyPresent: 1, missing: 1 });
    expect(report.organizations[0]?.missingIds).toEqual([idOf(2)]);
    expect(report.complete).toBe(false);
  });

  it('counts what an earlier run copied as already present once its checkpoint is gone, measured and not written again', async () => {
    await given(ACME, 1);
    await copier().copy();
    checkpoints.last.clear();
    const { puts } = current;

    expect((await copier().copy()).total).toMatchObject({ copied: 0, alreadyPresent: 1, bytes: 0 });
    expect(current.puts).toBe(puts);
    expect(current.has({ tenantId: ACME, attachmentId: idOf(1) })).toBe(true);
  });

  describe('a rerun over rows it copied before, as one held by an open claim is (ADR-0072 §4)', () => {
    it('writes nothing again and counts no copy or byte twice while the claim stays open, nor once it is given back', async () => {
      const claimed = await given(ACME, 1);
      for (const n of [2, 3]) await given(ACME, n);
      source.change(ACME, idOf(1), AttachmentState.EXPIRING);
      const first = await copier().copy();
      expect(first.total).toMatchObject({ copied: 2, claimed: 1 });
      const { puts } = current;

      const held = await copier().copy();

      expect(held.total).toMatchObject({ copied: 0, alreadyPresent: 2, claimed: 1, bytes: 0 });
      expect(current.puts).toBe(puts);

      source.change(ACME, idOf(1), AttachmentState.LINKED);
      const released = await copier().copy();

      expect(released.total).toMatchObject({ copied: 1, alreadyPresent: 2, claimed: 0, bytes: claimed.length });
      expect(current.puts).toBe(puts + 1);
      expect(released.complete).toBe(true);
    });

    it('writes a copy in the current store that does not measure the SHA-256 of its row again, from the previous store', async () => {
      const bytes = await given(ACME, 1);
      await current.put({ tenantId: ACME, attachmentId: idOf(1) }, [Buffer.from('corrupt')], { contentType: 'application/pdf' });

      const report = await copier().copy();

      expect(report.total).toMatchObject({ copied: 1, alreadyPresent: 0, mismatched: 0, bytes: bytes.length });
      expect((await copier().verify()).complete).toBe(true);
    });

    it('reports a corrupt copy by id when the previous store has nothing to replace it with', async () => {
      await given(ACME, 1, { inPrevious: false });
      await current.put({ tenantId: ACME, attachmentId: idOf(1) }, [Buffer.from('corrupt')], { contentType: 'application/pdf' });

      const report = await copier().copy();

      expect(report.total).toMatchObject({ copied: 0, alreadyPresent: 0, mismatched: 1 });
      expect(report.organizations[0]?.mismatchedIds).toEqual([idOf(1)]);
      expect(report.complete).toBe(false);
    });

    it('reports a row whose previous content also fails its SHA-256, rather than taking either copy as good', async () => {
      await given(ACME, 1, { storedSha: 'f'.repeat(64) });
      await current.put({ tenantId: ACME, attachmentId: idOf(1) }, [Buffer.from('corrupt')], { contentType: 'application/pdf' });

      const report = await copier().copy();

      expect(report.total).toMatchObject({ copied: 0, alreadyPresent: 0, mismatched: 1 });
    });
  });

  describe('verify', () => {
    it('counts, per organization and in total, what the current store holds with the right content and what it lacks, ignoring the checkpoint and copying nothing', async () => {
      await given(ACME, 1);
      await given(ACME, 2);
      await given(GLOBEX, 3);
      await copier().copy();
      await given(ACME, 4); // after the copy: the checkpoint is past nothing, verify finds it anyway
      await given(ACME, 5, { state: AttachmentState.DELETING });
      const putsBefore = current.puts;

      const report = await copier().verify();

      expect(current.puts).toBe(putsBefore);
      expect(report.organizations.map(({ tenantId, present, missing }) => [tenantId, present, missing])).toEqual([
        [ACME, 2, 1],
        [GLOBEX, 1, 0],
      ]);
      expect(report.organizations[0]?.missingIds).toEqual([idOf(4)]);
      expect(report.total).toMatchObject({ present: 3, missing: 1, mismatched: 0 });
      expect(report.complete).toBe(false);
    });

    it('reports a content in the current store that does not measure the SHA-256 of its row, so a bad copy never passes', async () => {
      await given(ACME, 1);
      await current.put({ tenantId: ACME, attachmentId: idOf(1) }, [Buffer.from('something else')], { contentType: 'application/pdf' });

      const report = await copier().verify();

      expect(report.total).toMatchObject({ present: 0, missing: 0, mismatched: 1 });
      expect(report.organizations[0]?.mismatchedIds).toEqual([idOf(1)]);
      expect(report.complete).toBe(false);
    });

    it('is complete when every copyable attachment is in the current store', async () => {
      await given(ACME, 1);
      await given(GLOBEX, 2);
      await copier().copy();

      const report = await copier().verify();

      expect(report.complete).toBe(true);
      expect(report.total.present).toBe(2);
    });
  });
});
