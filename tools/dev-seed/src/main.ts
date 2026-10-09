import { run } from './cli.js';
import { freshRandom } from './random.js';
import { runSeed } from './seed.js';

process.exitCode = await run(process.argv.slice(2), {
  seed: (options) => runSeed(options, freshRandom(), (line) => console.log(line)),
  out: (line) => console.log(line),
  err: (line) => console.error(line),
});
