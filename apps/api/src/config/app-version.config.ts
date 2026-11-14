import { InvalidEnvironmentError } from './env.js';

/** What a version may look like: a release (`1.4.2`, `1.4.0-rc.1+build.7`) or a commit of a CI build (`abc1234`). */
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

/** `TASUKE_VERSION` (optional, set by the image build): the version this process runs. A malformed value fails the boot, naming the variable only. */
export function parseAppVersion(env: NodeJS.ProcessEnv): string | undefined {
  const version = env['TASUKE_VERSION']?.trim() ?? '';
  if (version === '') return undefined;
  if (!VERSION.test(version)) throw new InvalidEnvironmentError(['TASUKE_VERSION']);
  return version;
}
