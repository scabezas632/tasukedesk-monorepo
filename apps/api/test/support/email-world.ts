import type { IntakeFailureStore } from '../../src/email/application/ports/intake-failure.store.js';
import type { MailboxAuthorizer, AuthorizationExchange, MailboxConnectionAttempt, MailboxConnectionAttemptStore, MailboxProductDirectory, ConnectionSecrets } from '../../src/email/application/ports/mailbox-connection.js';
import type { Mailbox, MailboxAccess } from '../../src/email/application/ports/mailbox.js';
import type { AgentActorRef } from '../../src/identity/application/actor-ref.assembler.js';
import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import { TEST_TENANT_ID } from './tenant.js';
import { createHash } from 'node:crypto';

export const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
export const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';

const agent = (agentId: string, overrides: Partial<AgentActorRef> = {}): AgentActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [], ...overrides });

/** The actors of the mailbox administration (ADR-0048 §2). */
export const actors = {
  tenantAdmin: agent('00000000-0000-7000-8000-00000000ad01', { tenantAdmin: true }),
  productAdmin: agent('00000000-0000-7000-8000-00000000ad02', { memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] }),
  supervisor: agent('00000000-0000-7000-8000-00000000ad03', { memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }),
  otherAdmin: agent('00000000-0000-7000-8000-00000000ad04', { memberships: [{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }] }),
} as const;

/** The products of the organization the mailbox use cases may name. */
export class FakeMailboxProducts implements MailboxProductDirectory {
  constructor(private readonly known: readonly string[] = [PRODUCT, OTHER_PRODUCT]) {}

  exists(productId: string): Promise<boolean> {
    return Promise.resolve(this.known.includes(productId));
  }
}

/** The provider's consent, played: `next` is what the exchange of the next code answers, and every exchange and revocation is remembered. */
export class FakeMailboxAuthorizer implements MailboxAuthorizer {
  configured = true;
  next: AuthorizationExchange = { kind: 'OK', refreshToken: '1//refresh-token', scope: 'https://www.googleapis.com/auth/gmail.modify' };
  readonly exchanges: Array<{ code: string; codeVerifier: string }> = [];
  readonly revoked: string[] = [];

  authorizationUrl(input: { readonly state: string; readonly codeChallenge: string; readonly loginHint: string }): string {
    const url = new URL('https://accounts.example.com/auth');
    url.searchParams.set('state', input.state);
    url.searchParams.set('code_challenge', input.codeChallenge);
    url.searchParams.set('login_hint', input.loginHint);
    return url.href;
  }

  exchange(input: { readonly code: string; readonly codeVerifier: string }): Promise<AuthorizationExchange> {
    this.exchanges.push({ ...input });
    return Promise.resolve(this.next);
  }

  revoke(refreshToken: string): Promise<void> {
    this.revoked.push(refreshToken);
    return Promise.resolve();
  }
}

export class InMemoryConnectionAttempts implements MailboxConnectionAttemptStore {
  readonly attempts = new Map<string, MailboxConnectionAttempt>();

  save(attempt: MailboxConnectionAttempt): Promise<void> {
    this.attempts.set(attempt.stateHash, attempt);
    return Promise.resolve();
  }

  consume(stateHash: string, agentId: string, now: Date): Promise<Option<MailboxConnectionAttempt>> {
    const attempt = this.attempts.get(stateHash);
    if (attempt?.agentId !== agentId) return Promise.resolve(None);
    this.attempts.delete(stateHash);
    return Promise.resolve(attempt === undefined || attempt.expiresAt.getTime() <= now.getTime() ? None : Some(attempt));
  }
}

/** Predictable values: the n-th random is `random-n`. */
export class FakeConnectionSecrets implements ConnectionSecrets {
  private count = 0;

  random(): string {
    this.count += 1;
    return `random-${String(this.count)}`;
  }

  challengeOf(verifier: string): string {
    return createHash('sha256').update(verifier).digest('base64url');
  }

  digestOf(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}

/** Builds a `Mailbox` whose every method fails the test unless the test gives it (`Partial` of the port). */
export function stubMailbox(methods: Partial<Mailbox>): Mailbox & { readonly calls: Array<{ method: string; access: MailboxAccess }> } {
  const calls: Array<{ method: string; access: MailboxAccess }> = [];
  const handler: ProxyHandler<object> = {
    get(_, name: string) {
      if (name === 'calls') return calls;
      const implementation = (methods as Record<string, ((...args: unknown[]) => unknown) | undefined>)[name];
      return (access: MailboxAccess, ...rest: unknown[]) => {
        calls.push({ method: name, access });
        if (implementation === undefined) throw new Error(`Mailbox.${name} was not expected`);
        return implementation(access, ...rest);
      };
    },
  };
  return new Proxy({}, handler) as Mailbox & { readonly calls: Array<{ method: string; access: MailboxAccess }> };
}

/** Intake failures by message, in memory. */
export class InMemoryIntakeFailures implements IntakeFailureStore {
  readonly counts = new Map<string, { attempts: number; since: Date }>();

  recordFailure(mailboxId: string, providerMessageId: string, now: Date): Promise<{ readonly attempts: number; readonly since: Date }> {
    const key = `${mailboxId}:${providerMessageId}`;
    const before = this.counts.get(key);
    const recorded = { attempts: (before?.attempts ?? 0) + 1, since: before?.since ?? now };
    this.counts.set(key, recorded);
    return Promise.resolve(recorded);
  }
}
