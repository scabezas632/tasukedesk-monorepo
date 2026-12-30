import { describe, expect, it } from 'vitest';
import type { ChangelogRelease } from '../changelog';
import { hasUnseenRelease, laterRelease, readSeenRelease, releaseToAnnounce, seenReleaseKey, storeSeenRelease } from '../changelog-notice';

const release = (version: string, announce = false): ChangelogRelease => ({
  version,
  date: '2026-12-04',
  changes: [{ area: 'desk', title: { es: 'Cambio', en: 'Change' }, text: { es: 'Texto.', en: 'Text.' } }],
  ...(announce ? { announce: true } : {}),
});

const memoryStorage = (entries: Record<string, string> = {}) => {
  const values = new Map(Object.entries(entries));
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
};

describe('the release an agent has seen, kept in this browser', () => {
  it('is kept under one key per agent', () => {
    const storage = memoryStorage();
    storeSeenRelease('a1', '0.22.0', storage);
    expect(storage.values.get(seenReleaseKey('a1'))).toBe('0.22.0');
    expect(seenReleaseKey('a1')).toBe('tasuke.changelog.seen.a1');
    expect(readSeenRelease('a1', storage)).toBe('0.22.0');
    expect(readSeenRelease('a2', storage)).toBeNull();
  });

  it('reads nothing from a value that is not a version, or from a storage that cannot be read', () => {
    expect(readSeenRelease('a1', memoryStorage({ [seenReleaseKey('a1')]: 'garbage' }))).toBeNull();
    expect(readSeenRelease('a1', null)).toBeNull();
    const refusing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(readSeenRelease('a1', refusing)).toBeNull();
    expect(() => storeSeenRelease('a1', '0.22.0', refusing)).not.toThrow();
  });

  it('never moves back', () => {
    expect(laterRelease(null, '0.21.0')).toBe('0.21.0');
    expect(laterRelease('0.21.0', '0.22.0')).toBe('0.22.0');
    expect(laterRelease('0.22.0', '0.21.0')).toBe('0.22.0');
    expect(laterRelease('0.10.0', '0.9.1')).toBe('0.10.0');
  });
});

describe('«Nuevo» at the version in the rail', () => {
  const releases = [release('0.23.0'), release('0.22.0')];

  it('shows while the newest release is one the agent has not seen', () => {
    expect(hasUnseenRelease(releases, '0.22.0')).toBe(true);
    expect(hasUnseenRelease(releases, null)).toBe(true);
  });

  it('goes once the agent has seen the newest release', () => {
    expect(hasUnseenRelease(releases, '0.23.0')).toBe(false);
    expect(hasUnseenRelease([], null)).toBe(false);
  });
});

describe('the announcement of a highlighted release', () => {
  it('is the newest release marked to announce, while the agent has not seen it', () => {
    const releases = [release('0.24.1'), release('0.24.0', true), release('0.23.0', true), release('0.22.0')];
    expect(releaseToAnnounce(releases, '0.22.0')?.version).toBe('0.24.0');
    expect(releaseToAnnounce(releases, '0.23.0')?.version).toBe('0.24.0');
  });

  it('is none once the agent has seen it, or when no release is marked', () => {
    expect(releaseToAnnounce([release('0.24.1'), release('0.24.0', true)], '0.24.0')).toBeNull();
    expect(releaseToAnnounce([release('0.24.1'), release('0.24.0', true)], '0.24.1')).toBeNull();
    expect(releaseToAnnounce([release('0.23.0'), release('0.22.0')], '0.21.0')).toBeNull();
  });

  it('reaches an agent who has seen none only when the release to announce is the newest one, so nobody meets an old announcement', () => {
    expect(releaseToAnnounce([release('0.24.0', true), release('0.23.0')], null)?.version).toBe('0.24.0');
    expect(releaseToAnnounce([release('0.30.0'), release('0.24.0', true)], null)).toBeNull();
  });
});
