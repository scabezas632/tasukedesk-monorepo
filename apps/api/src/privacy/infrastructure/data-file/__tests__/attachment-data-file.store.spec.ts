import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { InMemoryAttachmentStore } from '../../../../../test/in-memory/in-memory-attachment.store.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TenantContext } from '../../../../shared/infrastructure/tenancy/tenant-context.js';
import { AttachmentDataFileStore } from '../attachment-data-file.store.js';

const FILE = '019a0000-0000-7000-8000-0000000000e1';
const bytes = (text: string): AsyncIterable<Uint8Array> => Readable.from([Buffer.from(text)]);

describe('where the files for the persons are kept (ADR-0191 §3)', () => {
  it('is the store of the attachments, and one organization never reaches the file of another', async () => {
    const [attachments, tenants] = [new InMemoryAttachmentStore(), new TenantContext()];
    const files = new AttachmentDataFileStore(attachments, tenants);
    await tenants.run(TEST_TENANT_ID, async () => {
      expect(await files.put(FILE, 1, bytes('a file'))).toBe(6);
      const read: Uint8Array[] = [];
      for await (const part of (await files.open(FILE, 1))!) read.push(part);
      expect(Buffer.concat(read).toString()).toBe('a file');
    });
    expect([...attachments.contentTypes.values()]).toEqual(['application/zip']);
    await tenants.run(OTHER_TENANT_ID, async () => {
      expect(await files.open(FILE, 1)).toBeUndefined();
      await files.delete(FILE, 1);
    });
    await tenants.run(TEST_TENANT_ID, async () => {
      expect(await files.open(FILE, 1)).toBeDefined();
      await files.delete(FILE, 1);
      await files.delete(FILE, 1);
      expect(await files.open(FILE, 1)).toBeUndefined();
    });
  });

  it('keeps the first one under the id of the file itself, and the others under ids of their own', async () => {
    const [attachments, tenants] = [new InMemoryAttachmentStore(), new TenantContext()];
    const files = new AttachmentDataFileStore(attachments, tenants);
    const underItsId = async () => (await attachments.open({ tenantId: TEST_TENANT_ID, attachmentId: FILE })).isSome();
    await tenants.run(TEST_TENANT_ID, async () => {
      await files.put(FILE, 2, bytes('second'));
      expect(await underItsId()).toBe(false);
      await files.put(FILE, 1, bytes('first'));
      expect(await underItsId()).toBe(true);
      await files.delete(FILE, 1);
      expect(await underItsId()).toBe(false);
    });
  });

  it('keeps what each try writes apart', async () => {
    const tenants = new TenantContext();
    const files = new AttachmentDataFileStore(new InMemoryAttachmentStore(), tenants);
    await tenants.run(TEST_TENANT_ID, async () => {
      await files.put(FILE, 1, bytes('first'));
      await files.put(FILE, 2, bytes('second'));
      await files.delete(FILE, 1);
      expect(await files.open(FILE, 1)).toBeUndefined();
      expect(await files.open(FILE, 2)).toBeDefined();
    });
  });
});
