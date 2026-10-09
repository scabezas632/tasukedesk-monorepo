import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import { parseOptions, USAGE, UsageError } from './options.js';
import { freshRandom } from './random.js';
import { runSeed } from './seed.js';
import { SignInError } from './session.js';

/** Counts, ids and sign-in subjects only: names, e-mails and message bodies of the dummy people stay out of the output (golden rule 7). */
async function main(): Promise<void> {
  let parsed;
  try {
    parsed = parseOptions(process.argv.slice(2));
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
    throw error;
  }
  if (parsed.help) {
    console.log(USAGE);
    return;
  }

  try {
    const result = await runSeed(parsed.options, freshRandom(), (line) => console.log(line));
    console.log('\nCreated:');
    for (const [key, count] of result.tally.created) console.log(`  ${key.padEnd(20)} ${String(count)}`);
    if (result.tally.skipped.length > 0) {
      console.log('\nSkipped (the API refused them):');
      for (const [line, count] of result.tally.skipped) console.log(`  ${line} x${String(count)}`);
    }
    console.log('\nAPI keys (ids; the secrets are not shown):');
    for (const world of result.products) console.log(`  ${world.identity.prefix}: ${world.keyIds.join(', ')}`);
    console.log(`\nSign in through the development provider (provider ${parsed.options.provider}). Type the subject; any e-mail address will do, for example subject@example.test:`);
    for (const entry of result.signIn) console.log(`  ${entry.role.padEnd(15)} ${(entry.product ?? '-').padEnd(6)} ${entry.subject}`);
  } catch (error) {
    if (error instanceof SignInError) {
      console.error(error.message);
    } else if (error instanceof TasukeApiError) {
      console.error(`The API refused a step the seed cannot do without (HTTP ${String(error.status)}, ${error.code}).`);
    } else if (error instanceof TasukeNetworkError) {
      console.error('The API stopped answering in the middle of the run. Is it still running?');
    } else {
      throw error;
    }
    process.exitCode = 1;
  }
}

await main();
