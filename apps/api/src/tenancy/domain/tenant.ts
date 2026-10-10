import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { DEFAULT_TENANT_ID, DEFAULT_TENANT_SLUG } from '../../shared/kernel/default-tenant.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidTenantDataError } from './tenant.errors.js';

export const TenantStatus = {
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED',
} as const;
export type TenantStatus = (typeof TenantStatus)[keyof typeof TenantStatus];

/**
 * Where the data of a tenant lives (ADR-0030 §2): the collections shared by small organizations, or a database of its own on the same cluster, with the
 * same code and the same `tenantId` field. A cluster of its own needs an ADR first. Nothing moves a tenant from one to the other yet: moving one is moving
 * its data and updating the directory (the operator's, S10).
 */
export type TenantLocation = { readonly kind: 'SHARED' } | { readonly kind: 'DATABASE'; readonly database: string };

/** The databases of the server itself: no tenant's data may live in them. */
const SERVER_DATABASES: ReadonlySet<string> = new Set(['admin', 'local', 'config']);

/**
 * A database name every MongoDB deployment accepts: 1 to 63 of a-z, 0-9, `_` and `-`, starting with a letter or a digit. Lowercase only, because MongoDB
 * refuses two databases whose names differ only in case. Which name a tenant gets is the operator's decision; this only refuses one that cannot work.
 */
const DATABASE_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;

const isDatabaseName = (database: string): boolean => DATABASE_NAME.test(database) && !SERVER_DATABASES.has(database);

export interface TenantSnapshot {
  id: TenantId;
  version: number;
  /** The subdomain label of the organization's panel (ADR-0030 §7). */
  slug: string;
  /** What its agents read as the name of their organization (Q7): trimmed, 1 to 100 characters (decision of 2026-10-10). */
  name: string;
  status: TenantStatus;
  location: TenantLocation;
}

export interface CreateTenantInput {
  readonly id: TenantId;
  readonly slug: string;
  readonly name: string;
  /**
   * The database of its own its data lives in (ADR-0030 §2); left out, the shared location. No route sets it yet: only whoever creates a tenant for the
   * operator does (a seeder, a test), until the operator API (S10) decides who places a tenant and when.
   */
  readonly database?: string;
}

export const MAX_TENANT_NAME = 100;

/** The name as it is kept (trimmed), or `undefined` when it is empty or longer than allowed. */
const parseName = (raw: string): string | undefined => {
  const name = raw.trim();
  return name.length >= 1 && name.length <= MAX_TENANT_NAME ? name : undefined;
};

/**
 * Subdomains no organization may take (ADR-0030 §7): the ones the product serves or may serve, the ones mail and certificate checks rely on, and
 * the ones that would read as the product itself. Adding one is cheap; removing one could hand a sensitive name to a customer. An installation
 * extends it by configuration (`TENANT_RESERVED_SLUGS`, see `ReservedTenantSlugs`).
 */
export const RESERVED_TENANT_SLUGS: ReadonlySet<string> = new Set([
  // the default tenant's own: only `Tenant.createDefault()` uses it (decision of 2026-10-09)
  DEFAULT_TENANT_SLUG,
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
const isWellFormedSlug = (slug: string): boolean => DNS_LABEL.test(slug) && slug.slice(2, 4) !== '--';

/** The reserved subdomains of this installation: the built-in list plus the ones its configuration adds. It never removes a built-in one. */
export class ReservedTenantSlugs {
  private constructor(private readonly configured: ReadonlySet<string>) {}

  /** `configured` comes from validated configuration (`TENANT_RESERVED_SLUGS`). */
  static of(configured: Iterable<string>): ReservedTenantSlugs {
    return new ReservedTenantSlugs(new Set(configured));
  }

  has(slug: string): boolean {
    return RESERVED_TENANT_SLUGS.has(slug) || this.configured.has(slug);
  }
}

/**
 * An organization (ADR-0030: `Tenant` in the code, «organización» in the documentation), the isolation boundary above the product. Every piece of
 * data belongs to one. A self-hosted installation has a single, hidden default tenant. It records no events yet: no event contract exists for it,
 * and its only writer today is the seeder of the default tenant. A slug changes only by the operator, on request, and the old one stays reserved
 * (decision Q6); no behavior here changes it.
 */
export class Tenant extends AggregateRoot<TenantId> {
  private constructor(private readonly state: TenantSnapshot) {
    super(state.id, state.version);
  }

  /**
   * Any tenant but the default one. The reserved subdomains of the installation are a required argument, never a flag: no caller can create a
   * tenant on a reserved slug, `default` included.
   */
  static create(input: CreateTenantInput, reserved: ReservedTenantSlugs): Result<Tenant, InvalidTenantDataError> {
    if (!isCanonicalUuid(input.id)) return Err(new InvalidTenantDataError('id'));
    if (!isWellFormedSlug(input.slug) || reserved.has(input.slug)) return Err(new InvalidTenantDataError('slug'));
    const name = parseName(input.name);
    if (name === undefined) return Err(new InvalidTenantDataError('name'));
    if (input.database !== undefined && !isDatabaseName(input.database)) return Err(new InvalidTenantDataError('database'));
    return Ok(Tenant.active(input.id, input.slug, name, input.database === undefined ? { kind: 'SHARED' } : { kind: 'DATABASE', database: input.database }));
  }

  /** The default tenant of single mode, with its fixed id and its reserved slug: the only way to it, used by its seeder. Its name follows the same rule. */
  static createDefault(name: string): Result<Tenant, InvalidTenantDataError> {
    const parsed = parseName(name);
    return parsed === undefined ? Err(new InvalidTenantDataError('name')) : Ok(Tenant.active(DEFAULT_TENANT_ID, DEFAULT_TENANT_SLUG, parsed, { kind: 'SHARED' }));
  }

  private static active(id: TenantId, slug: string, name: string, location: TenantLocation): Tenant {
    return new Tenant({ id, version: 0, slug, name, status: TenantStatus.ACTIVE, location });
  }

  static fromSnapshot(snapshot: TenantSnapshot): Tenant {
    return new Tenant({ ...snapshot, location: { ...snapshot.location } });
  }

  get slug(): string {
    return this.state.slug;
  }

  get name(): string {
    return this.state.name;
  }

  get status(): TenantStatus {
    return this.state.status;
  }

  get location(): TenantLocation {
    return { ...this.state.location };
  }

  toSnapshot(): TenantSnapshot {
    return { ...this.state, location: { ...this.state.location } };
  }
}
