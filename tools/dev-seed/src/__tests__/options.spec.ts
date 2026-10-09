import { describe, expect, it } from 'vitest';
import { parseOptions, UsageError } from '../options.js';

describe('parseOptions', () => {
  it('has the defaults of a local development stack', () => {
    expect(parseOptions([])).toEqual({
      help: false,
      options: { api: 'http://localhost:3000', idp: 'http://127.0.0.1:4010', provider: 'dev-idp', adminSubject: 'admin-local', adminEmail: 'admin@example.test', tickets: 60, products: 3 },
    });
  });

  it('reads every flag and drops the trailing slash of a URL', () => {
    const { options } = parseOptions(['--api', 'http://localhost:3900/', '--idp', 'http://127.0.0.1:4910', '--provider', 'other', '--admin-subject', 'root', '--admin-email', 'root@example.test', '--tickets', '12', '--products', '1']);
    expect(options).toEqual({ api: 'http://localhost:3900', idp: 'http://127.0.0.1:4910', provider: 'other', adminSubject: 'root', adminEmail: 'root@example.test', tickets: 12, products: 1 });
  });

  it('accepts the separator that pnpm may hand on and the help flag', () => {
    expect(parseOptions(['--', '--tickets', '5']).options.tickets).toBe(5);
    expect(parseOptions(['--help']).help).toBe(true);
  });

  it.each([
    ['a ticket count that is not a number', ['--tickets', 'many']],
    ['no tickets', ['--tickets', '0']],
    ['too many tickets', ['--tickets', '501']],
    ['more products than there are blueprints', ['--products', '4']],
    ['an API that is not a URL', ['--api', 'localhost']],
    ['an API that is not http', ['--api', 'ftp://localhost']],
    ['an e-mail that is not one', ['--admin-email', 'nobody']],
    ['an empty subject', ['--admin-subject', ' ']],
    ['an unknown flag', ['--env-file', '.env']],
    ['a positional argument', ['extra']],
  ])('refuses %s', (_label, argv) => {
    expect(() => parseOptions(argv)).toThrow(UsageError);
  });
});
