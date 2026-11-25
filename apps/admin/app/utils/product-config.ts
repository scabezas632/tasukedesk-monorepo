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

/**
 * Who can be added to the team: the active agents with at least AGENT in the product that are not members yet (ADR-0121 §4: a VIEWER, marked `assignable: false`, never belongs to a
 * team; no mark reads as assignable). The API still checks the role and the membership.
 */
export function memberCandidates(team: Team, agents: readonly ProductAgent[]): ProductAgent[] {
  return agents.filter((agent) => agent.active && agent.assignable !== false && !team.memberIds.includes(agent.id)).sort((a, b) => a.displayName.localeCompare(b.displayName));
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
  /** Where the keys come from (ADR-0023, ADR-0044): an address of a key set, or the public keys pasted in the form. */
  readonly keySource: 'JWKS' | 'PUBLIC_KEYS';
  readonly jwksUri: string;
  /** The public keys as pasted: a key set document (`{ "keys": [...] }`), a list of keys or one key, in JSON. */
  readonly publicKeys: string;
  /** The origins of the pages that may use the widget, one per line (ADR-0044). */
  readonly allowedOrigins: string;
  readonly algorithms: readonly string[];
}

export type IdentityField = 'issuer' | 'jwksUri' | 'publicKeys' | 'allowedOrigins' | 'algorithms';

/** What `identityDraft` sends: one key source, never both. */
export type IdentityRequest = Omit<ConfigureCustomerIdentityRequest, 'jwksUri' | 'publicKeys'> &
  ({ readonly jwksUri: string; readonly publicKeys?: never } | { readonly publicKeys: ReadonlyArray<Record<string, unknown>>; readonly jwksUri?: never });

const MAX_PUBLIC_KEYS = 5;
const MAX_ORIGINS = 20;
/** An origin as a person types it: a scheme, a host and maybe a port, nothing after. The API normalizes and decides which are allowed. */
const ORIGIN = /^https?:\/\/[^/\s?#*]+$/i;

/** The pasted keys as a list of JWK objects with a `kid`, or `undefined` when it is not one to five of them. Only the shape: the API decides what a usable public key is. */
function pastedKeys(text: string): Array<Record<string, unknown>> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  const list = Array.isArray(parsed) ? parsed : record(parsed) && Array.isArray(parsed['keys']) ? (parsed['keys'] as unknown[]) : [parsed];
  if (list.length === 0 || list.length > MAX_PUBLIC_KEYS) return undefined;
  return list.every((key) => record(key) && typeof key['kid'] === 'string' && key['kid'] !== '') ? (list as Array<Record<string, unknown>>) : undefined;
}

/** The customer identity as typed, ready to send: trimmed, with one key source. Only the shape; the API decides what is acceptable and names the field it refuses. */
export function identityDraft(draft: IdentityDraft): { readonly ok: true; readonly value: IdentityRequest } | { readonly ok: false; readonly field: IdentityField } {
  const issuer = draft.issuer.trim();
  if (issuer === '' || issuer.length > 255) return { ok: false, field: 'issuer' };
  let source: { readonly jwksUri: string } | { readonly publicKeys: Array<Record<string, unknown>> };
  if (draft.keySource === 'PUBLIC_KEYS') {
    const publicKeys = pastedKeys(draft.publicKeys.trim());
    if (publicKeys === undefined) return { ok: false, field: 'publicKeys' };
    source = { publicKeys };
  } else {
    const jwksUri = draft.jwksUri.trim();
    if (jwksUri === '' || jwksUri.length > 2048) return { ok: false, field: 'jwksUri' };
    try {
      const url = new URL(jwksUri);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, field: 'jwksUri' };
    } catch {
      return { ok: false, field: 'jwksUri' };
    }
    source = { jwksUri };
  }
  // One trailing slash, as an address bar shows an origin, is dropped: an origin has no path, and the API would refuse it.
  // A capture group, not a lookbehind: a lookbehind does not parse in every browser the panel supports (Safari before 16.4).
  const allowedOrigins = draft.allowedOrigins.split('\n').map((line) => line.trim().replace(/^(https?:\/\/[^/]+)\/$/i, '$1')).filter((line) => line !== '');
  if (allowedOrigins.length > MAX_ORIGINS || !allowedOrigins.every((origin) => ORIGIN.test(origin))) return { ok: false, field: 'allowedOrigins' };
  // The API reads a field that is left out as "all of them" and refuses an empty list, so "none chosen" means nothing to it: at least one is asked for, and the list is always sent.
  const algorithms = IDENTITY_ALGORITHMS.filter((algorithm) => draft.algorithms.includes(algorithm));
  if (algorithms.length === 0) return { ok: false, field: 'algorithms' };
  return { ok: true, value: { issuer, ...source, algorithms, allowedOrigins } };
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
