import type { TenantId } from '../../kernel/tenant-id.js';
import type { TenantModels } from '../persistence/tenant-models.js';
import type { TenantContext } from '../tenancy/tenant-context.js';
import type { AttachmentStoreConfig } from './attachment-store.config.js';

/** What `attachments copy-store` hands each step: the installation it runs over and the two stores of the change (ADR-0072 §4). */
export interface StoreCopyRun {
  readonly organizations: readonly TenantId[];
  readonly tenantModels: TenantModels;
  /** The context `tenantModels` reads the organization from: a step runs the work of each one inside it. */
  readonly tenants: TenantContext;
  readonly previous: AttachmentStoreConfig;
  readonly current: AttachmentStoreConfig;
  /** Only count what the current store lacks: write nothing. */
  readonly verify: boolean;
  /** One line of the command's output: ids, counts and bytes only (golden rule 7). */
  readonly line: (text: string) => void;
}

/**
 * The files of a context `ticketing` does not know, copied by the same command: `main.ts` passes the steps, so neither context imports the other. Answers whether the current store has
 * everything; like the command, it can run again and copies only what is missing.
 */
export type StoreCopyStep = (run: StoreCopyRun) => Promise<boolean>;
