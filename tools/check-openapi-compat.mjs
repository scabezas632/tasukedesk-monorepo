// The release gate's openapi-compatibility job, to run before tagging: CI does not run on a push to main, so a break of
// /v1 would otherwise appear only after the tag. It also prints every finding, while GitHub cuts the job's annotations
// at 10. Usage: pnpm check:openapi-compat [base tag], which defaults to the newest v* tag before HEAD. Needs Docker.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { oasdiffArguments, summaryOf } from './openapi-compat.mjs';

// The OpenAPI document is over a megabyte, Node's default limit for the output of a command.
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();

// HEAD^, like the job: a commit that is already a release is never compared with itself.
const tag = process.argv[2] ?? git('describe', '--tags', '--abbrev=0', '--match', 'v*', 'HEAD^');
const accepted = `.github/oasdiff/accepted-breaks-${tag}.txt`;
const ignoresAccepted = existsSync(accepted);

const folder = mkdtempSync(join(tmpdir(), 'tasuke-oasdiff-'));
let status;
try {
  writeFileSync(join(folder, 'base.json'), git('show', `${tag}:apps/api/openapi.json`));
  copyFileSync('apps/api/openapi.json', join(folder, 'revision.json'));
  if (ignoresAccepted) copyFileSync(accepted, join(folder, 'accepted.txt'));

  console.log(`Comparing with ${tag}${ignoresAccepted ? `, ignoring ${accepted}` : ''}.`);
  const result = spawnSync('docker', oasdiffArguments({ folder, ignoresAccepted }), { stdio: 'inherit' });
  if (result.error !== undefined) {
    console.error(`Could not run Docker: ${result.error.message}`);
    process.exit(2);
  }
  status = result.status ?? 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}

console.log(summaryOf({ tag, status }));
process.exit(status);
