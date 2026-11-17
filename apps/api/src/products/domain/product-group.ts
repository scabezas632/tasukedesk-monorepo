import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { parseWidgetAppearance, sameWidgetAppearance } from '../../shared/kernel/widget-appearance.js';
import type { WidgetAppearanceOptions } from '../../shared/kernel/widget-appearance.js';
import { parseCustomerIdentity } from './customer-identity.js';
import type { CustomerIdentity, CustomerIdentityInput, CustomerPublicKey } from './customer-identity.js';
import { InvalidWidgetAppearanceError } from './product.errors.js';
import type { InvalidCustomerIdentityError } from './product.errors.js';
import type { StoredCustomerIdentity } from './product.js';
import { topicNameKey } from './topic-tree.js';
import {
  AliasLabelTakenError,
  AliasLimitReachedError,
  AliasNotFoundError,
  AliasProductNotInGroupError,
  InvalidProductGroupDataError,
  ProductGroupMemberAlreadyExistsError,
  ProductGroupMemberLimitReachedError,
  ProductGroupMemberNotFoundError,
} from './product-group.errors.js';

/**
 * ADR-0116 §6: what the customer chooses first in the widget of a group. It points to one product of the group and one of its level-1 topics; the label is what the
 * customer reads (by default the topic's name, set by the use case). Configuration written by an administrator, never in events or logs.
 */
export interface ProductGroupAlias {
  id: string;
  productId: string;
  /** A level-1 topic of `productId`. The aggregate cannot see the topic tree: the use case checks the level and the product. */
  topicId: string;
  label: string;
}

export interface ProductGroupSnapshot {
  id: string;
  version: number;
  /** Free text chosen by a TENANT_ADMIN: never in events or logs. */
  name: string;
  /** The product ids the group offers, in the order they were added (ADR-0116 §4). A product may belong to several groups. */
  members: string[];
  /** ADR-0116 §1: the same shape as a product's (ADR-0023). `null` until a TENANT_ADMIN configures it: no customer token is accepted before. */
  customerIdentity: StoredCustomerIdentity | null;
  /** ADR-0116 §5: the group's own widget options, inherited option by option from the organization (ADR-0107 §22). `null` until configured. */
  widgetAppearance: WidgetAppearanceOptions | null;
  /** In the order the administrator gave them; the widget shows them in it (ADR-0116 §6). */
  aliases: ProductGroupAlias[];
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateProductGroupInput {
  readonly name: string;
}

export interface AddAliasInput {
  readonly productId: string;
  readonly topicId: string;
  readonly label: string;
}

/** What decides whether an alias is offered (ADR-0116 §10): the products that are active and the level-1 topics that are not archived, as the use case knows them. */
export interface AliasAvailability {
  readonly activeProductIds: ReadonlySet<string>;
  readonly activeTopicIds: ReadonlySet<string>;
}

export const PRODUCT_GROUP_CREATED = 'products.product-group-created';
export const PRODUCT_GROUP_RENAMED = 'products.product-group-renamed';
export const PRODUCT_GROUP_DELETED = 'products.product-group-deleted';
export const PRODUCT_GROUP_MEMBER_ADDED = 'products.product-group-member-added';
export const PRODUCT_GROUP_MEMBER_REMOVED = 'products.product-group-member-removed';
export const PRODUCT_GROUP_CUSTOMER_IDENTITY_CONFIGURED = 'products.product-group-customer-identity-configured';
export const PRODUCT_GROUP_WIDGET_APPEARANCE_CONFIGURED = 'products.product-group-widget-appearance-configured';
export const PRODUCT_GROUP_ALIAS_ADDED = 'products.product-group-alias-added';
export const PRODUCT_GROUP_ALIAS_RENAMED = 'products.product-group-alias-renamed';
export const PRODUCT_GROUP_ALIAS_REMOVED = 'products.product-group-alias-removed';
export const PRODUCT_GROUP_ALIASES_REORDERED = 'products.product-group-aliases-reordered';

/** A group joins the products one organization shows its customers through one widget: a few, never the whole catalog of a large installation. */
export const MAX_GROUP_MEMBERS = 50;
/** The first selector of the widget lists every offered alias: beyond fifty it stops being a choice a customer can scan. */
export const MAX_GROUP_ALIASES = 50;

/** The same limit as a product's name and a topic's name (the default label of an alias is a topic's name). */
const MAX_TEXT = 100;
/** A text as it is kept and measured: no surrounding blanks, in one Unicode form. `undefined` when blank or over `MAX_TEXT` characters. */
const parseText = (raw: string): string | undefined => {
  const text = typeof raw === 'string' ? raw.trim().normalize('NFC') : '';
  return text === '' || characterCount(text) > MAX_TEXT ? undefined : text;
};
/** An id compared in one letter case, so the same id typed in upper case finds the same member or alias. */
const idOf = (raw: string): string => (typeof raw === 'string' ? (canonicalUuid(raw) ?? raw) : '');

const copyAlias = (alias: ProductGroupAlias): ProductGroupAlias => ({ id: alias.id, productId: alias.productId, topicId: alias.topicId, label: alias.label });
const copyIdentity = (identity: StoredCustomerIdentity | null): StoredCustomerIdentity | null =>
  identity === null ? null : { ...identity, publicKeys: identity.publicKeys.map((key) => ({ ...key })), algorithms: [...identity.algorithms], allowedOrigins: [...identity.allowedOrigins] };
/** The modeled members of a public key (ADR-0023, ADR-0044): a member added to `CustomerPublicKey` and left out here fails the type check. */
const PUBLIC_KEY_MEMBERS = Object.keys({ kid: true, kty: true, crv: true, x: true, y: true, n: true, e: true } satisfies Record<keyof CustomerPublicKey, true>) as (keyof CustomerPublicKey)[];
const sameList = <T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean): boolean => a.length === b.length && a.every((x, i) => same(x, b[i] as T));
/**
 * The same configuration, member by member: what a group read back from storage holds may list its keys in another order or carry keys the domain does not model, so
 * neither the order of the keys nor an extra key makes two identities different.
 */
