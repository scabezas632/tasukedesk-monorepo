import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { WidgetLogoRef } from '../../../../shared/kernel/widget-appearance.js';
import type { WidgetLogoImage, WidgetLogoStore } from '../../../application/ports/widget-logos.js';

const logoOf = (seed: number): WidgetLogoImage => ({ bytes: Uint8Array.of(0x52, 0x49, 0x46, 0x46, seed, 7, 7), contentType: 'image/webp' });
/** The kernel's reference pattern (ADR-0107 §21). */
const KERNEL_REF = /^[A-Za-z0-9_-]{1,128}$/;

/** What every adapter of `WidgetLogoStore` does (ADR-0107 §21), run against each one. */
export function widgetLogoStoreContract(make: () => Promise<WidgetLogoStore> | WidgetLogoStore): void {
  describe('the WidgetLogoStore contract', () => {
    it('answers a reference the kernel accepts, and the same bytes and type for it', async () => {
      const store = await make();
      const ref = await store.put(TEST_TENANT_ID, logoOf(1));
      expect(ref).toMatch(KERNEL_REF);
      const opened = (await store.open(TEST_TENANT_ID, ref)).unwrap();
      expect([Buffer.from(opened.bytes), opened.contentType]).toEqual([Buffer.from(logoOf(1).bytes), 'image/webp']);
    });

    it('names the content in the reference, and each write apart: the same bytes twice are two references', async () => {
      const store = await make();
      const first = await store.put(TEST_TENANT_ID, logoOf(1));
      const second = await store.put(TEST_TENANT_ID, logoOf(1));
      const other = await store.put(TEST_TENANT_ID, logoOf(2));
      expect(first).not.toBe(second);
      expect(first.split('-')[0]).toBe(second.split('-')[0]); // the content hash
      expect(first.split('-')[0]).not.toBe(other.split('-')[0]);
      await store.delete(TEST_TENANT_ID, first);
      expect((await store.open(TEST_TENANT_ID, second)).isSome()).toBe(true);
    });

    it('answers None for another organization, an unknown reference and one this store never makes', async () => {
      const store = await make();
      const ref = await store.put(TEST_TENANT_ID, logoOf(1));
      expect((await store.open(OTHER_TENANT_ID, ref)).isNone()).toBe(true);
      expect((await store.open(TEST_TENANT_ID, WidgetLogoRef(`${'0'.repeat(32)}-${'0'.repeat(16)}`))).isNone()).toBe(true);
      expect((await store.open(TEST_TENANT_ID, WidgetLogoRef('org-logo-1'))).isNone()).toBe(true);
    });

    it('deletes one logo of one organization, and deleting what is not there is no error', async () => {
      const store = await make();
      const ref = await store.put(TEST_TENANT_ID, logoOf(1));
      await store.delete(OTHER_TENANT_ID, ref);
      expect((await store.open(TEST_TENANT_ID, ref)).isSome()).toBe(true);
      await store.delete(TEST_TENANT_ID, ref);
      await store.delete(TEST_TENANT_ID, ref);
      await store.delete(TEST_TENANT_ID, WidgetLogoRef('not-of-this-store'));
      expect((await store.open(TEST_TENANT_ID, ref)).isNone()).toBe(true);
    });
  });
}
