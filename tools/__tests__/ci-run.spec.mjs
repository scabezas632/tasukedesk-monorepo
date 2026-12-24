import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { decide, runToReuse } from '../ci-run.mjs';

const COMMIT = 'a'.repeat(40);
const run = (changes) => ({ id: 1, head_sha: COMMIT, event: 'push', status: 'completed', conclusion: 'success', html_url: 'https://github.test/runs/1', ...changes });

describe('decide', () => {
  it.each(['push', 'workflow_dispatch'])('reuses a run of the commit that passed on %s', (event) => {
    const passed = run({ event });

    expect(decide({ runs: [passed], commit: COMMIT })).toEqual({ action: 'reuse', run: passed });
  });

  it('never reuses the run of a pull request, which skips what its changes cannot affect', () => {
    expect(decide({ runs: [run({ event: 'pull_request' })], commit: COMMIT })).toEqual({ action: 'run-everything' });
  });

  it('never reuses the run of another commit', () => {
    expect(decide({ runs: [run({ head_sha: 'b'.repeat(40) })], commit: COMMIT })).toEqual({ action: 'run-everything' });
  });

  it.each(['failure', 'cancelled', 'timed_out', 'skipped', 'neutral', 'action_required', 'stale', null])('never reuses a run that ended in %s', (conclusion) => {
    expect(decide({ runs: [run({ conclusion })], commit: COMMIT })).toEqual({ action: 'run-everything' });
  });

  it.each(['queued', 'in_progress', 'waiting', 'pending', 'requested'])('waits for a run that is %s', (status) => {
    const unfinished = run({ status, conclusion: null });

    expect(decide({ runs: [unfinished], commit: COMMIT })).toEqual({ action: 'wait', run: unfinished });
  });

  it('does not wait for the run of a pull request', () => {
    expect(decide({ runs: [run({ event: 'pull_request', status: 'in_progress', conclusion: null })], commit: COMMIT })).toEqual({ action: 'run-everything' });
  });

  it('prefers a run that passed to another still going', () => {
    const passed = run({ id: 2 });

    expect(decide({ runs: [run({ status: 'in_progress', conclusion: null }), passed], commit: COMMIT })).toEqual({ action: 'reuse', run: passed });
  });

  it('finds the run that passed among the others, whatever their order', () => {
    const passed = run({ id: 4 });
    const runs = [run({ id: 1, event: 'pull_request' }), run({ id: 2, conclusion: 'failure' }), run({ id: 3, status: 'in_progress', conclusion: null }), passed];

    expect(decide({ runs, commit: COMMIT })).toEqual({ action: 'reuse', run: passed });
    expect(decide({ runs: runs.toReversed(), commit: COMMIT })).toEqual({ action: 'reuse', run: passed });
  });

  it('runs everything when the commit has no run', () => {
    expect(decide({ runs: [], commit: COMMIT })).toEqual({ action: 'run-everything' });
  });
});

describe('runToReuse', () => {
  /** Answers one list per call (the last one from then on) and moves the clock forward on every wait. */
  const world = (answers, { limitMs = 60_000, everyMs = 10_000 } = {}) => {
    let calls = 0;
    let time = 0;
    return {
      calls: () => calls,
      elapsed: () => time,
      options: {
        commit: COMMIT,
        limitMs,
        everyMs,
        now: () => time,
        sleep: (ms) => {
          time += ms;
          return Promise.resolve();
        },
        listRuns: () => {
          const answer = answers[Math.min(calls, answers.length - 1)];
          calls += 1;
          return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
        },
        log: () => undefined,
      },
    };
  };
  const going = run({ status: 'in_progress', conclusion: null });

  it('returns the run that already passed without waiting', async () => {
    const { options, elapsed } = world([[run()]]);

    await expect(runToReuse(options)).resolves.toEqual(run());
    expect(elapsed()).toBe(0);
  });

  it('waits for a run still going and returns it once it passes', async () => {
    const { options, elapsed } = world([[going], [going], [run()]]);

    await expect(runToReuse(options)).resolves.toEqual(run());
    expect(elapsed()).toBe(20_000);
  });

  it('returns nothing when the run it waited for fails', async () => {
    await expect(runToReuse(world([[going], [run({ conclusion: 'failure' })]]).options)).resolves.toBeUndefined();
  });

  it('returns nothing when the run is still going at the limit', async () => {
    const { options, elapsed } = world([[going]]);

    await expect(runToReuse(options)).resolves.toBeUndefined();
    expect(elapsed()).toBe(60_000);
  });

  it('returns nothing at once when the commit has no run', async () => {
    const { options, calls } = world([[]]);

    await expect(runToReuse(options)).resolves.toBeUndefined();
    expect(calls()).toBe(1);
  });

  it('asks again after an error of GitHub', async () => {
    await expect(runToReuse(world([new Error('GitHub answered 502'), [run()]]).options)).resolves.toEqual(run());
  });

  it('returns nothing after three errors in a row', async () => {
    const { options, calls } = world([new Error('GitHub answered 502')]);

    await expect(runToReuse(options)).resolves.toBeUndefined();
    expect(calls()).toBe(3);
  });

  it('counts an answer without a list of runs as an error', async () => {
    const { options, calls } = world([undefined]);

    await expect(runToReuse(options)).resolves.toBeUndefined();
    expect(calls()).toBe(3);
  });

  it('counts the errors again after an answer', async () => {
    const error = new Error('GitHub answered 502');

    await expect(runToReuse(world([error, error, [going], error, error, [run()]]).options)).resolves.toEqual(run());
  });
});

describe('find-ci-run.mjs', () => {
  /** Runs the script as the release does, against a GitHub that answers `answer`. */
  const release = async (answer) => {
    const requests = [];
    const github = createServer((request, response) => {
      requests.push({ url: request.url, authorization: request.headers.authorization });
      response.setHeader('content-type', 'application/json').end(JSON.stringify(answer));
    });
    await once(github.listen(0, '127.0.0.1'), 'listening');
    const folder = mkdtempSync(join(tmpdir(), 'tasuke-ci-run-'));
    const output = join(folder, 'output');
    try {
      const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('../find-ci-run.mjs', import.meta.url))], {
        env: {
          GITHUB_API_URL: `http://127.0.0.1:${github.address().port}`,
          GITHUB_REPOSITORY: 'owner/repo',
          GITHUB_SHA: COMMIT,
          GITHUB_OUTPUT: output,
          GH_TOKEN: 'token',
        },
        timeout: 15_000,
      });
      return { requests, stdout, output: readFileSync(output, 'utf8') };
    } finally {
      github.close();
      rmSync(folder, { recursive: true, force: true });
    }
  };

  it('writes the run that passed on the released commit', async () => {
    const { requests, stdout, output } = await release({ workflow_runs: [run()] });

    expect(requests).toEqual([{ url: `/repos/owner/repo/actions/workflows/ci.yml/runs?head_sha=${COMMIT}&per_page=100`, authorization: 'Bearer token' }]);
    expect(output).toBe('run=https://github.test/runs/1\n');
    expect(stdout).toContain(`::notice::https://github.test/runs/1 already passed every job on ${COMMIT}.`);
  });

  it('writes nothing when the commit has no run', async () => {
    const { stdout, output } = await release({ workflow_runs: [] });

    expect(output).toBe('run=\n');
    expect(stdout).toContain(`::notice::No finished CI run of ${COMMIT} to reuse: every job runs.`);
  });
});
