import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import {
  ComponentGroupLimitReachedError,
  ComponentGroupNameTakenError,
  ComponentGroupNotEmptyError,
  ComponentGroupNotFoundError,
  InvalidServiceCatalogDataError,
  ServiceComponentLimitReachedError,
  ServiceComponentNameTakenError,
  ServiceComponentNotFoundError,
} from './service-catalog.errors.js';
import type { VisibilityRequiredError, WidgetNotAvailableError } from './service-catalog.errors.js';
import { copyVisibility, isSeenIn, resolveVisibility, sameVisibility, sameWidget } from './visibility.js';
import type { Visibility, WidgetRef } from './visibility.js';

export const COMPONENT_GROUP_CREATED = 'bulletins.component-group-created';
export const COMPONENT_GROUP_CHANGED = 'bulletins.component-group-changed';
export const COMPONENT_GROUP_DELETED = 'bulletins.component-group-deleted';
export const COMPONENT_GROUP_ARCHIVED = 'bulletins.component-group-archived';
export const COMPONENT_CREATED = 'bulletins.component-created';
export const COMPONENT_CHANGED = 'bulletins.component-changed';
export const COMPONENT_DELETED = 'bulletins.component-deleted';
export const COMPONENT_ARCHIVED = 'bulletins.component-archived';
export const VISIBILITY_CHANGED = 'bulletins.visibility-changed';

export const MAX_COMPONENT_GROUPS = 20;
/** In a group, and among the components without one. */
export const MAX_COMPONENTS_PER_GROUP = 30;
const MAX_NAME = 100;
const MAX_DESCRIPTION = 300;

export interface ComponentGroupSnapshot {
  readonly id: string;
  /** Free text of an administrator: never in events or logs. */
  readonly name: string;
  readonly visibility: Visibility;
  /** Kept only so that the bulletins of its components can still name it (ADR-0173 §3). */
  readonly archived: boolean;
}

export interface ServiceComponentSnapshot {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  /** `null` for a component without a group. */
  readonly groupId: string | null;
  /** Its own, only without a group: inside one it is the group's (`null`). */
  readonly visibility: Visibility | null;
  /** Kept only so that its bulletins can still name it. */
  readonly archived: boolean;
}

export interface ServiceCatalogSnapshot {
  /** The tenant id: an organization has exactly one catalog. */
  readonly id: string;
  readonly version: number;
  /** In the order they are shown. */
  readonly groups: readonly ComponentGroupSnapshot[];
  /** In the order they are shown inside their group, or among the ones without one. */
  readonly components: readonly ServiceComponentSnapshot[];
}

export interface GroupInput {
  readonly name: string;
  /** Left out only on creation, when the organization does not have several widgets. */
  readonly visibility?: Visibility | undefined;
}

export interface ComponentInput {
  readonly name: string;
  readonly description?: string | undefined;
  readonly groupId: string | null;
  readonly visibility?: Visibility | undefined;
}

export type VisibilityError = InvalidServiceCatalogDataError | VisibilityRequiredError | WidgetNotAvailableError;

const cleanText = (text: string): string => text.trim().normalize('NFC');
/** What makes two names the same: letter case, accents and surrounding blanks do not count (ADR-0173 §3). */
const nameKey = (name: string): string => cleanText(name).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const parseName = (raw: string): Result<string, InvalidServiceCatalogDataError> => {
  const name = cleanText(raw);
  return name === '' || characterCount(name) > MAX_NAME ? Err(new InvalidServiceCatalogDataError('name')) : Ok(name);
};

const parseDescription = (raw: string | undefined): Result<string | null, InvalidServiceCatalogDataError> => {
  const text = raw === undefined ? '' : cleanText(raw);
  if (characterCount(text) > MAX_DESCRIPTION) return Err(new InvalidServiceCatalogDataError('description'));
  return Ok(text === '' ? null : text);
};

