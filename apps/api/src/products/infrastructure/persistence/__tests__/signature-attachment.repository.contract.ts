import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { SignatureAttachment } from '../../../domain/signature-attachment.js';
import type { SignatureAttachmentRepository } from '../../../domain/signature-attachment.repository.js';

export interface SignatureAttachmentRepositoryWorld {
  readonly repository: SignatureAttachmentRepository;
  reset(): Promise<void>;
}

export const PRODUCT = '01900000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '01900000-0000-7000-8000-0000000000bb';
const ADA = '01900000-0000-7000-8000-00000000ad01';
const UPLOADED_AT = new Date('2026-10-30T10:00:00.000Z');
const EARLIER = new Date('2026-10-30T10:00:00.000Z');
const DETACHED_AT = new Date('2026-10-30T11:00:00.000Z');
const CUTOFF = new Date('2026-11-30T00:00:00.000Z');
const AFTER_CUTOFF = new Date('2026-12-01T00:00:00.000Z');
const LATER = new Date('2027-01-01T00:00:00.000Z');

export const aSignatureFile = (n: number, overrides: Partial<SignatureAttachment> = {}): SignatureAttachment => ({
  id: `01900000-0000-7000-8000-00000000f00${n}`,
  productId: PRODUCT,
  filename: `logo-${n}.png`,
  type: 'png',
  size: 1000 + n,
  sha256: 'a'.repeat(64),
  scanStatus: 'NOT_SCANNED',
  uploadedBy: ADA,
  uploadedAt: UPLOADED_AT,
  detachedAt: null,
  ...overrides,
});