const sameIdentity = (a: CustomerIdentity | null, b: CustomerIdentity): boolean =>
  a !== null &&
  a.issuer === b.issuer &&
  a.jwksUri === b.jwksUri &&
  sameList(a.algorithms, b.algorithms, (x, y) => x === y) &&
  sameList(a.allowedOrigins, b.allowedOrigins, (x, y) => x === y) &&
  sameList(a.publicKeys, b.publicKeys, (x, y) => PUBLIC_KEY_MEMBERS.every((member) => x[member] === y[member]));
/** Plain data (strings, numbers, booleans, nested objects): a structured clone is a deep copy. */
const copyAppearance = (appearance: WidgetAppearanceOptions | null): WidgetAppearanceOptions | null => (appearance === null ? null : structuredClone(appearance));

/**
 * An organization-level group of products (ADR-0116): one widget, mounted with `group-key`, that offers the aliases of its member products. It is its own aggregate and
 * references products and topics by id, so what spans aggregates (an issuer unique among products and groups, a product that is active, a topic that is level 1 and not
 * archived) is decided by the use cases and the repository. Events carry ids only; the aggregate belongs to no product (`productId: null`).
 */
export class ProductGroup extends AggregateRoot<string> {
  private deleted = false;

  private constructor(private state: ProductGroupSnapshot) {
    super(state.id, state.version);
  }

  static create(input: CreateProductGroupInput, ctx: DomainContext): Result<ProductGroup, InvalidProductGroupDataError> {
    const name = parseText(input.name);
    if (name === undefined) return Err(new InvalidProductGroupDataError('name'));
    const group = new ProductGroup({ id: ctx.nextId(), version: 0, name, members: [], customerIdentity: null, widgetAppearance: null, aliases: [], createdAt: ctx.now, updatedAt: ctx.now });
    group.emit(PRODUCT_GROUP_CREATED, {}, ctx);
    return Ok(group);
  }

