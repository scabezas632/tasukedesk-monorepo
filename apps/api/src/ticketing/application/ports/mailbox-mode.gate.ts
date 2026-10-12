/**
 * The modes of the support mailboxes, as ticketing needs them (decision of 2026-10-12): whether one of the mailboxes is READ_ONLY. Implemented by the e-mail
 * context and plugged in when its module starts (ticketing never imports it); without it, no mailbox is read-only.
 */
export interface MailboxModeGate {
  /** True when the mailbox of the product (the one a reply would leave from) or any of these mailboxes (the ones the ticket's mail came through) is READ_ONLY. */
  anyReadOnly(query: { readonly productId: string | null; readonly mailboxIds: readonly string[] }): Promise<boolean>;
}