const copyGroup = (g: ComponentGroupSnapshot): ComponentGroupSnapshot => ({ ...g, visibility: copyVisibility(g.visibility) });
const copyComponent = (c: ServiceComponentSnapshot): ServiceComponentSnapshot => ({ ...c, visibility: c.visibility === null ? null : copyVisibility(c.visibility) });

/** A list reordered by the complete list of its ids; `undefined` for any other set. */
function inOrder<T extends { readonly id: string }>(current: readonly T[], ids: readonly string[]): T[] | undefined {
  const byId = new Map(current.map((entry) => [entry.id, entry]));
  if (ids.length !== current.length || new Set(ids).size !== ids.length || !ids.every((id) => byId.has(id))) return undefined;
  return ids.map((id) => byId.get(id) as T);
}

/** A stored document that does not satisfy this is corruption, never a business outcome: loading it throws. The message names the rule and nothing of the data. */
function assertSnapshotInvariants({ groups, components }: ServiceCatalogSnapshot): void {
  const broken = (rule: string): never => {
    throw new Error(`The service catalog snapshot breaks its invariants: ${rule}`);
  };
  const groupIds = new Set(groups.map((g) => g.id));
  if (groupIds.size !== groups.length || new Set(components.map((c) => c.id)).size !== components.length) broken('duplicated id');
  if (components.some((c) => c.groupId !== null && !groupIds.has(c.groupId))) broken('a component of a group that is not there');
  if (components.some((c) => (c.groupId === null) === (c.visibility === null))) broken('a visibility where the group decides, or none where it does not');
}

/**
 * The components of an organization, their groups and where each is seen (ADR-0173 §3): a single aggregate, because its rules span entries (unique names, limits, a
 * group with components is not deleted) and one document under optimistic concurrency keeps two writers from breaking them. Its id is the tenant's. Events carry ids only.
 */
export class ServiceCatalog extends AggregateRoot<string> {
  private changed = false;

  private constructor(private state: ServiceCatalogSnapshot) {
    super(state.id, state.version);
  }

  /** The catalog of an organization that has none yet: version 0, nothing recorded (the first change is what stores it). */
  static open(tenantId: string): ServiceCatalog {
    return new ServiceCatalog({ id: tenantId, version: 0, groups: [], components: [] });
  }

  static fromSnapshot(snapshot: ServiceCatalogSnapshot): ServiceCatalog {
    assertSnapshotInvariants(snapshot);
    return new ServiceCatalog({ ...snapshot, groups: snapshot.groups.map(copyGroup), components: snapshot.components.map(copyComponent) });
  }

  /** Whether something changed since it was loaded: a reorder changes it and records nothing. */
  get hasChanges(): boolean {
    return this.changed;
  }

  toSnapshot(): ServiceCatalogSnapshot {
    return { id: this.id, version: this.version, groups: this.state.groups.map(copyGroup), components: this.state.components.map(copyComponent) };
  }

  /** Whether a bulletin may name it from now on. */
  isActive(componentId: string): boolean {
    return this.component(componentId) !== undefined;
  }

  /** How a component is named, also an archived one; `undefined` for one that is not here. */
  describe(componentId: string): { readonly name: string; readonly groupName: string | null; readonly archived: boolean } | undefined {
    const component = this.state.components.find((c) => c.id === componentId);
    if (component === undefined) return undefined;
    return { name: component.name, groupName: this.state.groups.find((g) => g.id === component.groupId)?.name ?? null, archived: component.archived };
  }

  /** Where a component is seen, also an archived one: its group's choice, or its own; `undefined` for one that is not here. */
  effectiveVisibility(componentId: string): Visibility | undefined {
    const component = this.state.components.find((c) => c.id === componentId);
    return component === undefined ? undefined : copyVisibility(this.visibilityOf(component));
  }

