// CI backstop that does not depend on the ESLint config being merged correctly
// (monorepo skill, boundaries.md; ADR-0014, ADR-0022 step 2).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { adminConfigReferencesWorkspace, forbiddenDependencies, importsDevTool } from './dependency-rules.mjs';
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

// 3. Development tools (tools/*/) never ship in an app or a package, and apps/admin depends on @tasuke/sdk only (dependency-rules.mjs).
const toolPackageNames = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'tools/*/package.json'], { encoding: 'utf8' })
  .split('\n')
  .filter((file) => file !== '' && existsSync(file))
  .map((file) => JSON.parse(readFileSync(file, 'utf8')).name);
const allManifests = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'apps/*/package.json', 'packages/*/package.json'], { encoding: 'utf8' })
  .split('\n')
  .filter((file) => file !== '' && existsSync(file));
for (const file of allManifests) {
  failures.push(...forbiddenDependencies(file, JSON.parse(readFileSync(file, 'utf8')), toolPackageNames));
}
// ... nor does any of their sources import one, by name or by a path into tools/ (the manifest rule alone would not see a relative path).
const shippedSources = files.filter((file) => file.startsWith('apps/') || file.startsWith('packages/'));
for (const file of shippedSources) {
  if (importsDevTool(readFileSync(file, 'utf8'), toolPackageNames)) failures.push(`${file} imports a development tool (tools/ packages never ship in apps/ or packages/)`);
}
const adminConfig = 'apps/admin/nuxt.config.ts';
if (existsSync(adminConfig) && adminConfigReferencesWorkspace(readFileSync(adminConfig, 'utf8'))) {
  failures.push(`${adminConfig} references another workspace (extends, modules or alias); apps/admin may use @tasuke/sdk only`);
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('Boundary checks passed.');
