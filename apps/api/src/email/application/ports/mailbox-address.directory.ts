/** `ADDRESS_TAKEN`: another mailbox, of this organization or another one, holds one of the addresses; nothing was written (or the caller's unit of work rolls it back). */
export type MailboxAddressRecording = 'RECORDED' | 'ADDRESS_TAKEN';

/**
 * The addresses of every support mailbox of the installation, in the global directory (ADR-0030 §3, ADR-0048 §3): what makes an address unique across
 * organizations, and what tells the inbound filter that a sender is one of the installation's mailboxes (ADR-0048 §5: Tasuke never answers itself).
 */
export interface MailboxAddressDirectory {
  /** The addresses `mailboxId` receives as, exactly these, in the tenant of the work in progress; joins the unit of work it is called in. */
  record(mailboxId: string, addresses: readonly string[]): Promise<MailboxAddressRecording>;
  /** Whether `address` (normalized, without a subaddress) is a mailbox of any organization of the installation. */
  isMailboxAddress(address: string): Promise<boolean>;
}
