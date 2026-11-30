import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { isLinearId } from './linear-ids.js';
import { LinearProductLinkInvalidError } from './linear.errors.js';

/** ADR-0124 §1: a product administrator linked the product to a team of the organization's Linear workspace. */
export const LINEAR_PRODUCT_LINKED = 'linear.product-linked';
/** The team, project, comment mode, content switches or status tables of the link changed. */
export const LINEAR_PRODUCT_LINK_CHANGED = 'linear.product-link-changed';
/** The product was unlinked: its new tickets create no issue. The repository deletes the link with this event. */
export const LINEAR_PRODUCT_UNLINKED = 'linear.product-unlinked';

export const LINEAR_PRODUCT_LINK_AGGREGATE = 'LinearProductLink';

/** ADR-0124 §3: what a comment written in Linear becomes in the ticket. An internal note by default. */
export type LinearCommentMode = 'INTERNAL_NOTE' | 'PUBLIC_REPLY';
export const LINEAR_COMMENT_MODES: readonly LinearCommentMode[] = ['INTERNAL_NOTE', 'PUBLIC_REPLY'];

/** ADR-0124 §4: what of Tasuke's text goes to Linear. Both off by default; each is turned on knowingly. */
export interface LinearContentSwitches {
  readonly publicMessages: boolean;
  readonly internalNotes: boolean;
}

/** ADR-0124 §6, Linear → Tasuke: a workflow state of the team and the status of the product it moves the ticket to. A state without a row does not sync. */
export interface LinearStateToStatus {
  readonly linearStateId: string;
  readonly statusId: string;
}

/** ADR-0124 §6, Tasuke → Linear: a status of the product and the workflow state of the team it moves the issue to. A status without a row does not sync. */
export interface StatusToLinearState {
  readonly statusId: string;
  readonly linearStateId: string;
}

/** The names are what Linear said when the link was saved, for display only: Tasuke acts by id. */
export interface LinearProductLinkSettings {
  /** The workspace the team belongs to, so a link to another workspace than the organization's current connection can be told apart. */
  readonly workspaceId: string;
  readonly team: { readonly id: string; readonly name: string; readonly key: string };
  readonly project: { readonly id: string; readonly name: string } | null;
  readonly commentMode: LinearCommentMode;
  readonly content: LinearContentSwitches;
  readonly statusesFromLinear: readonly LinearStateToStatus[];
  readonly statusesToLinear: readonly StatusToLinearState[];
}

export interface LinearProductLinkSnapshot {
  readonly id: string;
  readonly version: number;
  readonly productId: string;
  readonly settings: LinearProductLinkSettings;
  readonly linkedAt: Date;
  readonly linkedBy: string | null;
  readonly updatedAt: Date;
  readonly updatedBy: string | null;
}

const MAX_NAME_LENGTH = 256;
const MAX_KEY_LENGTH = 32;
/** Rows per table: far more than the workflow states of a team or the statuses of a product. */
export const MAX_STATUS_ROWS = 200;

const bounded = (value: string, max: number): string => value.trim().slice(0, max);

/** Canonical ids, trimmed bounded names (never empty: the panel shows them), tables sorted by their key; `undefined` when a rule is broken. */
function normalized(input: LinearProductLinkSettings): LinearProductLinkSettings | undefined {
  const { workspaceId, team, project, commentMode, content, statusesFromLinear, statusesToLinear } = input;
  if (!isLinearId(workspaceId) || !isLinearId(team.id) || (project !== null && !isLinearId(project.id))) return undefined;
  const teamName = bounded(team.name, MAX_NAME_LENGTH);
  const teamKey = bounded(team.key, MAX_KEY_LENGTH);
  const projectName = project === null ? null : bounded(project.name, MAX_NAME_LENGTH);
  if (teamName === '' || teamKey === '' || projectName === '') return undefined;
  if (!LINEAR_COMMENT_MODES.includes(commentMode) || statusesFromLinear.length > MAX_STATUS_ROWS || statusesToLinear.length > MAX_STATUS_ROWS) return undefined;
  const fromLinear: LinearStateToStatus[] = [];
  for (const row of statusesFromLinear) {
    const statusId = canonicalUuid(row.statusId);
    if (statusId === undefined || !isLinearId(row.linearStateId) || fromLinear.some((kept) => kept.linearStateId === row.linearStateId)) return undefined;
    fromLinear.push({ linearStateId: row.linearStateId, statusId });
  }
  const toLinear: StatusToLinearState[] = [];
  for (const row of statusesToLinear) {
    const statusId = canonicalUuid(row.statusId);
    if (statusId === undefined || !isLinearId(row.linearStateId) || toLinear.some((kept) => kept.statusId === statusId)) return undefined;
    toLinear.push({ statusId, linearStateId: row.linearStateId });
  }
  return {
    workspaceId,
    team: { id: team.id, name: teamName, key: teamKey },
    project: project === null || projectName === null ? null : { id: project.id, name: projectName },
    commentMode,
    content: { publicMessages: content.publicMessages, internalNotes: content.internalNotes },
    statusesFromLinear: fromLinear.sort((a, b) => a.linearStateId.localeCompare(b.linearStateId, 'en')),
    statusesToLinear: toLinear.sort((a, b) => a.statusId.localeCompare(b.statusId, 'en')),
  };
}