  createGroup(input: GroupInput, widgets: readonly WidgetRef[], ctx: DomainContext): Result<string, VisibilityError | ComponentGroupNameTakenError | ComponentGroupLimitReachedError> {
    const name = parseName(input.name);
    if (name.isErr()) return name;
    if (this.groupNamed(name.unwrap()) !== undefined) return Err(new ComponentGroupNameTakenError());
    if (this.activeGroups().length >= MAX_COMPONENT_GROUPS) return Err(new ComponentGroupLimitReachedError(MAX_COMPONENT_GROUPS));
    const visibility = resolveVisibility(input.visibility, undefined, widgets);
    if (visibility.isErr()) return visibility;
    const group = { id: ctx.nextId(), name: name.unwrap(), visibility: visibility.unwrap(), archived: false };
    this.change({ groups: [...this.state.groups, group] });
    this.emit(COMPONENT_GROUP_CREATED, { componentGroupId: group.id }, ctx);
    this.emitVisibility({ componentGroupId: group.id }, group.visibility, ctx); // the first choice is audited too: it is the one that may show one system to another's customers
    return Ok(group.id);
  }

  updateGroup(
    groupId: string,
    input: Required<GroupInput>,
    widgets: readonly WidgetRef[],
    ctx: DomainContext,
  ): Result<void, VisibilityError | ComponentGroupNotFoundError | ComponentGroupNameTakenError> {
    const group = this.group(groupId);
    if (group === undefined) return Err(new ComponentGroupNotFoundError());
    const name = parseName(input.name);
    if (name.isErr()) return name;
    const holder = this.groupNamed(name.unwrap());
    if (holder !== undefined && holder.id !== group.id) return Err(new ComponentGroupNameTakenError());
    const visibility = resolveVisibility(input.visibility, group.visibility, widgets);
    if (visibility.isErr()) return visibility;
    const renamed = name.unwrap() !== group.name;
    const moved = !sameVisibility(group.visibility, visibility.unwrap());
    if (!renamed && !moved) return Ok(undefined);
    this.change({ groups: this.state.groups.map((g) => (g.id === group.id ? { ...g, name: name.unwrap(), visibility: visibility.unwrap() } : g)) });
    if (renamed) this.emit(COMPONENT_GROUP_CHANGED, { componentGroupId: group.id }, ctx);
    if (moved) this.emitVisibility({ componentGroupId: group.id }, visibility.unwrap(), ctx);
    return Ok(undefined);
  }

  deleteGroup(groupId: string, ctx: DomainContext): Result<void, ComponentGroupNotFoundError | ComponentGroupNotEmptyError> {
    if (this.group(groupId) === undefined) return Err(new ComponentGroupNotFoundError());
    if (this.componentsOf(groupId).length > 0) return Err(new ComponentGroupNotEmptyError());
    if (this.state.components.some((c) => c.groupId === groupId)) {
      // What is left in it was archived: their bulletins still name the group.
      this.change({ groups: this.state.groups.map((g) => (g.id === groupId ? { ...g, archived: true } : g)) });
      this.emit(COMPONENT_GROUP_ARCHIVED, { componentGroupId: groupId }, ctx);
      return Ok(undefined);
    }
    this.change({ groups: this.state.groups.filter((g) => g.id !== groupId) });
    this.emit(COMPONENT_GROUP_DELETED, { componentGroupId: groupId }, ctx);
    return Ok(undefined);
  }

  /** The complete list of the groups in their new order. Records nothing. */
  reorderGroups(groupIds: readonly string[]): Result<void, InvalidServiceCatalogDataError> {
    const current = this.activeGroups();
    const groups = inOrder(current, groupIds);
    if (groups === undefined) return Err(new InvalidServiceCatalogDataError('groupIds'));
    if (groups.some((group, i) => group.id !== current[i]?.id)) this.change({ groups: [...groups, ...this.state.groups.filter((g) => g.archived)] });
    return Ok(undefined);
  }

  createComponent(
    input: ComponentInput,
    widgets: readonly WidgetRef[],
    ctx: DomainContext,
  ): Result<string, VisibilityError | ServiceComponentNameTakenError | ServiceComponentLimitReachedError> {
    const built = this.build(ctx.nextId(), input, undefined, widgets);
    if (built.isErr()) return built;
    const component = built.unwrap();
    this.change({ components: [...this.state.components, component] });
    this.emit(COMPONENT_CREATED, { componentId: component.id, componentGroupId: component.groupId }, ctx);
    if (component.visibility !== null) this.emitVisibility({ componentId: component.id }, component.visibility, ctx);
    return Ok(component.id);
  }

