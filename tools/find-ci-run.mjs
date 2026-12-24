// The `checked` job of .github/workflows/release.yml: writes to its `run` output the CI run that already passed every job
// on the commit being released, or nothing. The rules live in ci-run.mjs. Needs GH_TOKEN with `actions: read`.
import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { runToReuse } from './ci-run.mjs';

const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_OUTPUT, GH_TOKEN } = process.env;

const listRuns = async () => {
  const url = `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs?head_sha=${GITHUB_SHA}&per_page=100`;
  const response = await fetch(url, {
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${GH_TOKEN}`, 'x-github-api-version': '2022-11-28' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return (await response.json()).workflow_runs;
};

const run = await runToReuse({
  listRuns,
  commit: GITHUB_SHA,
  limitMs: 30 * 60_000,
  everyMs: 20_000,
  now: Date.now,
  sleep,
  log: console.log,
});

console.log(run === undefined ? `::notice::No finished CI run of ${GITHUB_SHA} to reuse: every job runs.` : `::notice::${run.html_url} already passed every job on ${GITHUB_SHA}.`);
appendFileSync(GITHUB_OUTPUT, `run=${run?.html_url ?? ''}\n`);
