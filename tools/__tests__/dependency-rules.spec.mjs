import { describe, expect, it } from 'vitest';
import { adminConfigReferencesWorkspace, forbiddenDependencies, importsDevTool } from '../dependency-rules.mjs';

const TOOLS = ['dev-idp', 'dev-seed'];

describe('forbiddenDependencies', () => {
  it.each([
    ['a dependency', { dependencies: { 'dev-idp': 'workspace:*' } }],
    ['a devDependency', { devDependencies: { 'dev-idp': 'workspace:*' } }],
    ['a peerDependency', { peerDependencies: { 'dev-idp': '*' } }],
  ])('refuses a development tool as %s of an app', (_label, pkg) => {
    expect(forbiddenDependencies('apps/api/package.json', pkg, TOOLS)).toEqual([
      'apps/api/package.json depends on the development tool dev-idp (tools/ packages never ship in apps/ or packages/)',
    ]);
  });

  it.each(['apps/api/package.json', 'apps/admin/package.json', 'packages/sdk/package.json', 'packages/widget/package.json'])('refuses the dev seed as a dependency of %s', (manifest) => {
    const violations = forbiddenDependencies(manifest, { devDependencies: { 'dev-seed': 'workspace:*' } }, TOOLS);
    expect(violations).toContain(`${manifest} depends on the development tool dev-seed (tools/ packages never ship in apps/ or packages/)`);
  });

  it('refuses a development tool as a dependency of a package', () => {
    expect(forbiddenDependencies('packages/sdk/package.json', { devDependencies: { 'dev-idp': 'workspace:*' } }, TOOLS)).toHaveLength(1);
  });

  it('lets the tools and the root manifest alone', () => {
    expect(forbiddenDependencies('tools/dev-idp/package.json', { dependencies: { jose: 'catalog:' } }, TOOLS)).toEqual([]);
    expect(forbiddenDependencies('tools/dev-seed/package.json', { dependencies: { '@tasuke/sdk': 'workspace:*' } }, TOOLS)).toEqual([]); // a tool may use the SDK, like any client
    expect(forbiddenDependencies('package.json', { devDependencies: { turbo: '2.0.0' } }, TOOLS)).toEqual([]);
  });

  it('allows the admin exactly one workspace dependency, @tasuke/sdk', () => {
    const ok = { dependencies: { '@tasuke/sdk': 'workspace:*', nuxt: '~4.5.1' } };
    expect(forbiddenDependencies('apps/admin/package.json', ok, TOOLS)).toEqual([]);
  });

  it.each([
    ['another @tasuke package', { dependencies: { '@tasuke/contracts': 'workspace:*' } }, '@tasuke/contracts'],
    ['a workspace: range of any name', { devDependencies: { other: 'workspace:^' } }, 'other'],
  ])('refuses %s in the admin', (_label, pkg, name) => {
    expect(forbiddenDependencies('apps/admin/package.json', pkg, TOOLS)).toEqual([
      `apps/admin/package.json must depend only on @tasuke/sdk among workspace packages, found ${name}`,
    ]);
  });

  it('does not apply the admin rule to the api', () => {
    expect(forbiddenDependencies('apps/api/package.json', { dependencies: { '@tasuke/contracts': 'workspace:*' } }, TOOLS)).toEqual([]);
  });

  it('allows the widget to ship with lit and @tasuke/sdk only', () => {
    const ok = { dependencies: { '@tasuke/sdk': 'workspace:*', lit: '3.3.3' }, devDependencies: { vitest: 'catalog:', '@playwright/test': 'catalog:' } };
    expect(forbiddenDependencies('packages/widget/package.json', ok, TOOLS)).toEqual([]);
  });

  it.each([
    ['another @tasuke package', { dependencies: { '@tasuke/contracts': 'workspace:*' } }, '@tasuke/contracts'],
    ['a framework', { dependencies: { vue: '3.5.0' } }, 'vue'],
    ['a peer framework', { peerDependencies: { react: '*' } }, 'react'],
    ['another workspace package used by tests', { devDependencies: { '@tasuke/contracts': 'workspace:*' } }, '@tasuke/contracts'],
  ])('refuses %s in the widget', (_label, pkg, name) => {
    expect(forbiddenDependencies('packages/widget/package.json', pkg, TOOLS)).toEqual([
      `packages/widget/package.json may ship only lit and @tasuke/sdk (and use only @tasuke/sdk among workspace packages), found ${name}`,
    ]);
  });
});

