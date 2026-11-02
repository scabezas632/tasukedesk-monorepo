// Shared by check-openapi-compat.mjs and its test. The version is pinned to the one the release gate runs
// (openapi-compatibility in .github/workflows/ci.yml), so both report the same findings; the test checks they match.
export const OASDIFF_VERSION = '1.33.0';

/** The `docker` arguments that compare /o/base.json with /o/revision.json, as the release gate does. */
export const oasdiffArguments = ({ folder, ignoresAccepted }) => [
  'run',
  '--rm',
  '-v',
  `${folder}:/o:ro`,
  `tufin/oasdiff:v${OASDIFF_VERSION}`,
  'breaking',
  '/o/base.json',
  '/o/revision.json',
  '--fail-on',
  'ERR',
  ...(ignoresAccepted ? ['--err-ignore', '/o/accepted.txt'] : []),
];

/** What to tell the maintainer once oasdiff has finished. */
export const summaryOf = ({ tag, status }) =>
  status === 0
    ? `apps/api/openapi.json is compatible with ${tag}.`
    : `apps/api/openapi.json breaks /v1 against ${tag}. Do not tag yet: restore the behaviour, or, during 0.x and only ` +
      `when the product owner decides it (ADR-0016), list every finding above in ` +
      `.github/oasdiff/accepted-breaks-${tag}.txt and in docs/17 under "Cambios que rompen".`;
