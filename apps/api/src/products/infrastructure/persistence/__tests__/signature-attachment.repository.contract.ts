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
      await inTenant(OTHER_TENANT_ID, () => world.repository.add(aSignatureFile(1)));
      expect(await world.repository.listOf(PRODUCT)).toEqual([]);
      expect((await world.repository.find(PRODUCT, aSignatureFile(1).id)).isNone()).toBe(true);
    });
  });
}
