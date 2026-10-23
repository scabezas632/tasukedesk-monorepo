/**
 * Asked of the e-mail context by the import only (ADR-0078 §3, §6): whether `address` (its address or an alias, compared without letter case) is the support
 * mailbox of `productId` and is connected, so the replies of the imported ticket can leave from it. The operator's mapping names it; it is never a customer's.
 */
export interface ImportMailboxDirectory {
  isConnectedMailboxOf(productId: string, address: string): Promise<boolean>;
}
