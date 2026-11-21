// The widget version the single-file bundle is built for (ADR-0118 §8): TASUKE_VERSION, the variable the release and image builds pass to the API
// too, or `dev` without one. scripts/bundle.mjs writes it into the bundle as __TASUKE_WIDGET_VERSION__.

/** What a version may look like: a release (`1.4.2`, `1.4.0-rc.1+build.7`) or a commit of a CI build (`abc1234`), as the API accepts it. */
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

/** The version of this build, from its environment. A malformed value fails the build, naming the variable only. */
export function widgetVersionOf(env) {
  const version = env.TASUKE_VERSION?.trim() ?? '';
  if (version === '') return 'dev';
  if (!VERSION.test(version)) throw new Error('TASUKE_VERSION is not a valid version');
  return version;
}
