// `corepack pnpm dev`: starts the whole local stack in order. MongoDB (docker compose, waits for its
// healthcheck), then the workspace packages the API and the panel depend on are built through turbo (a
// failure stops here), then tools/dev-idp (waits for its OIDC discovery document), then the API and the
// panel together. Ctrl+C stops every process it started; MongoDB keeps running in docker.
// Dependency-free on purpose: node built-ins only, so it runs before anything is built.
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { styleText } from 'node:util';

const DEFAULT_DEV_IDP_PORT = '4010';

/**
 * The OIDC discovery URL of tools/dev-idp, from the environment of this process only: `DEV_IDP_ISSUER`
 * when set, else `http://127.0.0.1:${DEV_IDP_PORT}` (4010 by default). tools/dev-idp/.env is not read,
 * so a custom port there must also be exported for this wait to find it.
 */
export const devIdpDiscoveryUrl = (env) => {
  const issuer = env.DEV_IDP_ISSUER?.trim() || `http://127.0.0.1:${env.DEV_IDP_PORT?.trim() || DEFAULT_DEV_IDP_PORT}`;
  return `${issuer.replace(/\/$/, '')}/oidc/.well-known/openid-configuration`;
};

/**
 * The environment of the `docker compose` call. Compose names its project after the folder, so a git
 * worktree would start a second mongo that collides on 27017; defaulting to the main checkout's project
 * name makes every worktree reuse the same container and volume. Never change this name: the existing
 * volume `tasukedesk-monorepo_mongo-data` would be orphaned.
 */
export const composeEnv = (env) => ({ ...env, COMPOSE_PROJECT_NAME: env.COMPOSE_PROJECT_NAME || 'tasukedesk-monorepo' });

/**
 * F80: this script stops what it started through POSIX process groups (detached children, signals to the
 * group), which Windows does not have: there it would leave the API and the panel running after Ctrl+C.
 * Answers why it refuses to start on `platform`, or `undefined` when it runs there.
 */
export const unsupportedPlatformMessage = (platform) =>
  platform === 'win32'
    ? 'corepack pnpm dev does not run on Windows: it stops its processes through POSIX process groups. ' +
      'Start the stack one by one instead (docs/09): `docker compose up -d mongo`, then `corepack pnpm --filter dev-idp dev`, ' +
      '`corepack pnpm --filter api dev` and `corepack pnpm --filter admin dev`, each in its own terminal.'
    : undefined;

/**
 * The `corepack pnpm` arguments that build what the API and the panel import from the workspace
 * (`@tasuke/contracts`, `@tasuke/sdk`, ...) and not the apps themselves: `pnpm --filter api dev` and
 * `pnpm --filter admin dev` never build their dependencies, so a fresh checkout or a stale `dist/` would
 * start them against missing or outdated packages. Turbo's cache makes it a no-op when nothing changed.
 */
export const dependencyBuildArgs = ['turbo', 'run', 'build', '--filter=api^...', '--filter=admin^...'];

/** Why the stack stops when that build ends with `code` or `signal`, with the command that reproduces it. */
export const buildFailureMessage = (code, signal) =>
  `building the packages the API and the panel depend on failed (${signal ?? `exit code ${code}`}); ` +
  `fix it and run \`corepack pnpm ${dependencyBuildArgs.join(' ')}\` to check`;

/** Prefixes every complete line of `chunk` with `label`; the unfinished tail comes back as `rest`. */
export const labelLines = (label, previousRest, chunk) => {
  const lines = (previousRest + chunk).split('\n');
  const rest = lines.pop();
  return { output: lines.map((line) => `${label}${line}\n`).join(''), rest };
};

/** Polls `url` until it answers 2xx; rejects naming `name` after `timeoutMs` or when `signal` aborts. */
export const waitUntilReady = async ({ name, url, fetch, now, sleep, timeoutMs, intervalMs, signal }) => {
  const deadline = now() + timeoutMs;
  for (;;) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Not listening yet: try again.
    }
    if (signal?.aborted) throw new Error(`stopped waiting for ${name}`);
    if (now() >= deadline) throw new Error(`${name} did not answer at ${url} within ${timeoutMs / 1000}s`);
    await sleep(intervalMs);
  }
};

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEV_IDP_TIMEOUT_MS = 60_000;
const STOP_GRACE_MS = 10_000;
const COLORS = { dev: 'gray', mongo: 'green', build: 'blue', 'dev-idp': 'magenta', api: 'cyan', admin: 'yellow' };
const WIDTH = Math.max(...Object.keys(COLORS).map((name) => name.length)) + 2;

const labelOf = (name) => styleText(COLORS[name], `[${name}]`.padEnd(WIDTH), { stream: process.stdout }) + ' ';
const log = (message) => process.stdout.write(`${labelOf('dev')}${message}\n`);

const pipeLabelled = (stream, name, target) => {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const labelled = labelLines(labelOf(name), rest, chunk);
    rest = labelled.rest;
    target.write(labelled.output);
  });
  stream.on('end', () => { if (rest) target.write(`${labelOf(name)}${rest}\n`); });
};

