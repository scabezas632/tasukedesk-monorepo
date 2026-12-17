import { beforeEach, describe, expect, it } from 'vitest';
import { TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { McpAttachmentDownloadLink, McpAttachmentDownloadLinkStore } from '../../../application/ports/mcp-attachment-download.js';

const at = (seconds: number): Date => new Date(TTL_SAFE_EPOCH.getTime() + seconds * 1000);

export const downloadLink = (tokenHash: string): McpAttachmentDownloadLink => ({
  tokenHash,
  tenantId: TEST_TENANT_ID,
  ticketId: '00000000-0000-7000-8000-0000000000b1',
  attachmentId: '00000000-0000-7000-8000-0000000000f1',
  agentId: '00000000-0000-7000-8000-0000000000a1',
  mcpClient: 'claude',
  createdAt: at(0),
  expiresAt: at(300),
});

export interface McpAttachmentDownloadLinkStoreWorld {
  readonly store: McpAttachmentDownloadLinkStore;
  reset(): Promise<void>;
}

/** The suite both link stores pass (ADR-0157 §5: single use, five minutes, only a hash kept). */
export function mcpAttachmentDownloadLinkStoreContract(make: () => Promise<McpAttachmentDownloadLinkStoreWorld>): void {
  let world: McpAttachmentDownloadLinkStoreWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  describe('McpAttachmentDownloadLinkStore contract', () => {
    it('gives the link back, every field as it was saved, the first time it is consumed', async () => {
      await world.store.save(downloadLink('a'.repeat(64)));
      expect((await world.store.consume('a'.repeat(64), at(1))).unwrap()).toEqual(downloadLink('a'.repeat(64)));
    });

    it('works once: the second use of the same token fails', async () => {
      await world.store.save(downloadLink('a'.repeat(64)));
      expect((await world.store.consume('a'.repeat(64), at(1))).isSome()).toBe(true);
      expect((await world.store.consume('a'.repeat(64), at(2))).isNone()).toBe(true);
    });

    it('lets exactly one of two concurrent uses win', async () => {
      await world.store.save(downloadLink('a'.repeat(64)));
      const results = await Promise.all([world.store.consume('a'.repeat(64), at(1)), world.store.consume('a'.repeat(64), at(1)), world.store.consume('a'.repeat(64), at(1))]);
      expect(results.filter((result) => result.isSome())).toHaveLength(1);
    });

    it('fails once it expired, at the instant of its expiry included', async () => {
      await world.store.save(downloadLink('a'.repeat(64)));
      await world.store.save(downloadLink('b'.repeat(64)));
      expect((await world.store.consume('a'.repeat(64), at(300))).isNone()).toBe(true);
      expect((await world.store.consume('b'.repeat(64), at(299))).isSome()).toBe(true);
    });

    it('does not spend a link by presenting it after its expiry, nor an unknown token', async () => {
      await world.store.save(downloadLink('a'.repeat(64)));
      expect((await world.store.consume('f'.repeat(64), at(1))).isNone()).toBe(true);
      expect((await world.store.consume('a'.repeat(64), at(301))).isNone()).toBe(true);
    });

    it('keeps each link apart', async () => {
      await world.store.save(downloadLink('a'.repeat(64)));
      await world.store.save({ ...downloadLink('b'.repeat(64)), attachmentId: '00000000-0000-7000-8000-0000000000f2' });
      expect((await world.store.consume('b'.repeat(64), at(1))).unwrap().attachmentId).toBe('00000000-0000-7000-8000-0000000000f2');
      expect((await world.store.consume('a'.repeat(64), at(1))).unwrap().attachmentId).toBe('00000000-0000-7000-8000-0000000000f1');
    });
  });
}
