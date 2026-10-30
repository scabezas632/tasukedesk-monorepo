import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { stopProcess, waitFor, withDatabase } from './stack-support.js';

describe('withDatabase', () => {
  it.each([
    ['mongodb://127.0.0.1:27017/', 'mongodb://127.0.0.1:27017/seed'],
    ['mongodb://127.0.0.1:27017', 'mongodb://127.0.0.1:27017/seed'],
    ['mongodb://127.0.0.1:27017/?replicaSet=rs0', 'mongodb://127.0.0.1:27017/seed?replicaSet=rs0'],
    ['mongodb://127.0.0.1:27017/other?replicaSet=rs0', 'mongodb://127.0.0.1:27017/seed?replicaSet=rs0'],
    ['mongodb://user:pw@a:1,b:2/other', 'mongodb://user:pw@a:1,b:2/seed'],
  ])('puts the database in %s', (uri, expected) => {
    expect(withDatabase(uri, 'seed')).toBe(expected);
  });
});

describe('waitFor', () => {
  it('fails at once, naming the process, when it has exited', async () => {
    const started = Date.now();
    await expect(waitFor('api', 'http://127.0.0.1:1/health', { alive: () => false })).rejects.toThrow(/api exited/);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('gives up at the deadline', async () => {
    await expect(waitFor('api', 'http://127.0.0.1:1/health', { timeoutMs: 300 })).rejects.toThrow(/did not become ready/);
  });
});

describe('stopProcess', () => {
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  // Process groups and signals are POSIX: the dev stack does not run on Windows (`tools/dev.spec.mjs`).
  it.skipIf(process.platform === 'win32')('kills a process group that ignores SIGTERM once the grace has passed', async () => {
    const child = spawn('sh', ['-c', 'trap "" TERM; while true; do sleep 1; done'], { detached: true, stdio: 'ignore' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await stopProcess(child, 300);
    expect(child.pid !== undefined && alive(child.pid)).toBe(false);
  });

  it('returns at once for a process that already ended', async () => {
    const child = spawn('true', [], { stdio: 'ignore' });
    await new Promise((resolve) => child.once('exit', resolve));
    await stopProcess(child, 5000);
  });
});