  /** `customerIdentity` and `widgetAppearance` may be left out: a stored group that never configured them reads them as `null`. */
  static fromSnapshot(
    snapshot: Omit<ProductGroupSnapshot, 'customerIdentity' | 'widgetAppearance'> & { readonly customerIdentity?: StoredCustomerIdentity | null; readonly widgetAppearance?: WidgetAppearanceOptions | null },
  ): ProductGroup {
    return new ProductGroup({
      ...snapshot,
      members: [...snapshot.members],
      customerIdentity: copyIdentity(snapshot.customerIdentity ?? null),
      widgetAppearance: copyAppearance(snapshot.widgetAppearance ?? null),
      aliases: snapshot.aliases.map(copyAlias),
      createdAt: new Date(snapshot.createdAt),
      updatedAt: new Date(snapshot.updatedAt),
    });
  }

  get name(): string {
    return this.state.name;
  }

  get members(): readonly string[] {
    return [...this.state.members];
  }

  get aliases(): readonly ProductGroupAlias[] {
    return this.state.aliases.map(copyAlias);
  }

  get customerIdentity(): CustomerIdentity | null {
    return copyIdentity(this.state.customerIdentity);
  }

  /** The group's own widget options; empty (inherit everything from the organization) until configured. A copy. */
  get widgetAppearance(): WidgetAppearanceOptions {
    return copyAppearance(this.state.widgetAppearance) ?? {};
  }

  get createdAt(): Date {
    return new Date(this.state.createdAt);
  }

  get updatedAt(): Date {
    return new Date(this.state.updatedAt);
  }

  get isDeleted(): boolean {
    return this.deleted;
  }

  hasMember(productId: string): boolean {
    return this.state.members.includes(idOf(productId));
  }

  /** With the rules of its creation (trimmed, NFC, 1 to 100 characters). Idempotent; the event carries the id only. */
  rename(name: string, ctx: DomainContext): Result<void, InvalidProductGroupDataError> {
    const next = parseText(name);
    if (next === undefined) return Err(new InvalidProductGroupDataError('name'));
    if (next === this.state.name) return Ok(undefined);
    this.change({ name: next }, ctx);
    this.emit(PRODUCT_GROUP_RENAMED, {}, ctx);
    return Ok(undefined);
  }

  /** ADR-0116 §4: one more product the group offers. Whether the product exists in the organization is the use case's call. */
  addMember(productId: string, ctx: DomainContext): Result<void, InvalidProductGroupDataError | ProductGroupMemberAlreadyExistsError | ProductGroupMemberLimitReachedError> {
    const id = idOf(productId);
    if (!isCanonicalUuid(id)) return Err(new InvalidProductGroupDataError('productId'));
    if (this.state.members.includes(id)) return Err(new ProductGroupMemberAlreadyExistsError(this.id));
    if (this.state.members.length >= MAX_GROUP_MEMBERS) return Err(new ProductGroupMemberLimitReachedError(MAX_GROUP_MEMBERS));
    this.change({ members: [...this.state.members, id] }, ctx);
    this.emit(PRODUCT_GROUP_MEMBER_ADDED, { productId: id }, ctx);
    return Ok(undefined);
  }

  /**
   * ADR-0116 §10: the product leaves the group and so do its aliases in it. Returns the ids of the aliases removed, so the use case pauses the automation rules that
   * name them (§14). Tickets that entered through the group keep their alias: nothing here touches them.
   */
  removeMember(productId: string, ctx: DomainContext): Result<{ readonly removedAliasIds: readonly string[] }, ProductGroupMemberNotFoundError> {
    const id = idOf(productId);
    if (!this.state.members.includes(id)) return Err(new ProductGroupMemberNotFoundError(this.id));
    const removedAliasIds = this.state.aliases.filter((alias) => alias.productId === id).map((alias) => alias.id);
    this.change({ members: this.state.members.filter((member) => member !== id), aliases: this.state.aliases.filter((alias) => alias.productId !== id) }, ctx);
    this.emit(PRODUCT_GROUP_MEMBER_REMOVED, { productId: id, removedAliasIds }, ctx);
    return Ok({ removedAliasIds });
  }

