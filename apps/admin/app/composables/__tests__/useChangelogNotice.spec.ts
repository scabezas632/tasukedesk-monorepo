import { afterEach, describe, expect, it } from 'vitest';
import { nextTick, ref } from 'vue';
import type { ChangelogRelease } from '../../utils/changelog';
import { seenReleaseKey } from '../../utils/changelog-notice';
import { forgetChangelogNotice, useChangelogNotice } from '../useChangelogNotice';

const release = (version: string, announce = false): ChangelogRelease => ({
  version,
  date: '2026-12-04',
  changes: [{ area: 'desk', title: { es: 'Cambio', en: 'Change' }, text: { es: 'Texto.', en: 'Text.' } }],
  ...(announce ? { announce: true } : {}),
});
const RELEASES = [release('0.24.1'), release('0.24.0', true), release('0.23.0')];

const memoryStorage = (entries: Record<string, string> = {}) => {
  const values = new Map(Object.entries(entries));
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
};

afterEach(() => forgetChangelogNotice());

describe('useChangelogNotice', () => {
  it('says nothing until the agent is known', async () => {
    const agentId = ref<string | undefined>(undefined);
    const notice = useChangelogNotice({ agentId, releases: RELEASES, storage: memoryStorage({ [seenReleaseKey('a1')]: '0.23.0' }) });
    expect(notice.unseen.value).toBe(false);
    expect(notice.announcement.value).toBeNull();
    agentId.value = 'a1';
    await nextTick();
    expect(notice.unseen.value).toBe(true);
    expect(notice.announcement.value?.version).toBe('0.24.0');
  });

  it('closing the announcement keeps its release as seen: the announcement goes, «Nuevo» stays for the newer release', () => {
    const storage = memoryStorage({ [seenReleaseKey('a1')]: '0.23.0' });
    const notice = useChangelogNotice({ agentId: 'a1', releases: RELEASES, storage });
    notice.markSeen('0.24.0');
    expect(notice.announcement.value).toBeNull();
    expect(notice.unseen.value).toBe(true);
    expect(storage.values.get(seenReleaseKey('a1'))).toBe('0.24.0');
  });

  it('reading «Cambios recientes» sees every release, for every part of the panel that asks', () => {
    const storage = memoryStorage({ [seenReleaseKey('a1')]: '0.23.0' });
    const rail = useChangelogNotice({ agentId: 'a1', releases: RELEASES, storage });
    const page = useChangelogNotice({ agentId: 'a1', releases: RELEASES, storage });
    page.markAllSeen();
    expect(rail.unseen.value).toBe(false);
    expect(rail.announcement.value).toBeNull();
    expect(storage.values.get(seenReleaseKey('a1'))).toBe('0.24.1');
  });

  it('never moves the seen release back', () => {
    const storage = memoryStorage({ [seenReleaseKey('a1')]: '0.24.1' });
    useChangelogNotice({ agentId: 'a1', releases: RELEASES, storage }).markSeen('0.24.0');
    expect(storage.values.get(seenReleaseKey('a1'))).toBe('0.24.1');
  });

  it('never announces over «Cambios recientes» itself', () => {
    const path = ref('/changelog');
    const notice = useChangelogNotice({ agentId: 'a1', path, releases: RELEASES, storage: memoryStorage({ [seenReleaseKey('a1')]: '0.23.0' }) });
    expect(notice.announcement.value).toBeNull();
    path.value = '/inbox';
    expect(notice.announcement.value?.version).toBe('0.24.0');
  });

  it('keeps each agent apart in a shared browser', () => {
    const storage = memoryStorage({ [seenReleaseKey('a1')]: '0.24.1', [seenReleaseKey('a2')]: '0.23.0' });
    expect(useChangelogNotice({ agentId: 'a1', releases: RELEASES, storage }).unseen.value).toBe(false);
    expect(useChangelogNotice({ agentId: 'a2', releases: RELEASES, storage }).unseen.value).toBe(true);
  });

  it('does not announce again in this session when the browser keeps nothing', () => {
    const first = useChangelogNotice({ agentId: 'a1', releases: [release('0.24.0', true)], storage: null });
    expect(first.announcement.value?.version).toBe('0.24.0');
    first.markSeen('0.24.0');
    expect(useChangelogNotice({ agentId: 'a1', releases: [release('0.24.0', true)], storage: null }).announcement.value).toBeNull();
  });
});
