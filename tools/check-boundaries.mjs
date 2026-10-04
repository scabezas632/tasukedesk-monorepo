// CI backstop that does not depend on the ESLint config being merged correctly
// (monorepo skill, boundaries.md; ADR-0014, ADR-0022 step 2).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const failures = [];

// 1. oxide.ts is imported only by the kernel file. Covers static and dynamic import,
// re-exports, require(), any quote style (including template literals) and subpaths.
const kernelFile = 'apps/api/src/shared/kernel/result.ts';
const importOxide = /\b(?:from|import|require)\s*\(?\s*['"`]oxide\.ts(?:['"`/])/;
const sourceGlobs = ['*.ts', '*.mts', '*.cts', '*.tsx', '*.js', '*.mjs', '*.cjs', '*.jsx', '*.vue'];
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', ...sourceGlobs], { encoding: 'utf8' })
  .split('\n')
  // Skip files deleted in the working tree but still in the index.
  .filter((file) => file !== '' && file !== kernelFile && existsSync(file));
for (const file of files) {
  if (importOxide.test(readFileSync(file, 'utf8'))) failures.push(`${file} imports oxide.ts (only ${kernelFile} may)`);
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
