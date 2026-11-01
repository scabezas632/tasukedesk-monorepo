// Used by `generate:check` after the generator ran: fails when the generated files are not what git has.
// `git diff` alone ignores files git does not know yet, so this reads `git status` for the given paths:
// modified or deleted tracked files and untracked ones. Staged changes are accepted on purpose (the
// worktree is compared with the index), so the check also works before committing. Nothing outside the
// given paths is looked at, and it must be run from the package directory (as pnpm and turbo do).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const paths = process.argv.slice(2);
const missing = paths.length === 0 ? '(no path given)' : paths.find((path) => !existsSync(path));
if (missing !== undefined) {
  console.error(`Generated path not found: ${missing}. Run this from the package directory.`);
  process.exit(2);
}

const status = execFileSync('git', ['status', '--porcelain=v1', '--untracked-files=all', '--', ...paths], {
  encoding: 'utf8',
});
const stale = status
  .split('\n')
  .filter((line) => line !== '')
  // columns: X (index) Y (worktree); `??` is untracked. A blank Y means the worktree equals the index.
  .filter((line) => line.startsWith('??') || line[1] !== ' ');

if (stale.length > 0) {
  console.error(`The generated files differ from what is committed (the SDK is stale):\n${stale.join('\n')}`);
  process.exit(1);
}
