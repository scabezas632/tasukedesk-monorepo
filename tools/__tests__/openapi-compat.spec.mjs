import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OASDIFF_VERSION, oasdiffArguments, summaryOf } from '../openapi-compat.mjs';

describe('oasdiffArguments', () => {
  it('fails on errors and mounts the folder read-only', () => {
    const args = oasdiffArguments({ folder: '/tmp/x', ignoresAccepted: false });

    expect(args).toEqual([
      'run',
      '--rm',
      '-v',
      '/tmp/x:/o:ro',
      `tufin/oasdiff:v${OASDIFF_VERSION}`,
      'breaking',
      '/o/base.json',
      '/o/revision.json',
      '--fail-on',
      'ERR',
    ]);
  });

  it('ignores the accepted breaks only when the base tag has a list', () => {
    const args = oasdiffArguments({ folder: '/tmp/x', ignoresAccepted: true });

    expect(args.slice(-2)).toEqual(['--err-ignore', '/o/accepted.txt']);
  });
});

describe('OASDIFF_VERSION', () => {
  it('is the version the release gate runs', () => {
    const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');

    expect(workflow).toContain(`runs oasdiff v${OASDIFF_VERSION}`);
  });
});

describe('summaryOf', () => {
  it('names the list to review when the changes break the base', () => {
    expect(summaryOf({ tag: 'v0.6.0', status: 1 })).toContain('.github/oasdiff/accepted-breaks-v0.6.0.txt');
  });

  it('says the base is compatible when nothing breaks', () => {
    expect(summaryOf({ tag: 'v0.6.0', status: 0 })).toContain('compatible with v0.6.0');
  });
});