/** The suite both the in-memory and the Mongo repository of the signature's files must pass (tdd-workflow, contract tests). */
export function signatureAttachmentRepositoryContract(make: () => Promise<SignatureAttachmentRepositoryWorld>): void {
  let world: SignatureAttachmentRepositoryWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  describe('SignatureAttachmentRepository contract', () => {
    it('persists every fact of a file and lists those of a product in the order of their ids', async () => {
      await world.repository.add(aSignatureFile(2));
      await world.repository.add(aSignatureFile(1));
      await world.repository.add(aSignatureFile(3, { productId: OTHER_PRODUCT }));
      expect(await world.repository.listOf(PRODUCT)).toEqual([aSignatureFile(1), aSignatureFile(2)]);
      expect(await world.repository.listOf(PRODUCT.toUpperCase())).toHaveLength(2);
      expect(await world.repository.listOf('not-an-id')).toEqual([]);
    });

    it('finds one file of a product by its id in any letter case, and none of another product or for a value that is not an id', async () => {
      await world.repository.add(aSignatureFile(1));
      expect((await world.repository.find(PRODUCT, aSignatureFile(1).id.toUpperCase())).unwrap()).toEqual(aSignatureFile(1));
      expect((await world.repository.find(OTHER_PRODUCT, aSignatureFile(1).id)).isNone()).toBe(true);
      expect((await world.repository.find(PRODUCT, 'not-an-id')).isNone()).toBe(true);
      expect((await world.repository.find('not-an-id', aSignatureFile(1).id)).isNone()).toBe(true);
    });

    it('marks a file detached once, keeping its row, and leaves the other files alone', async () => {
      await world.repository.add(aSignatureFile(1));
      await world.repository.add(aSignatureFile(2));
      const at = new Date('2026-10-30T11:00:00.000Z');
      await world.repository.markDetached(PRODUCT, aSignatureFile(1).id.toUpperCase(), at);
      await world.repository.markDetached(PRODUCT, aSignatureFile(1).id, new Date('2026-10-30T12:00:00.000Z'));
      await world.repository.markDetached(OTHER_PRODUCT, aSignatureFile(2).id, at);
      expect(await world.repository.listOf(PRODUCT)).toEqual([aSignatureFile(1, { detachedAt: at }), aSignatureFile(2)]);
    });

    it('never shows a file of another organization (ADR-0030)', async () => {
      await inTenant(OTHER_TENANT_ID, () => world.repository.add(aSignatureFile(1, { detachedAt: EARLIER })));
      expect(await world.repository.listOf(PRODUCT)).toEqual([]);
      expect((await world.repository.find(PRODUCT, aSignatureFile(1).id)).isNone()).toBe(true);
      expect(await world.repository.findExpirable(LATER, 10)).toEqual([]);
      expect(await world.repository.countExpirable(LATER)).toEqual({ count: 0, bytes: 0 });
      expect(await world.repository.claimForExpiry(aSignatureFile(1).id)).toBe(false);
    });

    it('never tells another organization that a file of its own was purged (ADR-0030)', async () => {
      await inTenant(OTHER_TENANT_ID, async () => {
        await world.repository.add(aSignatureFile(1, { detachedAt: EARLIER }));
        await world.repository.claimForExpiry(aSignatureFile(1).id);
        await world.repository.markExpired(aSignatureFile(1).id, LATER);
      });
      expect(await world.repository.isPurged(PRODUCT, aSignatureFile(1).id)).toBe(false);
    });
  });

  describe('the retention of detached files (ADR-0072 §7-§8, ADR-0087 §5)', () => {
    /** Files 1 and 2 detached on DETACHED_AT and 1 an hour earlier; 3 detached after the cutoff; 4 still in the signature; 5 of another product, detached. */
    const seed = async (): Promise<void> => {
      await world.repository.add(aSignatureFile(1, { detachedAt: EARLIER }));
      await world.repository.add(aSignatureFile(2, { detachedAt: DETACHED_AT }));
      await world.repository.add(aSignatureFile(3, { detachedAt: AFTER_CUTOFF }));
      await world.repository.add(aSignatureFile(4));
      await world.repository.add(aSignatureFile(5, { productId: OTHER_PRODUCT, detachedAt: DETACHED_AT }));
    };

    it('finds and counts the detached files of every product detached before an instant, oldest detachment first, never one still in a signature', async () => {
      await seed();
      expect(await world.repository.findExpirable(CUTOFF, 10)).toEqual([
        aSignatureFile(1, { detachedAt: EARLIER }),
        aSignatureFile(2, { detachedAt: DETACHED_AT }),
        aSignatureFile(5, { productId: OTHER_PRODUCT, detachedAt: DETACHED_AT }),
      ]);
      expect(await world.repository.findExpirable(CUTOFF, 1)).toEqual([aSignatureFile(1, { detachedAt: EARLIER })]);
      expect(await world.repository.countExpirable(CUTOFF)).toEqual({ count: 3, bytes: 1001 + 1002 + 1005 });
      expect(await world.repository.findExpirable(LATER, 10)).toHaveLength(4);
      const excluding = new Set([aSignatureFile(1).id, 'not-an-id']);
      expect((await world.repository.findExpirable(CUTOFF, 10, excluding)).map((file) => file.id)).not.toContain(aSignatureFile(1).id);
      expect(await world.repository.countExpirable(CUTOFF, excluding)).toEqual({ count: 2, bytes: 1002 + 1005 });
    });

    it('claims a detached file once (a run that lost the claim skips it), never one still in a signature, and gives a claim back', async () => {
      await seed();
      expect(await world.repository.claimForExpiry(aSignatureFile(1).id.toUpperCase())).toBe(true);
      expect(await world.repository.claimForExpiry(aSignatureFile(1).id)).toBe(false);
      expect(await world.repository.claimForExpiry(aSignatureFile(4).id)).toBe(false);
      expect(await world.repository.claimForExpiry('not-an-id')).toBe(false);
      expect(await world.repository.findExpiring(10)).toEqual([aSignatureFile(1, { detachedAt: EARLIER })]);
      expect((await world.repository.findExpirable(CUTOFF, 10)).map((file) => file.id)).toEqual([aSignatureFile(2).id, aSignatureFile(5).id]);
      expect(await world.repository.countExpirable(CUTOFF)).toEqual({ count: 2, bytes: 1002 + 1005 });

      expect(await world.repository.releaseExpiryClaim(aSignatureFile(1).id)).toBe(true);
      expect(await world.repository.releaseExpiryClaim(aSignatureFile(1).id)).toBe(false);
      expect(await world.repository.findExpiring(10)).toEqual([]);
      expect(await world.repository.findExpirable(CUTOFF, 10)).toHaveLength(3);
    });

    it('marks only a claimed file expired: its row stays without name nor hash, and it is no longer found, listed, due or claimable', async () => {
      await seed();
      expect(await world.repository.markExpired(aSignatureFile(1).id, LATER)).toBe(false); // not claimed
      expect(await world.repository.claimForExpiry(aSignatureFile(1).id)).toBe(true);
      expect((await world.repository.find(PRODUCT, aSignatureFile(1).id)).isNone()).toBe(true); // its bytes are going: it reads as gone
      expect(await world.repository.markExpired(aSignatureFile(1).id.toUpperCase(), LATER)).toBe(true);
      expect(await world.repository.markExpired(aSignatureFile(1).id, LATER)).toBe(false);

      expect((await world.repository.find(PRODUCT, aSignatureFile(1).id)).isNone()).toBe(true);
      expect((await world.repository.listOf(PRODUCT)).map((file) => file.id)).toEqual([aSignatureFile(2).id, aSignatureFile(3).id, aSignatureFile(4).id]);
      expect(await world.repository.findExpiring(10)).toEqual([]);
      expect((await world.repository.findExpirable(CUTOFF, 10)).map((file) => file.id)).toEqual([aSignatureFile(2).id, aSignatureFile(5).id]);
      expect(await world.repository.claimForExpiry(aSignatureFile(1).id)).toBe(false);
      await world.repository.markDetached(PRODUCT, aSignatureFile(1).id, LATER); // nothing to detach any more
      expect((await world.repository.find(PRODUCT, aSignatureFile(1).id)).isNone()).toBe(true);
    });

    it('tells the purged file of a product, claimed or expired, apart from a kept one, one of another product and one that never existed', async () => {
      await seed();
      expect(await world.repository.isPurged(PRODUCT, aSignatureFile(1).id)).toBe(false); // kept
      expect(await world.repository.claimForExpiry(aSignatureFile(1).id)).toBe(true);
      expect(await world.repository.isPurged(PRODUCT, aSignatureFile(1).id)).toBe(true); // claimed: its bytes are going
      expect(await world.repository.markExpired(aSignatureFile(1).id, LATER)).toBe(true);
      expect(await world.repository.isPurged(PRODUCT, aSignatureFile(1).id.toUpperCase())).toBe(true);
      expect(await world.repository.isPurged(OTHER_PRODUCT, aSignatureFile(1).id)).toBe(false); // another product's
      expect(await world.repository.isPurged(PRODUCT, '01900000-0000-7000-8000-0000000000f9')).toBe(false); // never existed
      expect(await world.repository.isPurged(PRODUCT, 'not-an-id')).toBe(false);
      expect(await world.repository.isPurged('not-an-id', aSignatureFile(1).id)).toBe(false);
    });
  });
}