  updateComponent(
    componentId: string,
    input: ComponentInput,
    widgets: readonly WidgetRef[],
    ctx: DomainContext,
  ): Result<void, VisibilityError | ServiceComponentNotFoundError | ServiceComponentNameTakenError | ServiceComponentLimitReachedError> {
    const current = this.component(componentId);
    if (current === undefined) return Err(new ServiceComponentNotFoundError());
    const built = this.build(current.id, input, current, widgets);
    if (built.isErr()) return built;
    const next = built.unwrap();
    const described = next.name !== current.name || next.description !== current.description || next.groupId !== current.groupId;
    const seen = this.visibilityOf(next);
    const moved = !sameVisibility(this.visibilityOf(current), seen);
    if (!described && !moved) return Ok(undefined);
    // A component that changes group goes to the end of its new one.
    const rest = next.groupId === current.groupId ? undefined : this.state.components.filter((c) => c.id !== current.id);
    this.change({ components: rest === undefined ? this.state.components.map((c) => (c.id === current.id ? next : c)) : [...rest, next] });
    if (described) this.emit(COMPONENT_CHANGED, { componentId: next.id, componentGroupId: next.groupId }, ctx);
    if (moved) this.emitVisibility({ componentId: next.id }, seen, ctx);
    return Ok(undefined);
  }

  /** `named`: whether a bulletin names it. One that is named is archived instead (ADR-0173 §3): it is not offered any more, and what was published still says its name. */
  deleteComponent(componentId: string, named: boolean, ctx: DomainContext): Result<void, ServiceComponentNotFoundError> {
    const component = this.component(componentId);
    if (component === undefined) return Err(new ServiceComponentNotFoundError());
    if (named) {
      this.change({ components: this.state.components.map((c) => (c.id === component.id ? { ...c, archived: true } : c)) });
      this.emit(COMPONENT_ARCHIVED, { componentId: component.id, componentGroupId: component.groupId }, ctx);
      return Ok(undefined);
    }
    this.change({ components: this.state.components.filter((c) => c.id !== component.id) });
    this.emit(COMPONENT_DELETED, { componentId: component.id, componentGroupId: component.groupId }, ctx);
    return Ok(undefined);
  }

  /** The complete list of the components of a group, or of those without one (`null`), in their new order. Records nothing. */
  reorderComponents(groupId: string | null, componentIds: readonly string[]): Result<void, InvalidServiceCatalogDataError> {
    if (groupId !== null && this.group(groupId) === undefined) return Err(new InvalidServiceCatalogDataError('groupId'));
    const current = this.componentsOf(groupId);
    const ordered = inOrder(current, componentIds);
    if (ordered === undefined) return Err(new InvalidServiceCatalogDataError('componentIds'));
    if (ordered.every((c, i) => c.id === current[i]?.id)) return Ok(undefined);
    let next = 0;
    this.change({ components: this.state.components.map((c) => (c.groupId === groupId && !c.archived ? (ordered[next++] as ServiceComponentSnapshot) : c)) });
    return Ok(undefined);
  }

  /** ADR-0173 §3: a deleted product or product group leaves every visibility; one left with none stays seen in none, never in every widget. Idempotent. */
  forgetWidget(widget: WidgetRef, ctx: DomainContext): void {
    const without = (visibility: Visibility): Visibility | undefined =>
      visibility.kind === 'SOME' && isSeenIn(visibility, widget) ? { kind: 'SOME', widgets: visibility.widgets.filter((w) => !sameWidget(w, widget)) } : undefined;
    const groups = this.state.groups.map((group) => {
      const visibility = without(group.visibility);
      if (visibility === undefined) return group;
      this.emitVisibility({ componentGroupId: group.id }, visibility, ctx);
      this.changed = true;
      return { ...group, visibility };
    });
    const components = this.state.components.map((component) => {
      const visibility = component.visibility === null ? undefined : without(component.visibility);
      if (visibility === undefined) return component;
      this.emitVisibility({ componentId: component.id }, visibility, ctx);
      this.changed = true;
      return { ...component, visibility };
    });
    this.state = { ...this.state, groups, components };
  }