describe('adminConfigReferencesWorkspace', () => {
  it.each([
    ['another @tasuke package', "extends: ['@tasuke/contracts']"],
    ['a path into packages/', "alias: { x: '../../packages/contracts/src' }"],
    ['a path into apps/', "alias: { x: '../../apps/api/src' }"],
    ['a package whose name only starts like the SDK (@tasuke/sdk-foo)', "extends: ['@tasuke/sdk-foo']"],
    ['a package whose name continues the SDK name (@tasuke/sdkfoo)', "extends: ['@tasuke/sdkfoo']"],
    ['a package under the SDK name (@tasuke/sdk_old)', "modules: ['@tasuke/sdk_old']"],
    ['a package whose name continues the SDK name with a dot (@tasuke/sdk.old)', "modules: ['@tasuke/sdk.old']"],
    ['a path to the folder itself, without a trailing slash', "alias: { x: '../../packages' }"],
    ['a path deeper than two levels', "alias: { x: '../../../packages/widget/src' }"],
    ['a path with backslashes', String.raw`alias: { x: '..\\..\\packages\\contracts' }`],
    ['a path into tools/', "alias: { x: '../../tools/dev-idp/src' }"],
    ['the sibling api app', "alias: { x: '../api/src' }"],
    ['a path built from segments', "alias: { x: resolve(__dirname, '..', '..', 'packages', 'contracts') }"],
    ['a path built from segments into apps', 'alias: { x: join(here, "..", "..", "apps", "api") }'],
  ])('detects %s', (_label, source) => {
    expect(adminConfigReferencesWorkspace(source)).toBe(true);
  });

  it.each([["'@tasuke/sdk'"], ["'@tasuke/sdk/client'"], ['"@tasuke/sdk"'], ['`@tasuke/sdk`'], ['@tasuke/sdk']])('accepts the SDK itself, written as %s', (mention) => {
    expect(adminConfigReferencesWorkspace(`transpile: [${mention}]`)).toBe(false);
  });

  it.each([
    ['a folder that only starts like a workspace folder', "alias: { x: '../../packages-old/x' }"],
    ['a single parent level into a folder of the admin', "alias: { x: '../app/assets' }"],
    ['a segment path that does not reach a workspace folder', "alias: { x: resolve(__dirname, '..', 'app') }"],
    ['a sibling folder that only starts like the api', "alias: { x: '../apiary' }"],
  ])('accepts %s', (_label, source) => {
    expect(adminConfigReferencesWorkspace(source)).toBe(false);
  });

  it('accepts a config that mentions only @tasuke/sdk', () => {
    expect(adminConfigReferencesWorkspace("export default defineNuxtConfig({ build: { transpile: ['@tasuke/sdk'] } })")).toBe(false);
  });
});

describe('importsDevTool', () => {
  it.each([
    ["import { x } from 'dev-seed';"],
    ['import x from "dev-seed/dist/main.js";'],
    ["const x = await import('dev-seed');"],
    ["const x = require('dev-seed');"],
    ["import { x } from '../../../tools/dev-seed/src/seed.js';"],
    ["import { x } from '../../tools/dev-idp/src/dev-idp.js';"],
    ['import x from "..\\..\\tools\\dev-seed\\src\\seed.js";'],
  ])('flags %s', (source) => {
    expect(importsDevTool(source, TOOLS)).toBe(true);
  });

  it.each([
    ["import { createClient } from '@tasuke/sdk';"],
    ["import { x } from './dev-seeding.js';"],
    ["import { x } from 'dev-seeds';"],
    ["import { x } from '../tools-helpers/dev-seed-like.js';"],
    ['const note = "run dev-seed with pnpm";'],
    ["spawn('corepack', ['pnpm', '--filter', 'dev-idp', 'start']);"],
  ])('lets %s alone', (source) => {
    expect(importsDevTool(source, TOOLS)).toBe(false);
  });
});
