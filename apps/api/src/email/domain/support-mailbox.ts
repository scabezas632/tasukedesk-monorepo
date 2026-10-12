import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { SealedSecret } from '../../shared/kernel/sealed-secret.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { mailboxAddressOf } from './email-address.js';
import { InvalidMailboxDataError } from './email.errors.js';
import type { MailboxField } from './email.errors.js';

/** ADR-0048 §2: a mailbox is registered first, connected by the consent of the mailbox itself, and disconnected when Google revokes the token or an admin does. */
export const MailboxStatus = { NOT_CONNECTED: 'NOT_CONNECTED', CONNECTED: 'CONNECTED', DISCONNECTED: 'DISCONNECTED' } as const;
export type MailboxStatus = (typeof MailboxStatus)[keyof typeof MailboxStatus];
export const MAILBOX_STATUSES: readonly MailboxStatus[] = Object.freeze(Object.values(MailboxStatus));

/**
 * What Tasuke may do with a mailbox (decision of 2026-10-12): ACTIVE reads it and replies through it; READ_ONLY (a «shadow» pilot next to another help desk)
 * reads it exactly the same, but nothing ever leaves for a customer from its tickets.
 */
export const MailboxMode = { ACTIVE: 'ACTIVE', READ_ONLY: 'READ_ONLY' } as const;
export type MailboxMode = (typeof MailboxMode)[keyof typeof MailboxMode];
export const MAILBOX_MODES: readonly MailboxMode[] = Object.freeze(Object.values(MailboxMode));
const isMailboxMode = (value: unknown): value is MailboxMode => (MAILBOX_MODES as readonly unknown[]).includes(value);

/** Why a mailbox stopped being connected: the provider revoked the token (a password change, a revoked grant), or an administrator disconnected it. */
export const DisconnectReason = { REVOKED: 'REVOKED', BY_ADMIN: 'BY_ADMIN' } as const;
export type DisconnectReason = (typeof DisconnectReason)[keyof typeof DisconnectReason];

/** Aliases of the same mailbox (Gmail "send mail as" addresses delivered to it) that count as the mailbox (P8). */
export const MAX_MAILBOX_ALIASES = 10;

export const MAILBOX_REGISTERED = 'email.mailbox-registered';
export const MAILBOX_UPDATED = 'email.mailbox-updated';
export const MAILBOX_CONNECTED = 'email.mailbox-connected';
export const MAILBOX_DISCONNECTED = 'email.mailbox-disconnected';

export interface SupportMailboxSnapshot {
  id: string;
  version: number;
  /** Normalized, unique in the whole installation (the global directory keeps it, ADR-0048 §3). Configuration, not personal data. */
  address: string;
  aliases: string[];
  /** The product whose mail this is; `null` for the organization's default mailbox, whose mail goes to triage (P8). */
  productId: string | null;
  /** ADR-0048 §8: replies carry `Reply-To: soporte+IBU-1042@…`. Off by default (decision of 2026-10-12). */
  plusAddressing: boolean;
  /** ACTIVE by default; READ_ONLY never sends to a customer (decision of 2026-10-12). */
  mode: MailboxMode;
  status: MailboxStatus;
  /** The OAuth refresh token of the mailbox, sealed (ADR-0048 §2). Never returned by the API, never logged; dropped on disconnection. */
  refreshToken: SealedSecret | null;
  connectedAt: Date | null;
  disconnectedAt: Date | null;
  disconnectReason: DisconnectReason | null;
  createdAt: Date;
}

export interface RegisterMailboxInput {
  readonly address: string;
  readonly aliases: readonly string[];
  readonly productId: string | null;
  readonly plusAddressing?: boolean;
  readonly mode?: MailboxMode;
}

export interface UpdateMailboxInput {
  readonly aliases?: readonly string[];
  readonly plusAddressing?: boolean;
  readonly mode?: MailboxMode;
}

const invalid = (field: MailboxField): Result<never, InvalidMailboxDataError> => Err(new InvalidMailboxDataError(field));

/** The aliases in the form they are kept: normalized, distinct, none of them the address, at most ten. `undefined` when one breaks a rule. */
function aliasesOf(raw: readonly string[], address: string): string[] | undefined {
  if (raw.length > MAX_MAILBOX_ALIASES) return undefined;
  const aliases: string[] = [];
  for (const value of raw) {
    const alias = mailboxAddressOf(value);
    if (alias === undefined || alias === address || aliases.includes(alias)) return undefined;
    aliases.push(alias);
  }
  return aliases;
}

/**
 * A support mailbox of the organization (ADR-0048 §2-3): the address the customers write to, the product it belongs to (or none: the default mailbox, whose
 * mail goes to triage, P8), the subaddress option of its replies and the state of its connection. The credential is the mailbox's own OAuth consent: a
 * sealed refresh token, which the aggregate keeps and never shows. Where the poller is in the mailbox (its cursor) is not here: it moves every few seconds
 * and is the poller's own state, so editing a mailbox never races the poller.
 *
 * Its events carry ids and closed sets only: never an address or the token.
 */
export class SupportMailbox extends AggregateRoot<string> {
  private constructor(private state: SupportMailboxSnapshot) {
    super(state.id, state.version);
  }

