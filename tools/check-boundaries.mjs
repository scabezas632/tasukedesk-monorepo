// CI backstop that does not depend on the ESLint config being merged correctly
// (monorepo skill, boundaries.md; ADR-0014, ADR-0022 step 2).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { importsOxide } from './oxide-import.mjs';

const failures = [];

// 1. oxide.ts is imported only by the kernel file (detection: oxide-import.mjs, tested in tools/__tests__).
const kernelFile = 'apps/api/src/shared/kernel/result.ts';
// The detector's own test quotes import statements as fixtures, so it is not scanned.
const selfTestFile = 'tools/__tests__/oxide-import.spec.mjs';
const sourceGlobs = ['*.ts', '*.mts', '*.cts', '*.tsx', '*.js', '*.mjs', '*.cjs', '*.jsx', '*.vue'];
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', ...sourceGlobs], { encoding: 'utf8' })
  .split('\n')
  // Skip files deleted in the working tree but still in the index.
  .filter((file) => file !== '' && file !== kernelFile && file !== selfTestFile && existsSync(file));
for (const file of files) {
  if (importsOxide(readFileSync(file, 'utf8'))) failures.push(`${file} imports oxide.ts (only ${kernelFile} may)`);
}

// 2. oxide.ts is a dependency of apps/api only.
const manifests = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '**/package.json', 'package.json'], { encoding: 'utf8' })
  .split('\n')
  .filter((file) => file !== '' && file !== 'apps/api/package.json' && existsSync(file));
for (const file of manifests) {
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
  if ('oxide.ts' in deps) failures.push(`${file} depends on oxide.ts (apps/api only)`);
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('Boundary checks passed.');