  /**
   * ADR-0116 §1 with the rules of ADR-0023 (`parseCustomerIdentity`, the reserved issuer included). Idempotent; the event says that it changed, never what it is.
   * Whether a product or another group already uses the issuer is the repository's call.
   */
  configureCustomerIdentity(input: CustomerIdentityInput, ctx: DomainContext): Result<void, InvalidCustomerIdentityError> {
    const parsed = parseCustomerIdentity(input);
    if (parsed.isErr()) return Err(parsed.unwrapErr());
    const next = parsed.unwrap();
    if (sameIdentity(this.state.customerIdentity, next)) return Ok(undefined);
    const stored = copyIdentity({ issuer: next.issuer, jwksUri: next.jwksUri, publicKeys: [...next.publicKeys], algorithms: [...next.algorithms], allowedOrigins: [...next.allowedOrigins] });
    this.change({ customerIdentity: stored }, ctx);
    this.emit(PRODUCT_GROUP_CUSTOMER_IDENTITY_CONFIGURED, {}, ctx);
    return Ok(undefined);
  }

  /**
   * ADR-0116 §5: replaces the group's own widget options with the input, parsed by the kernel (an option left out inherits again). Contrast and the resolution against
   * the organization are the use case's. Saving the same options, or none on a group that never had any, changes nothing.
   */
  configureWidgetAppearance(input: unknown, ctx: DomainContext): Result<void, InvalidWidgetAppearanceError> {
    const parsed = parseWidgetAppearance(input);
    if (parsed.isErr()) return Err(new InvalidWidgetAppearanceError(parsed.unwrapErr()));
    const next = parsed.unwrap();
    if (sameWidgetAppearance(this.widgetAppearance, next)) return Ok(undefined);
    this.change({ widgetAppearance: next }, ctx);
    this.emit(PRODUCT_GROUP_WIDGET_APPEARANCE_CONFIGURED, {}, ctx);
    return Ok(undefined);
  }

  /** ADR-0116 §6: a new alias, last in the order. Returns its id. The event names the product and the topic, never the label. */
  addAlias(
    input: AddAliasInput,
    ctx: DomainContext,
  ): Result<string, InvalidProductGroupDataError | AliasProductNotInGroupError | AliasLabelTakenError | AliasLimitReachedError> {
    const productId = idOf(input.productId);
    const topicId = idOf(input.topicId);
    if (!isCanonicalUuid(productId)) return Err(new InvalidProductGroupDataError('productId'));
    if (!isCanonicalUuid(topicId)) return Err(new InvalidProductGroupDataError('topicId'));
    const label = parseText(input.label);
    if (label === undefined) return Err(new InvalidProductGroupDataError('label'));
    if (!this.state.members.includes(productId)) return Err(new AliasProductNotInGroupError(this.id));
    if (this.aliasLabelled(label) !== undefined) return Err(new AliasLabelTakenError());
    if (this.state.aliases.length >= MAX_GROUP_ALIASES) return Err(new AliasLimitReachedError(MAX_GROUP_ALIASES));
    const id = ctx.nextId();
    this.change({ aliases: [...this.state.aliases, { id, productId, topicId, label }] }, ctx);
    this.emit(PRODUCT_GROUP_ALIAS_ADDED, { aliasId: id, productId, topicId }, ctx);
    return Ok(id);
  }

  /** The label of an alias, with the rules of `addAlias`. Tickets keep the label they stored (ADR-0116, Consecuencias). Idempotent. */
  renameAlias(aliasId: string, label: string, ctx: DomainContext): Result<void, AliasNotFoundError | InvalidProductGroupDataError | AliasLabelTakenError> {
    const alias = this.aliasById(aliasId);
    if (alias === undefined) return Err(new AliasNotFoundError(idOf(aliasId)));
    const next = parseText(label);
    if (next === undefined) return Err(new InvalidProductGroupDataError('label'));
    const holder = this.aliasLabelled(next);
    if (holder !== undefined && holder.id !== alias.id) return Err(new AliasLabelTakenError());
    if (next === alias.label) return Ok(undefined);
    this.change({ aliases: this.state.aliases.map((a) => (a.id === alias.id ? { ...a, label: next } : a)) }, ctx);
    this.emit(PRODUCT_GROUP_ALIAS_RENAMED, { aliasId: alias.id }, ctx);
    return Ok(undefined);
  }

