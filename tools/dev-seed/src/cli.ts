import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import { parseOptions, USAGE, UsageError } from './options.js';
import type { Options } from './options.js';
import type { SeedResult } from './seed.js';
import { StatusNotFoundError } from './seed-config.js';
import { SignInError } from './session.js';

export interface CliDeps {
  readonly seed: (options: Options) => Promise<SeedResult>;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/**
 * The command: arguments in, an exit code out (0 done, 1 the run failed, 2 the arguments are wrong). Counts, ids and sign-in subjects only:
 * names, e-mails and message bodies of the dummy people stay out of the output (golden rule 7). A fault that is not one of the
 * known ones (a bug) is not turned into a message: it goes on to the caller.
 */
export async function run(argv: readonly string[], deps: CliDeps): Promise<number> {
  let parsed;
  try {
    parsed = parseOptions(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      deps.err(`${error.message}\n\n${USAGE}`);
      return 2;
    }
    throw error;
  }
  if (parsed.help) {
    deps.out(USAGE);
    return 0;
  }

  try {
    const result = await deps.seed(parsed.options);
    deps.out('\nCreated:');
    for (const [key, count] of result.tally.created) deps.out(`  ${key.padEnd(20)} ${String(count)}`);
    if (result.tally.skipped.length > 0) {
      deps.out('\nSkipped (the API refused them):');
      for (const [line, count] of result.tally.skipped) deps.out(`  ${line} x${String(count)}`);
    }
    deps.out('\nAPI keys (ids; the secrets are not shown):');
    for (const world of result.products) deps.out(`  ${world.identity.prefix}: ${world.keyIds.join(', ')}`);
    deps.out(`\nSign in through the development provider (provider ${parsed.options.provider}). Type the subject; any e-mail address will do, for example subject@example.test:`);
    for (const entry of result.signIn) deps.out(`  ${entry.role.padEnd(15)} ${(entry.product ?? '-').padEnd(6)} ${entry.subject}`);
    return 0;
  } catch (error) {
    if (error instanceof SignInError) {
      deps.err(error.message);
    } else if (error instanceof StatusNotFoundError) {
      deps.err(`${error.message}. The API returned a status catalog the seed does not expect; the batch stopped.`);
    } else if (error instanceof TasukeApiError) {
      deps.err(`The API refused a step the seed cannot do without (HTTP ${String(error.status)}, ${error.code}).`);
    } else if (error instanceof TasukeNetworkError) {
      deps.err('The API stopped answering in the middle of the run. Is it still running?');
    } else {
      throw error;
    }
    return 1;
  }
}
