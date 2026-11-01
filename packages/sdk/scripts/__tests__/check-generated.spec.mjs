import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../check-generated.mjs', import.meta.url));

// Hooks export GIT_DIR and friends: the fixture repository must never see them.
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));

describe('check-generated.mjs', () => {
  let repo;
  const git = (...args) => execFileSync('git', args, { cwd: repo, env: cleanEnv, stdio: 'pipe' });
  const write = (file, content) => {
    mkdirSync(join(repo, file, '..'), { recursive: true });
    writeFileSync(join(repo, file), content);
  };
  const check = (cwd = 'pkg', path = 'src/generated') =>
    spawnSync('node', [script, path], { cwd: join(repo, cwd), env: cleanEnv, encoding: 'utf8' });

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'check-generated-'));
    git('init', '-q');
    git('config', 'user.email', 'test@example.test');
    git('config', 'user.name', 'Test');
    write('pkg/src/generated/a.ts', 'export const a = 1;\n');
    write('pkg/src/handwritten.ts', 'export const h = 1;\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'init');
  });

  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it('passes when the generated files match the index', () => {
    expect(check().status).toBe(0);
  });

  it('fails when a generated file was modified by the generator', () => {
    write('pkg/src/generated/a.ts', 'export const a = 2;\n');
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('src/generated/a.ts');
  });

  it('fails when the generator deleted a tracked file', () => {
    rmSync(join(repo, 'pkg/src/generated/a.ts'));
    expect(check().status).toBe(1);
  });

  it('fails when the generator created a file git does not know', () => {
    write('pkg/src/generated/new.ts', 'export const n = 1;\n');
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('src/generated/new.ts');
  });

  it('ignores changes outside the generated directory', () => {
    write('pkg/src/handwritten.ts', 'export const h = 2;\n');
    write('pkg/src/untracked.ts', 'export const u = 1;\n');
    write('other/file.ts', 'export const o = 1;\n');
    expect(check().status).toBe(0);
  });

  it('accepts generated files that are staged (the worktree matches the index)', () => {
    write('pkg/src/generated/new.ts', 'export const n = 1;\n');
    write('pkg/src/generated/a.ts', 'export const a = 2;\n');
    git('add', '-A');
    expect(check().status).toBe(0);
  });

  it('checks every path it is given, a single file too', () => {
    write('pkg/src/handwritten.ts', 'export const h = 2;\n');
    const result = spawnSync('node', [script, 'src/generated', 'src/handwritten.ts'], { cwd: join(repo, 'pkg'), env: cleanEnv, encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('src/handwritten.ts');
  });

  it('fails instead of passing silently when the path does not exist from the cwd', () => {
    const result = check('.', 'src/generated');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('src/generated');
  });
});