  /** A component as it would be stored: its name, limit, group and visibility checked where it is going. */
  private build(
    id: string,
    input: ComponentInput,
    current: ServiceComponentSnapshot | undefined,
    widgets: readonly WidgetRef[],
  ): Result<ServiceComponentSnapshot, VisibilityError | ServiceComponentNameTakenError | ServiceComponentLimitReachedError> {
    const name = parseName(input.name);
    if (name.isErr()) return name;
    const description = parseDescription(input.description);
    if (description.isErr()) return description;
    const { groupId } = input;
    if (groupId !== null && this.group(groupId) === undefined) return Err(new InvalidServiceCatalogDataError('groupId'));
    if (groupId !== null && input.visibility !== undefined) return Err(new InvalidServiceCatalogDataError('visibility'));
    const others = this.componentsOf(groupId).filter((c) => c.id !== id);
    if (others.some((c) => nameKey(c.name) === nameKey(name.unwrap()))) return Err(new ServiceComponentNameTakenError());
    if (others.length >= MAX_COMPONENTS_PER_GROUP) return Err(new ServiceComponentLimitReachedError(MAX_COMPONENTS_PER_GROUP));
    let visibility: Visibility | null = null;
    if (groupId === null) {
      const stored = current?.visibility ?? undefined;
      // Without one of its own yet (new, or leaving a group) the rule of the creation applies; otherwise it keeps the one it has.
      if (input.visibility === undefined && stored !== undefined) visibility = stored;
      else {
        const resolved = resolveVisibility(input.visibility, stored, widgets);
        if (resolved.isErr()) return resolved;
        visibility = resolved.unwrap();
      }
    }
    return Ok({ id, name: name.unwrap(), description: description.unwrap(), groupId, visibility, archived: false });
  }

  private visibilityOf(component: ServiceComponentSnapshot): Visibility {
    return component.visibility ?? (this.state.groups.find((g) => g.id === component.groupId) as ComponentGroupSnapshot).visibility;
  }

  /** How many groups with something in them a widget shows: with more than one, its customers need the name of the group to tell two components apart. */
  groupsSeenIn(widget: WidgetRef): number {
    return this.activeGroups().filter((g) => isSeenIn(g.visibility, widget) && this.componentsOf(g.id).length > 0).length;
  }

  private activeGroups(): ComponentGroupSnapshot[] {
    return this.state.groups.filter((g) => !g.archived);
  }

  private group(groupId: string): ComponentGroupSnapshot | undefined {
    return this.state.groups.find((g) => g.id === groupId && !g.archived);
  }

  private component(componentId: string): ServiceComponentSnapshot | undefined {
    return this.state.components.find((c) => c.id === componentId && !c.archived);
  }

  /** Without the archived ones, which count for nothing. */
  private componentsOf(groupId: string | null): ServiceComponentSnapshot[] {
    return this.state.components.filter((c) => c.groupId === groupId && !c.archived);
  }

  private groupNamed(name: string): ComponentGroupSnapshot | undefined {
    return this.activeGroups().find((g) => nameKey(g.name) === nameKey(name));
  }

  private change(patch: Partial<ServiceCatalogSnapshot>): void {
    this.state = { ...this.state, ...patch };
    this.changed = true;
  }

  private emitVisibility(of: { componentGroupId: string } | { componentId: string }, visibility: Visibility, ctx: DomainContext): void {
    this.emit(VISIBILITY_CHANGED, { ...of, visibility: visibility.kind, widgetIds: visibility.kind === 'ALL' ? [] : visibility.widgets.map((w) => w.id) }, ctx);
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'ServiceCatalog', id: this.id, productId: null }, payload, ctx));
  }
}
