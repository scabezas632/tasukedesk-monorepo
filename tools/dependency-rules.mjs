// Workspace dependency rules that the lint config cannot see (monorepo skill, boundaries.md; ADR-0009).
// Pure functions: tools/check-boundaries.mjs reads the manifests and prints what these return.

const ADMIN_MANIFEST = 'apps/admin/package.json';
const ADMIN_ALLOWED_WORKSPACE_DEPENDENCY = '@tasuke/sdk';
const WIDGET_MANIFEST = 'packages/widget/package.json';
/** What the widget may ship to a host page: Lit and the SDK, nothing else (no framework, no other workspace package). */
const WIDGET_ALLOWED_RUNTIME_DEPENDENCIES = new Set(['lit', '@tasuke/sdk']);

const dependenciesOf = (pkg) => ({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies });

/**
 * Violations for one manifest.
 * - Nothing under apps/ or packages/ may depend on a package that lives in tools/ (development and CI only: dev-idp must not ship).
 * - apps/admin is an external consumer: its only workspace dependency is @tasuke/sdk.
 * - packages/widget runs inside other products: it ships only lit and @tasuke/sdk, and its tests use no other workspace package.
 */
export function forbiddenDependencies(manifestPath, pkg, toolPackageNames) {
  const deps = dependenciesOf(pkg);
  const violations = [];
  if (manifestPath.startsWith('apps/') || manifestPath.startsWith('packages/')) {
    for (const tool of toolPackageNames) {
      if (tool in deps) violations.push(`${manifestPath} depends on the development tool ${tool} (tools/ packages never ship in apps/ or packages/)`);
    }
  }
  if (manifestPath === ADMIN_MANIFEST) {
    for (const [name, range] of Object.entries(deps)) {
      const inWorkspace = name.startsWith('@tasuke/') || String(range).startsWith('workspace:');
      if (inWorkspace && name !== ADMIN_ALLOWED_WORKSPACE_DEPENDENCY) {
        violations.push(`${manifestPath} must depend only on ${ADMIN_ALLOWED_WORKSPACE_DEPENDENCY} among workspace packages, found ${name}`);
      }
    }
  }
  if (manifestPath === WIDGET_MANIFEST) {
    const runtime = { ...pkg.dependencies, ...pkg.peerDependencies };
    const refused = new Set([
      ...Object.keys(runtime).filter((name) => !WIDGET_ALLOWED_RUNTIME_DEPENDENCIES.has(name)),
      ...Object.entries(deps)
        .filter(([name, range]) => (name.startsWith('@tasuke/') || String(range).startsWith('workspace:')) && name !== '@tasuke/sdk')
        .map(([name]) => name),
    ]);
    for (const name of refused) {
      violations.push(`${manifestPath} may ship only lit and @tasuke/sdk (and use only @tasuke/sdk among workspace packages), found ${name}`);
    }
  }
  return violations;
}

// A path separator as written in source: `/`, or backslashes (one, or the doubled ones of a string literal).
const SEP = String.raw`(?:/|\\+)`;
const PARENT = String.raw`\.\.${SEP}`;
const WORKSPACE_FOLDERS = 'packages|apps|tools';
const quoted = (inner) => String.raw`['"\`]${inner}['"\`]`;
const SEGMENT_LIST = new RegExp(`${quoted(String.raw`\.\.`)}\\s*,\\s*(?:${quoted(String.raw`\.\.`)}\\s*,\\s*)+${quoted(`(?:${WORKSPACE_FOLDERS})`)}`);
const WORKSPACE_PATHS = [
  // Two or more parent levels, then a workspace folder (the folder itself or anything in it): from apps/admin that reaches the repository root, from a deeper file it still does.
  new RegExp(`(?:${PARENT}){2,}(?:${WORKSPACE_FOLDERS})(?![\\w-])`),
  // The sibling app: one parent level from apps/admin is apps/.
  new RegExp(`(?<![\\w.])${PARENT}api(?![\\w-])`),
  // The same paths written as segments, `resolve(__dirname, '..', '..', 'packages')`.
  SEGMENT_LIST,
];

/**
 * True when the Nuxt config of the admin names another workspace (extends, modules, aliases): a `@tasuke/` package other than the SDK, or a path that reaches packages/, apps/ or tools/.
 * It reads the text, so a comment that quotes such a name is flagged too: say it without the name. The SDK is accepted only as `@tasuke/sdk` or a subpath of it.
 */
export function adminConfigReferencesWorkspace(source) {
  return /@tasuke\/(?!sdk(?![\w.-]))/.test(source) || WORKSPACE_PATHS.some((pattern) => pattern.test(source));
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * True when a source file of an app or a package imports a development tool by its package name (`dev-seed`, `dev-seed/x`) or by a path into `tools/<name>`.
 * The manifest rule above catches the dependency; this one catches the import that reaches the tool by path, which pnpm would not stop.
 * It reads the text, so a comment that quotes such an import is flagged too.
 */
export function importsDevTool(source, toolPackageNames) {
  return toolPackageNames.some((name) => {
    const quoted = String.raw`['"\`]`;
    // Only where a module is loaded: `from '...'`, `import '...'`, `import('...')`, `require('...')`. A tool's name is also the argument of `pnpm --filter`.
    const loads = String.raw`(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)`;
    const byName = new RegExp(`${loads}${quoted}${escapeRegExp(name)}(?:/[^'"\`]*)?${quoted}`);
    const byPath = new RegExp(String.raw`${loads}${quoted}[^'"\`]*(?:^|/|\\+)tools(?:/|\\+)${escapeRegExp(name)}(?![\w-])[^'"\`]*${quoted}`);
    return byName.test(source) || byPath.test(source);
  });
}
