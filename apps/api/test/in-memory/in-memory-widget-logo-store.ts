import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import type { WidgetLogoRef } from '../../src/shared/kernel/widget-appearance.js';
import type { WidgetLogoImage, WidgetLogoStore } from '../../src/products/application/ports/widget-logos.js';
import { isStoredWidgetLogoRef, newWidgetLogoRef } from '../../src/products/infrastructure/widget-logos/widget-logo-ref.js';

/** The widget logos in memory, referenced like the real stores. `failDeletes` / `failPuts` make `delete` / `put` throw, as a store that is down would. */
export class InMemoryWidgetLogoStore implements WidgetLogoStore {
  private readonly rows = new Map<string, WidgetLogoImage>();
  failDeletes = false;
  failPuts = false;

  put(tenantId: TenantId, logo: WidgetLogoImage): Promise<WidgetLogoRef> {
    if (this.failPuts) return Promise.reject(new Error('widget logo store unavailable'));
    const ref = newWidgetLogoRef(logo.bytes);
    this.rows.set(`${tenantId}/${ref}`, { bytes: new Uint8Array(logo.bytes), contentType: logo.contentType });
    return Promise.resolve(ref);
  }

  open(tenantId: TenantId, ref: WidgetLogoRef): Promise<Option<WidgetLogoImage>> {
    const row = isStoredWidgetLogoRef(ref) ? this.rows.get(`${tenantId}/${ref}`) : undefined;
    return Promise.resolve(row === undefined ? None : Some(row));
  }

  delete(tenantId: TenantId, ref: WidgetLogoRef): Promise<void> {
    if (this.failDeletes) return Promise.reject(new Error('widget logo store unavailable'));
    this.rows.delete(`${tenantId}/${ref}`);
    return Promise.resolve();
  }

  /** The references stored, `tenant/ref`, sorted. */
  keys(): string[] {
    return [...this.rows.keys()].sort();
  }
}
