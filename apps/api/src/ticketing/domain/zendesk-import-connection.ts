import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { SealedSecret } from '../../shared/kernel/sealed-secret.js';
import { InvalidZendeskConnectionError } from './zendesk-import.errors.js';

/** ADR-0079 §8: an administrator connected the organization's Zendesk account (or connected it again with other credentials). */
export const ZENDESK_IMPORT_CONNECTED = 'ticketing.zendesk-import-connected';
/** ADR-0079 §8: the connection was removed and its sealed token forgotten. */
export const ZENDESK_IMPORT_DISCONNECTED = 'ticketing.zendesk-import-disconnected';

const AGGREGATE_TYPE = 'ZendeskImportConnection';

/** ADR-0079 §9: the lowest request rate of a Zendesk plan (Team), the default of a connection as of the command's `ZENDESK_REQUESTS_PER_MINUTE`. */
export const DEFAULT_ZENDESK_REQUESTS_PER_MINUTE = 200;
/** The highest rate a Zendesk plan offers (Enterprise Plus or the High Volume add-on). */
export const MAX_ZENDESK_REQUESTS_PER_MINUTE = 2500;

/** A Zendesk subdomain: a DNS label (the account lives at `https://<subdomain>.zendesk.com`, the only host its credentials go to). */
const SUBDOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;

/**
 * How the last test of the credentials went: Zendesk answered as an administrator (`OK`), did not authenticate them, did not find the account, answered
 * for a user who is not an administrator, could not be reached, or answered something unexpected. A closed set: never a provider message.
 */
export const ZENDESK_CONNECTION_TEST_OUTCOMES = ['OK', 'UNAUTHORIZED', 'NOT_FOUND', 'NOT_ADMIN', 'UNAVAILABLE', 'UNEXPECTED_RESPONSE'] as const;
export type ZendeskConnectionTestOutcome = (typeof ZENDESK_CONNECTION_TEST_OUTCOMES)[number];

export interface ZendeskConnectionTest {
  readonly at: Date;
  readonly outcome: ZendeskConnectionTestOutcome;
}

/** What a connection is made of. The token arrives sealed (`zendesk-import:<organization>`): the aggregate never sees it in plain text. */
export interface ZendeskImportConnectionInput {
  readonly subdomain: string;
  readonly email: string;
  readonly token: SealedSecret;
  /** Left out: `DEFAULT_ZENDESK_REQUESTS_PER_MINUTE`. */
  readonly requestsPerMinute: number | undefined;
  /** When the credentials passed their test, just before connecting (a connection is only made with credentials Zendesk accepted). */
  readonly testedAt: Date;
}

export interface ZendeskImportConnectionSnapshot {
  readonly id: string;
  readonly version: number;
  /** Null once disconnected, like every credential below. */
  readonly subdomain: string | null;
  readonly email: string | null;
  readonly token: SealedSecret | null;
  readonly requestsPerMinute: number;
  readonly connectedAt: Date | null;
  readonly connectedBy: string | null;
  readonly lastTest: ZendeskConnectionTest | null;
}

/** What a connected aggregate holds for sure. */
export interface ZendeskConnectedCredentials {
  readonly subdomain: string;
  readonly email: string;
  readonly token: SealedSecret;
  readonly requestsPerMinute: number;
}

/** The fields of a connection as the model keeps them: the subdomain lowercased, the address trimmed, the budget defaulted. */
export interface ZendeskConnectionFields {
  readonly subdomain: string;
  readonly email: string;
  readonly requestsPerMinute: number;
}

/**
 * Checks the fields of a connection before anything is sent to Zendesk (the credentials only ever go to `https://<subdomain>.zendesk.com`, so a subdomain
 * must be a DNS label first). The token is only checked for presence: it is never kept here.
 */
export function checkZendeskConnectionFields(input: {
  readonly subdomain: string;
  readonly email: string;
  readonly apiToken: string;
  readonly requestsPerMinute: number | undefined;
}): Result<ZendeskConnectionFields, InvalidZendeskConnectionError> {
  const subdomain = input.subdomain.trim().toLowerCase();
  if (!SUBDOMAIN.test(subdomain)) return Err(new InvalidZendeskConnectionError('subdomain'));
  const email = input.email.trim();
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) return Err(new InvalidZendeskConnectionError('email'));
  if (input.apiToken.length === 0) return Err(new InvalidZendeskConnectionError('apiToken'));
  const requestsPerMinute = input.requestsPerMinute ?? DEFAULT_ZENDESK_REQUESTS_PER_MINUTE;
  if (!Number.isInteger(requestsPerMinute) || requestsPerMinute < 1 || requestsPerMinute > MAX_ZENDESK_REQUESTS_PER_MINUTE) return Err(new InvalidZendeskConnectionError('requestsPerMinute'));
  return Ok({ subdomain, email, requestsPerMinute });
}

