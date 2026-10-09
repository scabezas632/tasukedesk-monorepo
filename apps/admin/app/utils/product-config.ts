import type { ConfigureCustomerIdentityRequest, ProductAgent, Status, StatusCategory, Team } from '@tasuke/sdk';

/** The six fixed categories (golden rule 5), in the order a ticket travels through them. */
export const CATEGORY_ORDER: readonly StatusCategory[] = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'];

const byName = (a: { readonly name: string }, b: { readonly name: string }): number => a.name.localeCompare(b.name);

/** The catalog by category. Every category is there, empty ones too, so none can be missed; inside it the active statuses come first by name and the archived ones last. */
export function statusGroups(statuses: readonly Status[]): Array<{ readonly category: StatusCategory; readonly statuses: Status[] }> {
  return CATEGORY_ORDER.map((category) => {
    const inCategory = statuses.filter((status) => status.category === category);
    return { category, statuses: [...inCategory.filter((status) => !status.archived).sort(byName), ...inCategory.filter((status) => status.archived).sort(byName)] };
  });
}

export interface StatusActions {
  readonly rename: boolean;
  readonly archive: boolean;
  readonly makeDefault: boolean;
}

/**
 * What the panel offers on a status. It hides what the API would refuse for certain (an archived status changes nothing; the default status and one with a sync role are not archived);
 * what depends on the rest of the catalog or the workflow (the last active status of a category, a status the workflow uses) is the API's to refuse, and is shown as it answers.
 */
export function statusActions(status: Status, defaultNewStatusId: string): StatusActions {
  if (status.archived) return { rename: false, archive: false, makeDefault: false };
  const isDefault = status.id === defaultNewStatusId;
  return { rename: true, archive: !isDefault && status.syncRole === null, makeDefault: status.category === 'NEW' && !isDefault };
}

/** The teams by level and then by name: the help desk (level 1) leads. */
export function teamRows(teams: readonly Team[]): Team[] {
  return [...teams].sort((a, b) => a.level - b.level || byName(a, b));
}

export interface MemberView {
  readonly id: string;
  /** `undefined` for an id the directory cannot name: the screen shows a dash, never the id. */
  readonly name: string | undefined;
  readonly active: boolean;
}

export function memberViews(team: Team, agents: readonly ProductAgent[]): MemberView[] {
  return team.memberIds.map((id) => {
    const agent = agents.find((candidate) => candidate.id === id);
    return { id, name: agent?.displayName, active: agent?.active ?? false };
  });
}

/** Who can be added to the team: the active agents with a role in the product that are not members yet. The API still checks the role and the membership. */
export function memberCandidates(team: Team, agents: readonly ProductAgent[]): ProductAgent[] {
  return agents.filter((agent) => agent.active && !team.memberIds.includes(agent.id)).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export const MAX_NAME_LENGTH = 100;

/** How long a name is for a person and for the API (product decision, 2026-10-09): its characters (code points), not the UTF-16 units of `length`. */
export const characterCount = (text: string): number => [...text].length;

/** The name of a status, a topic or a team: trimmed and in NFC, as the API keeps it, 1 to 100 characters. */
export function cleanName(text: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: 'EMPTY' | 'TOO_LONG' } {
  const value = text.trim().normalize('NFC');
  if (value === '') return { ok: false, reason: 'EMPTY' };
  return characterCount(value) > MAX_NAME_LENGTH ? { ok: false, reason: 'TOO_LONG' } : { ok: true, value };
}

/** The level of a team as typed: a whole number from 1 that is safe to send. */
export function levelValue(text: string): number | undefined {
  const value = text.trim();
  if (!/^[0-9]+$/.test(value)) return undefined;
  const level = Number(value);
  return Number.isSafeInteger(level) && level >= 1 ? level : undefined;
}

export const IDENTITY_ALGORITHMS = ['ES256', 'RS256', 'EdDSA'] as const;

export interface IdentityDraft {
  readonly issuer: string;
  readonly jwksUri: string;
  readonly algorithms: readonly string[];
}

/** The customer identity as typed, ready to send: trimmed, with the keys address a web one. Only the shape; the API decides what is acceptable and names the field it refuses. */
export function identityDraft(draft: IdentityDraft): { readonly ok: true; readonly value: ConfigureCustomerIdentityRequest & { readonly jwksUri: string } } | { readonly ok: false; readonly field: 'issuer' | 'jwksUri' | 'algorithms' } {
  const issuer = draft.issuer.trim();
  if (issuer === '' || issuer.length > 255) return { ok: false, field: 'issuer' };
  const jwksUri = draft.jwksUri.trim();
  if (jwksUri === '' || jwksUri.length > 2048) return { ok: false, field: 'jwksUri' };
  try {
    const url = new URL(jwksUri);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, field: 'jwksUri' };
  } catch {
    return { ok: false, field: 'jwksUri' };
  }
  // The API reads a field that is left out as "all of them" and refuses an empty list, so "none chosen" means nothing to it: at least one is asked for, and the list is always sent.
  const algorithms = IDENTITY_ALGORITHMS.filter((algorithm) => draft.algorithms.includes(algorithm));
  if (algorithms.length === 0) return { ok: false, field: 'algorithms' };
  return { ok: true, value: { issuer, jwksUri, algorithms } };
}

export type ScreenState = { readonly state: 'ready' | 'loading' | 'forbidden' | 'noProduct' } | { readonly state: 'error'; readonly code: string };

export interface ScreenInput {
  readonly workspaceLoading: boolean;
  readonly workspaceError: string | undefined;
  readonly hasProduct: boolean;
  readonly entitled: boolean;
  readonly directoryError: string | undefined;
  readonly directoryReady: boolean;
}

/**
 * What a configuration screen shows before it can show the configuration. Who is not the administrator of the product is told so and the configuration is never asked about or shown
 * (their reads would be answered, ADR-0038, but the screen is for who changes it); the API still refuses every change that is not theirs.
 */
export function screenState(input: ScreenInput): ScreenState {
  if (input.workspaceError !== undefined) return { state: 'error', code: input.workspaceError };
  if (input.workspaceLoading) return { state: 'loading' };
  if (!input.hasProduct) return { state: 'noProduct' };
  if (!input.entitled) return { state: 'forbidden' };
  if (input.directoryError !== undefined) return { state: 'error', code: input.directoryError };
  return input.directoryReady ? { state: 'ready' } : { state: 'loading' };
}