const copyOf = (s: LinearProductLinkSettings): LinearProductLinkSettings => ({
  ...s,
  team: { ...s.team },
  project: s.project === null ? null : { ...s.project },
  content: { ...s.content },
  statusesFromLinear: s.statusesFromLinear.map((row) => ({ ...row })),
  statusesToLinear: s.statusesToLinear.map((row) => ({ ...row })),
});

const agentOf = (ctx: DomainContext): string | null => (ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null);

/**
 * The link of one product to a team (and optionally a project) of the organization's Linear workspace (ADR-0124 §1), with how it syncs: what a comment
 * from Linear becomes (§3), which of Tasuke's text goes to Linear (§4) and the two status tables (§6). One per product. The domain checks the shape of
 * the settings; that the team, project and states are the workspace's and the statuses the product's is checked against them by the use case. Events
 * carry ids and switches, never a name.
 */
export class LinearProductLink extends AggregateRoot<string> {
  private unlinked = false;

  private constructor(private state: LinearProductLinkSnapshot) {
    super(state.id, state.version);
  }

  static link(productId: string, input: LinearProductLinkSettings, ctx: DomainContext): Result<LinearProductLink, LinearProductLinkInvalidError> {
    const settings = normalized(input);
    if (settings === undefined) return Err(new LinearProductLinkInvalidError('INVALID_SETTINGS'));
    const link = new LinearProductLink({ id: ctx.nextId(), version: 0, productId, settings, linkedAt: ctx.now, linkedBy: agentOf(ctx), updatedAt: ctx.now, updatedBy: agentOf(ctx) });
    link.record(eventOf(LINEAR_PRODUCT_LINKED, link.ref(), link.facts(), ctx));
    return Ok(link);
  }

  static fromSnapshot(snapshot: LinearProductLinkSnapshot): LinearProductLink {
    return new LinearProductLink({ ...snapshot, settings: copyOf(snapshot.settings) });
  }

  get productId(): string {
    return this.state.productId;
  }

  /** When the product was linked: a ticket opened before it never got an issue of its own (ADR-0124 §2). */
  get linkedAt(): Date {
    return this.state.linkedAt;
  }

  get settings(): LinearProductLinkSettings {
    return copyOf(this.state.settings);
  }

  /** Replaces the settings. `false` (nothing recorded) when they are the ones it has; invalid ones are refused and the link keeps its own. */
  change(input: LinearProductLinkSettings, ctx: DomainContext): Result<boolean, LinearProductLinkInvalidError> {
    const settings = normalized(input);
    if (settings === undefined) return Err(new LinearProductLinkInvalidError('INVALID_SETTINGS'));
    if (JSON.stringify(settings) === JSON.stringify(this.state.settings)) return Ok(false);
    this.state = { ...this.state, settings, updatedAt: ctx.now, updatedBy: agentOf(ctx) };
    this.record(eventOf(LINEAR_PRODUCT_LINK_CHANGED, this.ref(), this.facts(), ctx));
    return Ok(true);
  }

  /** Whether `unlink` recorded the unlinking: a repository deletes only such a link, so a delete always carries its event. */
  get unlinking(): boolean {
    return this.unlinked;
  }

  /** Records the unlinking; the repository deletes the link with this event. */
  unlink(ctx: DomainContext): void {
    this.unlinked = true;
    this.record(eventOf(LINEAR_PRODUCT_UNLINKED, this.ref(), { linkId: this.id, productId: this.state.productId, linearTeamId: this.state.settings.team.id }, ctx));
  }

  toSnapshot(): LinearProductLinkSnapshot {
    return { ...this.state, settings: copyOf(this.state.settings) };
  }

  private facts(): Record<string, unknown> {
    const { settings, productId } = this.state;
    return {
      linkId: this.id,
      productId,
      workspaceId: settings.workspaceId,
      linearTeamId: settings.team.id,
      linearProjectId: settings.project === null ? null : settings.project.id,
      commentMode: settings.commentMode,
      publicMessages: settings.content.publicMessages,
      internalNotes: settings.content.internalNotes,
    };
  }

  private ref() {
    return { type: LINEAR_PRODUCT_LINK_AGGREGATE, id: this.id, productId: this.state.productId };
  }
}
