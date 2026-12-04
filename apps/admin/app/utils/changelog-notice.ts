import { compareReleaseVersions } from './changelog';
import type { ChangelogRelease } from './changelog';
import { browserStorage } from './inbox-layout';
import type { LayoutStorage } from './inbox-layout';

/**
 * What the panel says about «Cambios recientes» on its own: «Nuevo» at the version in the rail, and the announcement of a release marked `announce`. Both come from the newest
 * release whose changes the agent has seen in this browser, kept under one key per agent, so two agents who share a browser keep their own. A convenience, like the view of a ticket
 * (ADR-0067 §9), never a preference of the account: another browser starts again.
 */
const RELEASE = /^\d+\.\d+\.\d+$/;

export const seenReleaseKey = (agentId: string): string => `tasuke.changelog.seen.${agentId}`;

/** The newest release whose changes the agent has seen here; nothing when there is none, the value is not a version, or the storage cannot be read. */
export function readSeenRelease(agentId: string, storage: LayoutStorage | null = browserStorage()): string | null {
  try {
    const value = storage?.getItem(seenReleaseKey(agentId)) ?? null;
    return value !== null && RELEASE.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** Keeps it in this browser. A storage that refuses it is not an error: the panel remembers it until the page is reloaded. */
export function storeSeenRelease(agentId: string, version: string, storage: LayoutStorage | null = browserStorage()): void {
  try {
    storage?.setItem(seenReleaseKey(agentId), version);
  } catch {
    // A convenience only: without a storage, «Nuevo» comes back on the next visit.
  }
}

/** The later of the release seen and one just seen: what has been seen never moves back. */
export const laterRelease = (seen: string | null, version: string): string => (seen !== null && compareReleaseVersions(seen, version) >= 0 ? seen : version);

/** «Nuevo»: the newest release is one the agent has not seen (an agent who has seen none has one to see). `releases` go newest first. */
export const hasUnseenRelease = (releases: readonly ChangelogRelease[], seen: string | null): boolean =>
  releases[0] !== undefined && (seen === null || compareReleaseVersions(releases[0].version, seen) > 0);

/**
 * The release to announce: the newest one marked `announce`, while the agent has not seen it. An agent who has seen none (new here, or a browser that keeps nothing) gets it only when
 * it is the newest release, so nobody meets the announcement of an old one. `releases` go newest first.
 */
export function releaseToAnnounce(releases: readonly ChangelogRelease[], seen: string | null): ChangelogRelease | null {
  const announced = releases.find((release) => release.announce === true);
  if (announced === undefined) return null;
  if (seen === null) return announced === releases[0] ? announced : null;
  return compareReleaseVersions(announced.version, seen) > 0 ? announced : null;
}
