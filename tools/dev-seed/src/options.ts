import { parseArgs } from 'node:util';

export interface Options {
  readonly api: string;
  readonly idp: string;
  readonly provider: string;
  readonly adminSubject: string;
  readonly adminEmail: string;
  readonly tickets: number;
  readonly products: number;
}

export const MAX_PRODUCTS = 3;
export const MAX_TICKETS = 500;

export const USAGE = `Usage: pnpm --filter dev-seed seed [options]

  --api <url>            Tasuke Desk API              (default http://localhost:3000)
  --idp <url>            development identity provider (default http://127.0.0.1:4010)
  --provider <name>      name of that provider in the API (default dev-idp)
  --admin-subject <id>   subject of the bootstrap platform admin (default admin-local)
  --admin-email <email>  e-mail the provider signs for it   (default admin@example.test)
  --tickets <n>          tickets for the whole batch, 1 to ${String(MAX_TICKETS)} (default 60)
  --products <n>         products to create, 1 to ${String(MAX_PRODUCTS)}     (default ${String(MAX_PRODUCTS)})
  --help                 this text
`;

export class UsageError extends Error {}

function integerIn(name: string, raw: string, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new UsageError(`--${name} must be a whole number from ${String(min)} to ${String(max)}`);
  return value;
}

function origin(name: string, raw: string): string {
  if (!URL.canParse(raw)) throw new UsageError(`--${name} must be a URL such as http://localhost:3000`);
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UsageError(`--${name} must be an http or https URL`);
  return raw.replace(/\/+$/, '');
}

/** The command line, with its defaults. `help` is true when the usage was asked for. Never reads the environment or any file. */
export function parseOptions(argv: readonly string[]): { readonly help: boolean; readonly options: Options } {
  let values;
  try {
    // `pnpm run seed -- --tickets 5` may hand the separator on to the script.
    ({ values } = parseArgs({
      args: argv.filter((argument, index) => !(argument === '--' && index === 0)),
      options: {
        api: { type: 'string' },
        idp: { type: 'string' },
        provider: { type: 'string' },
        'admin-subject': { type: 'string' },
        'admin-email': { type: 'string' },
        tickets: { type: 'string' },
        products: { type: 'string' },
        help: { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'invalid arguments');
  }
  const adminEmail = values['admin-email'] ?? 'admin@example.test';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) throw new UsageError('--admin-email must be an e-mail address');
  const adminSubject = values['admin-subject'] ?? 'admin-local';
  if (adminSubject.trim() === '') throw new UsageError('--admin-subject cannot be empty');
  const provider = values.provider ?? 'dev-idp';
  if (provider.trim() === '') throw new UsageError('--provider cannot be empty');
  return {
    help: values.help === true,
    options: {
      api: origin('api', values.api ?? 'http://localhost:3000'),
      idp: origin('idp', values.idp ?? 'http://127.0.0.1:4010'),
      provider,
      adminSubject,
      adminEmail,
      tickets: integerIn('tickets', values.tickets ?? '60', 1, MAX_TICKETS),
      products: integerIn('products', values.products ?? String(MAX_PRODUCTS), 1, MAX_PRODUCTS),
    },
  };
}