  static register(input: RegisterMailboxInput, ctx: DomainContext): Result<SupportMailbox, InvalidMailboxDataError> {
    const address = mailboxAddressOf(input.address);
    if (address === undefined) return invalid('address');
    const aliases = aliasesOf(input.aliases, address);
    if (aliases === undefined) return invalid('aliases');
    if (input.productId !== null && !isCanonicalUuid(input.productId)) return invalid('productId');
    if (input.plusAddressing !== undefined && typeof input.plusAddressing !== 'boolean') return invalid('plusAddressing');
    if (input.mode !== undefined && !isMailboxMode(input.mode)) return invalid('mode');
    const mailbox = new SupportMailbox({
      id: ctx.nextId(),
      version: 0,
      address,
      aliases,
      productId: input.productId,
      plusAddressing: input.plusAddressing ?? false, // off by default: the customer only ever sees the real address (decision of 2026-10-12)
      mode: input.mode ?? MailboxMode.ACTIVE,
      status: MailboxStatus.NOT_CONNECTED,
      refreshToken: null,
      connectedAt: null,
      disconnectedAt: null,
      disconnectReason: null,
      createdAt: ctx.now,
    });
    mailbox.recordEvent(MAILBOX_REGISTERED, {}, ctx);
    return Ok(mailbox);
  }

  static fromSnapshot(snapshot: SupportMailboxSnapshot): SupportMailbox {
    return new SupportMailbox(copy(snapshot));
  }

  get address(): string {
    return this.state.address;
  }

  get productId(): string | null {
    return this.state.productId;
  }

  /** The organization's default mailbox: no product, its mail goes to triage (P8). */
  get isDefault(): boolean {
    return this.state.productId === null;
  }

  get status(): MailboxStatus {
    return this.state.status;
  }

  get isConnected(): boolean {
    return this.state.status === MailboxStatus.CONNECTED;
  }

  get plusAddressing(): boolean {
    return this.state.plusAddressing;
  }

  get mode(): MailboxMode {
    return this.state.mode;
  }

  /** A shadow mailbox: its mail becomes tickets, and nothing is ever sent to a customer from them (decision of 2026-10-12). */
  get isReadOnly(): boolean {
    return this.state.mode === MailboxMode.READ_ONLY;
  }

  /** The sealed refresh token while connected. */
  get refreshToken(): SealedSecret | null {
    return this.state.refreshToken;
  }

  /** The address and its aliases: every address this mailbox receives as (P8). */
  addresses(): string[] {
    return [this.state.address, ...this.state.aliases];
  }

  update(input: UpdateMailboxInput, ctx: DomainContext): Result<void, InvalidMailboxDataError> {
    const fields: Array<'aliases' | 'plusAddressing' | 'mode'> = [];
    let next = this.state;
    if (input.aliases !== undefined) {
      const aliases = aliasesOf(input.aliases, this.state.address);
      if (aliases === undefined) return invalid('aliases');
      if (aliases.join('\n') !== this.state.aliases.join('\n')) {
        next = { ...next, aliases };
        fields.push('aliases');
      }
    }
    if (input.plusAddressing !== undefined) {
      if (typeof input.plusAddressing !== 'boolean') return invalid('plusAddressing');
      if (input.plusAddressing !== this.state.plusAddressing) {
        next = { ...next, plusAddressing: input.plusAddressing };
        fields.push('plusAddressing');
      }
    }
    if (input.mode !== undefined) {
      if (!isMailboxMode(input.mode)) return invalid('mode');
      if (input.mode !== this.state.mode) {
        next = { ...next, mode: input.mode };
        fields.push('mode');
      }
    }
    if (fields.length === 0) return Ok(undefined);
    this.state = next;
    this.recordEvent(MAILBOX_UPDATED, { fields }, ctx);
    return Ok(undefined);
  }

  /** The mailbox consented (ADR-0048 §2): its sealed refresh token is kept and polling may start. A reconnection replaces the token. */
  connect(refreshToken: SealedSecret, ctx: DomainContext): void {
    this.state = { ...this.state, status: MailboxStatus.CONNECTED, refreshToken, connectedAt: ctx.now, disconnectedAt: null, disconnectReason: null };
    this.recordEvent(MAILBOX_CONNECTED, {}, ctx);
  }

  /** The token no longer works (or an admin cut it): DISCONNECTED, the token dropped. `false` when it was not connected (nothing changes, nothing is recorded). */
  disconnect(reason: DisconnectReason, ctx: DomainContext): boolean {
    if (this.state.status !== MailboxStatus.CONNECTED) return false;
    this.state = { ...this.state, status: MailboxStatus.DISCONNECTED, refreshToken: null, disconnectedAt: ctx.now, disconnectReason: reason };
    this.recordEvent(MAILBOX_DISCONNECTED, { reason }, ctx);
    return true;
  }

  toSnapshot(): SupportMailboxSnapshot {
    return copy({ ...this.state, version: this.version });
  }

  private recordEvent(type: string, extra: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'SupportMailbox', id: this.id, productId: this.state.productId }, { mailboxId: this.id, productId: this.state.productId, ...extra }, ctx));
  }
}

function copy(snapshot: SupportMailboxSnapshot): SupportMailboxSnapshot {
  const date = (value: Date | null): Date | null => (value === null ? null : new Date(value));
  return {
    ...snapshot,
    aliases: [...snapshot.aliases],
    createdAt: new Date(snapshot.createdAt),
    connectedAt: date(snapshot.connectedAt),
    disconnectedAt: date(snapshot.disconnectedAt),
  };
}
