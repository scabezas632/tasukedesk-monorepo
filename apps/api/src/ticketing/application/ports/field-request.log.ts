/**
 * ADR-0145 §3: what was asked of the customer of a ticket in one e-mail that left: ids and an instant only. Never the name of a field, a value, the text of the e-mail
 * nor the address it went to.
 */
export interface FieldRequest {
  /** The id of the notice that carried it, so a request is recorded once however many times its notice runs. */
  readonly id: string;
  readonly ticketId: string;
  /** The contact the ticket had then. */
  readonly contactId: string;
  /** The rule whose notice asked; `null` when no rule did. */
  readonly ruleId: string | null;
  readonly fieldIds: readonly string[];
  readonly requestedAt: Date;
}

export interface FieldRequestLog {
  /** Writes a request, joining the unit of work it is called in. One already written under the same id is left as it is. */
  record(request: FieldRequest): Promise<void>;
  /** Every field the customer of the ticket was ever asked for, whoever asked. Empty for a ticket never asked and for a value that is not an id. */
  requestedFieldIds(ticketId: string): Promise<ReadonlySet<string>>;
}
