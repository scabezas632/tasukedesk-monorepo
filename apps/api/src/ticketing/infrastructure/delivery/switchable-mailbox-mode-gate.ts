import type { MailboxModeGate } from '../../application/ports/mailbox-mode.gate.js';

/**
 * The mailbox modes ticketing asks (decision of 2026-10-12): the e-mail context plugs its own in when its module starts, so ticketing never imports it. Until
 * then (an installation without it, a test), no mailbox is read-only.
 */
export class SwitchableMailboxModeGate implements MailboxModeGate {
  private current: MailboxModeGate | undefined;

  use(gate: MailboxModeGate): void {
    this.current = gate;
  }

  anyReadOnly(query: { readonly productId: string | null; readonly mailboxIds: readonly string[] }): Promise<boolean> {
    return this.current === undefined ? Promise.resolve(false) : this.current.anyReadOnly(query);
  }
}
