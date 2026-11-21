/**
 * The version of this widget build: the release the bundle was built for (`TASUKE_VERSION` at build time, `scripts/bundle.mjs`), or `dev` for a
 * build without one, the per-module build that a host's bundler compiles, and the tests. `typeof` keeps an identifier no build defined from throwing.
 */
export const WIDGET_VERSION: string =
  typeof __TASUKE_WIDGET_VERSION__ === 'string' && __TASUKE_WIDGET_VERSION__.trim() !== '' ? __TASUKE_WIDGET_VERSION__ : 'dev';
