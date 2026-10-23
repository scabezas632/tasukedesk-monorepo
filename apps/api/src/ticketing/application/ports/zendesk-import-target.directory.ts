import type { StatusCategory } from '../../../shared/kernel/status-category.js';

/**
 * A product a Zendesk mapping may name (ADR-0079 §3): one that takes tickets, the addresses (and aliases) of its connected support mailbox, its teams and its active
 * statuses with their category. Configuration of the organization only: never a member, a customer or a ticket.
 */
export interface ZendeskImportTarget {
  readonly productId: string;
  readonly name: string;
  readonly prefix: string;
  readonly mailboxes: readonly string[];
  readonly teams: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly statuses: ReadonlyArray<{ readonly id: string; readonly name: string; readonly category: StatusCategory }>;
}

/** Asked of the products and e-mail contexts by the import only: what the organization's mapping can point at, read for the organization in progress. */
export interface ZendeskImportTargetDirectory {
  targets(): Promise<readonly ZendeskImportTarget[]>;
}
