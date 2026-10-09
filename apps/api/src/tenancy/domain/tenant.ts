import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidTenantDataError } from './tenant.errors.js';

export const TenantStatus = {
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED',
} as const;
export type TenantStatus = (typeof TenantStatus)[keyof typeof TenantStatus];

/**
 * Where the data of a tenant lives (ADR-0030 §2). Every tenant starts in the collections shared by small organizations; a database of its own is
 * another kind, added with the code that serves it (a cluster of its own needs an ADR first).
 */
export type TenantLocation = { readonly kind: 'SHARED' };

export interface TenantSnapshot {
  id: TenantId;
  version: number;
  /** The subdomain label of the organization's panel (ADR-0030 §7). */
  slug: string;
  status: TenantStatus;
  location: TenantLocation;
}

export interface CreateTenantInput {
  readonly id: TenantId;
  readonly slug: string;
}

/**
 * Subdomains no organization may take (ADR-0030 §7): the ones the product serves or may serve, the ones mail and certificate checks rely on, and
 * the ones that would read as the product itself. Adding one is cheap; removing one could hand a sensitive name to a customer.
 */
export const RESERVED_TENANT_SLUGS: ReadonlySet<string> = new Set([
  // ADR-0030 §7
  'www', 'app', 'api', 'admin', 'ops', 'console', 'status', 'docs', 'mail', 'help',
  // sign-in and the product's own surfaces
  'auth', 'login', 'sso', 'id', 'accounts', 'operator', 'panel', 'widget', 'tasuke', 'static', 'assets', 'cdn',
  // mail and domain validation
  'smtp', 'imap', 'pop', 'webmail', 'autoconfig', 'autodiscover', 'postmaster', 'hostmaster', 'webmaster', 'abuse', 'security',
  // environments and names that would mislead
  'support', 'billing', 'blog', 'dev', 'staging', 'test', 'internal', 'root', 'system', 'localhost',
]);

/** A lowercase DNS label (RFC 1123): 1 to 63 of a-z, 0-9 and hyphens, never starting or ending with one. */
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** RFC 5891 reserves hyphens in the third and fourth places for IDNA (`xn--`): such a label could display as another name. */
const isValidSlug = (slug: string): boolean => DNS_LABEL.test(slug) && slug.slice(2, 4) !== '--' && !RESERVED_TENANT_SLUGS.has(slug);

/**
 * An organization (ADR-0030: `Tenant` in the code, «organización» in the documentation), the isolation boundary above the product. Every piece of
 * data belongs to one. A self-hosted installation has a single, hidden default tenant. It records no events yet: no event contract exists for it,
 * and its only writer today is the seeder of the default tenant.
 */
export class Tenant extends AggregateRoot<TenantId> {
  private constructor(private readonly state: TenantSnapshot) {
    super(state.id, state.version);
  }

  /** The id is chosen by the caller: the default tenant has a fixed one, which every replica knows without asking. */
  static create(input: CreateTenantInput): Result<Tenant, InvalidTenantDataError> {
    if (!isCanonicalUuid(input.id)) return Err(new InvalidTenantDataError('id'));
    if (!isValidSlug(input.slug)) return Err(new InvalidTenantDataError('slug'));
    return Ok(new Tenant({ id: input.id, version: 0, slug: input.slug, status: TenantStatus.ACTIVE, location: { kind: 'SHARED' } }));
  }

  static fromSnapshot(snapshot: TenantSnapshot): Tenant {
    return new Tenant({ ...snapshot, location: { ...snapshot.location } });
  }

  get slug(): string {
    return this.state.slug;
  }

  get status(): TenantStatus {
    return this.state.status;
  }

  toSnapshot(): TenantSnapshot {
    return { ...this.state, location: { ...this.state.location } };
  }
}