interface Valid extends ZendeskConnectionFields {
  readonly token: SealedSecret;
}

function validate(input: ZendeskImportConnectionInput): Result<Valid, InvalidZendeskConnectionError> {
  const fields = checkZendeskConnectionFields({ ...input, apiToken: input.token });
  return fields.map((valid) => ({ ...valid, token: input.token }));
}

const copyOf = (s: ZendeskImportConnectionSnapshot): ZendeskImportConnectionSnapshot => ({ ...s, lastTest: s.lastTest === null ? null : { ...s.lastTest } });

/**
 * The Zendesk account of an organization, for its import (ADR-0079 §2): the subdomain, an administrator's address, their API token SEALED with the
 * installation's `SecretSealer` (ADR-0046 §4), the request budget of the account's plan (§9), who connected it and when, and how its last test went. One per
 * organization, kept after a disconnection without any credential, so connecting again reuses it. The token never appears in an event, a view or an error.
 */
export class ZendeskImportConnection extends AggregateRoot<string> {
  private constructor(private state: ZendeskImportConnectionSnapshot) {
    super(state.id, state.version);
  }

  static connect(input: ZendeskImportConnectionInput, ctx: DomainContext): Result<ZendeskImportConnection, InvalidZendeskConnectionError> {
    const valid = validate(input);
    if (valid.isErr()) return valid;
    const connection = new ZendeskImportConnection({
      id: ctx.nextId(),
      version: 0,
      subdomain: null,
      email: null,
      token: null,
      requestsPerMinute: DEFAULT_ZENDESK_REQUESTS_PER_MINUTE,
      connectedAt: null,
      connectedBy: null,
      lastTest: null,
    });
    connection.apply(valid.unwrap(), input.testedAt, ctx);
    return Ok(connection);
  }

  static fromSnapshot(snapshot: ZendeskImportConnectionSnapshot): ZendeskImportConnection {
    return new ZendeskImportConnection(copyOf(snapshot));
  }

  get isConnected(): boolean {
    return this.state.token !== null;
  }

  /** The credentials of a connected account; undefined once disconnected. */
  get credentials(): ZendeskConnectedCredentials | undefined {
    const { subdomain, email, token, requestsPerMinute } = this.state;
    return subdomain === null || email === null || token === null ? undefined : { subdomain, email, token, requestsPerMinute };
  }

  /** Connects again, with credentials that passed their test: they replace the previous ones whole. */
  reconnect(input: ZendeskImportConnectionInput, ctx: DomainContext): Result<void, InvalidZendeskConnectionError> {
    const valid = validate(input);
    if (valid.isErr()) return valid;
    this.apply(valid.unwrap(), input.testedAt, ctx);
    return Ok(undefined);
  }

  /** Keeps how a later test of the stored credentials went. Not an audited fact: no event. */
  recordTest(outcome: ZendeskConnectionTestOutcome, at: Date): void {
    if (!this.isConnected) return;
    this.state = { ...this.state, lastTest: { at, outcome } };
  }

  /** Forgets the sealed token and every credential (ADR-0079 §2). False when it was not connected: nothing changes and nothing is recorded. */
  disconnect(ctx: DomainContext): boolean {
    const { subdomain } = this.state;
    if (!this.isConnected || subdomain === null) return false;
    this.state = { ...this.state, subdomain: null, email: null, token: null, connectedAt: null, connectedBy: null, lastTest: null };
    this.record(eventOf(ZENDESK_IMPORT_DISCONNECTED, this.ref(), { connectionId: this.id, subdomain }, ctx));
    return true;
  }

  toSnapshot(): ZendeskImportConnectionSnapshot {
    return copyOf(this.state);
  }

  private apply(valid: Valid, testedAt: Date, ctx: DomainContext): void {
    const connectedBy = ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null;
    this.state = { ...this.state, ...valid, connectedAt: ctx.now, connectedBy, lastTest: { at: testedAt, outcome: 'OK' } };
    this.record(eventOf(ZENDESK_IMPORT_CONNECTED, this.ref(), { connectionId: this.id, subdomain: valid.subdomain }, ctx));
  }

  private ref() {
    return { type: AGGREGATE_TYPE, id: this.id, productId: null };
  }
}
