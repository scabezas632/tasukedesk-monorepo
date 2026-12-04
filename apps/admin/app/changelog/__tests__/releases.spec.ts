import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compareReleaseVersions } from '../../utils/changelog';
import { RELEASES } from '../releases';

/** The release notes of every published version (docs/17): each one has a heading `## X.Y.Z — YYYY-MM-DD`. */
const NOTES = readFileSync(fileURLToPath(new URL('../../../../../docs/17-notas-de-version.md', import.meta.url)), 'utf8');
const PUBLISHED = [...NOTES.matchAll(/^## (\d+\.\d+\.\d+) — (\d{4}-\d{2}-\d{2})$/gm)].map(([, version, date]) => ({ version, date }));

const texts = RELEASES.flatMap((release) => release.changes.flatMap((change) => [change.title, change.text]));

describe('the changelog of the panel («Cambios recientes»)', () => {
  it('has an entry for every version of the release notes, on the same day', () => {
    expect(PUBLISHED.length).toBeGreaterThan(0);
    expect(RELEASES.map(({ version, date }) => ({ version, date }))).toEqual(PUBLISHED);
  });

  it('lists the releases newest first, each one once', () => {
    const versions = RELEASES.map((release) => release.version);
    expect(new Set(versions).size).toBe(versions.length);
    expect([...versions].sort((a, b) => compareReleaseVersions(b, a))).toEqual(versions);
  });

  it('says at least one change for every release', () => {
    expect(RELEASES.filter((release) => release.changes.length === 0).map((release) => release.version)).toEqual([]);
  });

  it('writes every title and text in Spanish and in English, never blank', () => {
    const blank = texts.flatMap((text) => [text.es, text.en]).filter((value) => value.trim() === '' || value !== value.trim());
    expect(blank).toEqual([]);
  });
});

describe('compareReleaseVersions', () => {
  it('orders versions by their numbers, not as text', () => {
    expect(compareReleaseVersions('0.10.0', '0.9.1')).toBeGreaterThan(0);
    expect(compareReleaseVersions('0.9.1', '0.10.0')).toBeLessThan(0);
    expect(compareReleaseVersions('1.0.0', '0.22.0')).toBeGreaterThan(0);
    expect(compareReleaseVersions('0.16.2', '0.16.2')).toBe(0);
  });
});
