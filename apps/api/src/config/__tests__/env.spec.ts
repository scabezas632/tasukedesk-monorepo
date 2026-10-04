import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError, parseEnv } from '../env.js';

describe('parseEnv', () => {
  it('accepts a mongodb URI and applies defaults', () => {
    expect(parseEnv({ MONGODB_URI: 'mongodb://127.0.0.1:27017/tasuke?replicaSet=rs0' })).toEqual({
      MONGODB_URI: 'mongodb://127.0.0.1:27017/tasuke?replicaSet=rs0',
      MONGODB_SERVER_SELECTION_TIMEOUT_MS: 5000,
    });
  });

  it('accepts a srv URI and a numeric string timeout', () => {
    const env = parseEnv({ MONGODB_URI: 'mongodb+srv://cluster.example.com/tasuke', MONGODB_SERVER_SELECTION_TIMEOUT_MS: '2500' });
    expect(env.MONGODB_SERVER_SELECTION_TIMEOUT_MS).toBe(2500);
  });

  it.each([
    ['missing', {}],
    ['empty', { MONGODB_URI: '' }],
    ['not a mongodb scheme', { MONGODB_URI: 'postgres://localhost/db' }],
    ['a bad timeout', { MONGODB_URI: 'mongodb://localhost', MONGODB_SERVER_SELECTION_TIMEOUT_MS: 'soon' }],
    ['a non-positive timeout', { MONGODB_URI: 'mongodb://localhost', MONGODB_SERVER_SELECTION_TIMEOUT_MS: '0' }],
  ])('fails when the configuration is %s', (_, env) => {
    expect(() => parseEnv(env)).toThrow(InvalidEnvironmentError);
  });

  it('names the offending variables but never echoes values (a URI can hold credentials)', () => {
    const secret = 'postgres://user:s3cr3t-pass@localhost/db';
    let message = '';
    try {
      parseEnv({ MONGODB_URI: secret });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('MONGODB_URI');
    expect(message).not.toContain('s3cr3t');
    expect(message).not.toContain('postgres');
  });
});
