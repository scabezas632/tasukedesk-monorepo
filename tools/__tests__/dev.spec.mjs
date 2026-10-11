import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { composeEnv, devIdpDiscoveryUrl, labelLines, unsupportedPlatformMessage, waitUntilReady } from '../dev.mjs';

// F80: dev.mjs stops its processes through POSIX process groups, which Windows does not have: it would leave them running.
describe('unsupportedPlatformMessage', () => {
  it('refuses Windows, pointing to the commands that start the stack one by one', () => {
    const message = unsupportedPlatformMessage('win32');
    expect(message).toMatch(/Windows/);
    for (const command of ['docker compose up -d mongo', 'corepack pnpm --filter dev-idp dev', 'corepack pnpm --filter api dev', 'corepack pnpm --filter admin dev']) {
      expect(message).toContain(command);
    }
  });

  it.each(['linux', 'darwin', 'freebsd'])('lets %s run', (platform) => {
    expect(unsupportedPlatformMessage(platform)).toBeUndefined();
  });

  it('exits non-zero on Windows with that message before it starts anything', () => {
    const script = fileURLToPath(new URL('../dev.mjs', import.meta.url));
    // process.exit() may cut a write to a pipe short (F84): the refusal sets the exit code and returns, so the marker of a forced exit never shows.
    const asWindows = `data:text/javascript,${encodeURIComponent('Object.defineProperty(process,"platform",{value:"win32"});const exit=process.exit.bind(process);process.exit=(code)=>{process.stderr.write("[forced exit]");exit(code)};')}`;
    const run = spawnSync(process.execPath, ['--import', asWindows, script], { encoding: 'utf8', env: { ...process.env, PATH: '' }, timeout: 20_000 });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(unsupportedPlatformMessage('win32'));
    expect(run.stderr).not.toContain('[forced exit]');
    expect(run.stdout).not.toMatch(/starting MongoDB/);
  });
});

describe('devIdpDiscoveryUrl', () => {
  it.each([
    ['the default port when nothing is set', {}, 'http://127.0.0.1:4010/oidc/.well-known/openid-configuration'],
    ['DEV_IDP_PORT when it is exported', { DEV_IDP_PORT: '4625' }, 'http://127.0.0.1:4625/oidc/.well-known/openid-configuration'],
    ['the default port when DEV_IDP_PORT is blank', { DEV_IDP_PORT: '  ' }, 'http://127.0.0.1:4010/oidc/.well-known/openid-configuration'],
    ['DEV_IDP_ISSUER over the port', { DEV_IDP_ISSUER: 'http://localhost:4999', DEV_IDP_PORT: '4625' }, 'http://localhost:4999/oidc/.well-known/openid-configuration'],
    ['DEV_IDP_ISSUER without its trailing slash', { DEV_IDP_ISSUER: 'http://localhost:4999/' }, 'http://localhost:4999/oidc/.well-known/openid-configuration'],
  ])('uses %s', (_case, env, expected) => {
    expect(devIdpDiscoveryUrl(env)).toBe(expected);
  });
});

describe('labelLines', () => {
  it('prefixes every complete line and keeps the unfinished tail for the next chunk', () => {
    expect(labelLines('[api] ', '', 'one\ntwo\nthr')).toEqual({ output: '[api] one\n[api] two\n', rest: 'thr' });
    expect(labelLines('[api] ', 'thr', 'ee\n')).toEqual({ output: '[api] three\n', rest: '' });
  });
});

/** A fake clock: `sleep` advances `now` instantly, so the tests never wait. */
const fakeClock = () => {
  let time = 0;
  return { now: () => time, sleep: async (ms) => { time += ms; } };
};

describe('waitUntilReady', () => {
  const url = 'http://127.0.0.1:4010/oidc/.well-known/openid-configuration';

  it('resolves once the url answers 200, after failed and refused attempts', async () => {
    const answers = [new Error('ECONNREFUSED'), { ok: false, status: 503 }, { ok: true, status: 200 }];
    const calls = [];
    const fetch = async (target) => {
      calls.push(target);
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    };

    await waitUntilReady({ name: 'dev-idp', url, fetch, ...fakeClock(), timeoutMs: 10_000, intervalMs: 500 });

    expect(calls).toEqual([url, url, url]);
  });

  it('fails naming the service and the url when it never answers within the timeout', async () => {
    const fetch = async () => { throw new Error('ECONNREFUSED'); };

    await expect(waitUntilReady({ name: 'dev-idp', url, fetch, ...fakeClock(), timeoutMs: 2_000, intervalMs: 500 }))
      .rejects.toThrow(`dev-idp did not answer at ${url} within 2s`);
  });

  it('stops waiting when its signal is aborted', async () => {
    const controller = new AbortController();
    const fetch = async () => { controller.abort(); return { ok: false, status: 503 }; };

    await expect(waitUntilReady({ name: 'dev-idp', url, fetch, ...fakeClock(), timeoutMs: 10_000, intervalMs: 500, signal: controller.signal }))
      .rejects.toThrow('stopped waiting for dev-idp');
  });
});

describe('composeEnv', () => {
  it('names the compose project after the main checkout when it is not set, so worktrees share its mongo', () => {
    expect(composeEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin', COMPOSE_PROJECT_NAME: 'tasukedesk-monorepo' });
  });

  it('keeps a compose project name that is already set', () => {
    expect(composeEnv({ COMPOSE_PROJECT_NAME: 'mine' })).toEqual({ COMPOSE_PROJECT_NAME: 'mine' });
  });
});