/** Runs `docker compose up -d --wait mongo`; rejects with a clear message when docker is missing or fails. */
const startMongo = () => new Promise((resolve, reject) => {
  const child = spawn('docker', ['compose', 'up', '-d', '--wait', 'mongo'], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: composeEnv(process.env),
  });
  pipeLabelled(child.stdout, 'mongo', process.stdout);
  pipeLabelled(child.stderr, 'mongo', process.stderr);
  child.on('error', (error) => reject(new Error(error.code === 'ENOENT'
    ? 'docker is not available: install Docker (with the compose plugin) or start MongoDB yourself'
    : `could not run docker: ${error.message}`)));
  child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(
    `docker compose up mongo failed (exit code ${code}); is the docker daemon running?`))));
});

const main = async () => {
  const unsupported = unsupportedPlatformMessage(process.platform);
  if (unsupported !== undefined) {
    // Before anything is spawned. No process.exit(): it may cut the write to a pipe short; the exit code is set and nothing else keeps the process alive.
    process.stderr.write(`${unsupported}\n`);
    process.exitCode = 1;
    return;
  }
  const children = new Map();
  const stopping = new AbortController();
  let mongoStarted = false;

  // Each child leads its own process group, so killing the group also stops the processes pnpm spawns.
  const signalGroup = (child, signal) => {
    try {
      process.kill(-child.pid, signal);
      return true;
    } catch {
      return false; // ESRCH: the whole group is gone.
    }
  };

  const stopAll = async (code) => {
    if (stopping.signal.aborted) return;
    stopping.abort();
    const running = [...children.values()];
    for (const child of running) signalGroup(child, 'SIGTERM');
    const deadline = Date.now() + STOP_GRACE_MS;
    while (running.some((child) => signalGroup(child, 0)) && Date.now() < deadline) await delay(100);
    for (const child of running) signalGroup(child, 'SIGKILL');
    log(mongoStarted ? 'stopped; MongoDB keeps running in docker (`docker compose stop mongo` stops it)' : 'stopped');
    process.exit(code);
  };

  const spawnPnpm = (name, args) => {
    const child = spawn('corepack', ['pnpm', ...args], {
      cwd: REPO_ROOT,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.stdout.isTTY ? { FORCE_COLOR: '1', ...process.env } : process.env,
    });
    children.set(name, child);
    pipeLabelled(child.stdout, name, process.stdout);
    pipeLabelled(child.stderr, name, process.stderr);
    return child;
  };

  // A long-running service: its exit, whatever the code, stops the stack.
  const run = (name, args) => {
    const child = spawnPnpm(name, args);
    child.on('error', (error) => { log(`could not start ${name}: ${error.message}`); void stopAll(1); });
    child.on('exit', (code, signal) => {
      if (stopping.signal.aborted) return;
      log(`${name} exited unexpectedly (${signal ?? `exit code ${code}`}); stopping the rest`);
      void stopAll(1);
    });
  };

  // A one-off step: resolves when it exits 0, rejects otherwise. It stays in `children` while it runs, so Ctrl+C stops it too.
  const runToCompletion = (name, args, failureMessage) => new Promise((resolve, reject) => {
    const child = spawnPnpm(name, args);
    child.on('error', (error) => { children.delete(name); reject(new Error(`could not start ${name}: ${error.message}`)); });
    child.on('exit', (code, signal) => {
      children.delete(name);
      if (code === 0) resolve();
      else reject(new Error(failureMessage(code, signal)));
    });
  });

  process.on('SIGINT', () => void stopAll(0));
  process.on('SIGTERM', () => void stopAll(0));

  try {
    log('starting MongoDB (docker compose up -d --wait mongo)');
    await startMongo();
    mongoStarted = true;
    if (stopping.signal.aborted) return;

    log(`building the packages the API and the panel depend on (corepack pnpm ${dependencyBuildArgs.join(' ')})`);
    await runToCompletion('build', dependencyBuildArgs, buildFailureMessage);
    if (stopping.signal.aborted) return;

    const url = devIdpDiscoveryUrl(process.env);
    log(`starting dev-idp and waiting for ${url}`);
    run('dev-idp', ['--filter', 'dev-idp', 'dev']);
    await waitUntilReady({
      name: 'dev-idp',
      url,
      fetch: (target) => fetch(target, { signal: AbortSignal.timeout(2_000) }),
      now: Date.now,
      sleep: (ms) => delay(ms),
      timeoutMs: DEV_IDP_TIMEOUT_MS,
      intervalMs: 500,
      signal: stopping.signal,
    });

    if (stopping.signal.aborted) return;
    log('dev-idp is ready; starting the API and the panel');
    run('api', ['--filter', 'api', 'dev']);
    run('admin', ['--filter', 'admin', 'dev']);
  } catch (error) {
    if (stopping.signal.aborted) return;
    log(styleText('red', error.message, { stream: process.stdout }));
    await stopAll(1);
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
