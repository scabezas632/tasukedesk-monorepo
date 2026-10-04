// `git diff` ignores files git does not know yet: fail when the generator created one that is not tracked.
import { execFileSync } from 'node:child_process';

const paths = process.argv.slice(2);
const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', ...paths], {
  encoding: 'utf8',
})
  .split('\n')
  .filter((file) => file !== '');

if (untracked.length > 0) {
  console.error(`Generated files are not committed (the SDK is stale):\n${untracked.join('\n')}`);
  process.exit(1);
}