  /** ADR-0116 §6: the whole new order, every alias exactly once. Idempotent. */
  reorderAliases(aliasIds: readonly string[], ctx: DomainContext): Result<void, InvalidProductGroupDataError> {
    const order = aliasIds.map(idOf);
    const current = this.state.aliases.map((alias) => alias.id);
    const isPermutation = order.length === current.length && new Set(order).size === order.length && order.every((id) => current.includes(id));
    if (!isPermutation) return Err(new InvalidProductGroupDataError('aliasIds'));
    if (order.every((id, i) => id === current[i])) return Ok(undefined);
    const byId = new Map(this.state.aliases.map((alias) => [alias.id, alias]));
    this.change({ aliases: order.map((id) => byId.get(id) as ProductGroupAlias) }, ctx);
    this.emit(PRODUCT_GROUP_ALIASES_REORDERED, { aliasIds: order }, ctx);
    return Ok(undefined);
  }

  removeAlias(aliasId: string, ctx: DomainContext): Result<void, AliasNotFoundError> {
    const alias = this.aliasById(aliasId);
    if (alias === undefined) return Err(new AliasNotFoundError(idOf(aliasId)));
    this.change({ aliases: this.state.aliases.filter((a) => a.id !== alias.id) }, ctx);
    this.emit(PRODUCT_GROUP_ALIAS_REMOVED, { aliasId: alias.id }, ctx);
    return Ok(undefined);
  }

  /** ADR-0116 §10 with ADR-0115 §2: a deleted topic takes its aliases with it. Returns their ids (none when no alias points to it), for the rules to pause (§14). */
  removeAliasesOfTopic(topicId: string, ctx: DomainContext): readonly string[] {
    const id = idOf(topicId);
    const removed = this.state.aliases.filter((alias) => alias.topicId === id).map((alias) => alias.id);
    if (removed.length === 0) return [];
    this.change({ aliases: this.state.aliases.filter((alias) => alias.topicId !== id) }, ctx);
    for (const aliasId of removed) this.emit(PRODUCT_GROUP_ALIAS_REMOVED, { aliasId }, ctx);
    return removed;
  }

  /** ADR-0116 §10: the aliases the widget offers, in order. One whose product is inactive or whose topic is archived is kept, not offered. */
  offeredAliases({ activeProductIds, activeTopicIds }: AliasAvailability): readonly ProductGroupAlias[] {
    return this.state.aliases.filter((alias) => activeProductIds.has(alias.productId) && activeTopicIds.has(alias.topicId)).map(copyAlias);
  }

  /** Decided by the delete use case; the repository removes the group on save. Idempotent; the event carries the id only. */
  delete(ctx: DomainContext): void {
    if (this.deleted) return;
    this.deleted = true;
    this.emit(PRODUCT_GROUP_DELETED, {}, ctx);
  }

  toSnapshot(): ProductGroupSnapshot {
    return {
      ...this.state,
      version: this.version,
      members: [...this.state.members],
      customerIdentity: copyIdentity(this.state.customerIdentity),
      widgetAppearance: copyAppearance(this.state.widgetAppearance),
      aliases: this.state.aliases.map(copyAlias),
      createdAt: new Date(this.state.createdAt),
      updatedAt: new Date(this.state.updatedAt),
    };
  }

  private aliasById(aliasId: string): ProductGroupAlias | undefined {
    const id = idOf(aliasId);
    return this.state.aliases.find((alias) => alias.id === id);
  }

  private aliasLabelled(label: string): ProductGroupAlias | undefined {
    const key = topicNameKey(label);
    return this.state.aliases.find((alias) => topicNameKey(alias.label) === key);
  }

  private change(patch: Partial<ProductGroupSnapshot>, ctx: DomainContext): void {
    this.state = { ...this.state, ...patch, updatedAt: ctx.now };
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'ProductGroup', id: this.id, productId: null }, { groupId: this.id, ...payload }, ctx));
  }
}
