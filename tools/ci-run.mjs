// Shared by find-ci-run.mjs and its test: which run of .github/workflows/ci.yml a release may reuse instead of
// repeating every job on the same commit.

// The events whose run has every job (the `changes` job of ci.yml). A pull request runs only what its changes can
// affect, and GitHub lists it under the last commit of its branch, which is also main's after a fast-forward.
const COMPLETE_EVENTS = new Set(['push', 'workflow_dispatch']);

const ERRORS_IN_A_ROW = 3;

/** What the runs GitHub lists allow for `commit`: reuse one that passed, wait for one still going, or run every job. */
export const decide = ({ runs, commit }) => {
  const complete = runs.filter((run) => run.head_sha === commit && COMPLETE_EVENTS.has(run.event));
  const passed = complete.find((run) => run.status === 'completed' && run.conclusion === 'success');
  if (passed !== undefined) return { action: 'reuse', run: passed };

  const unfinished = complete.find((run) => run.status !== 'completed');
  return unfinished === undefined ? { action: 'run-everything' } : { action: 'wait', run: unfinished };
};

/**
 * The run a release may reuse, after waiting for one still going. Undefined, so every job runs, when there is none, when
 * it does not pass, when the limit arrives first or when GitHub fails to answer several times in a row.
 */
export const runToReuse = async ({ listRuns, commit, limitMs, everyMs, now, sleep, log }) => {
  const deadline = now() + limitMs;
  let errors = 0;
  for (;;) {
    try {
      const { action, run } = decide({ runs: await listRuns(), commit });
      errors = 0;
      if (action !== 'wait') return run;
      log(`Waiting for ${run.html_url} (${run.status}).`);
    } catch (error) {
      errors += 1;
      log(`Could not list the CI runs: ${error.message}`);
      if (errors === ERRORS_IN_A_ROW) return undefined;
    }
    if (now() >= deadline) return undefined;
    await sleep(everyMs);
  }
};
