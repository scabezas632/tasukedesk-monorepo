import { describe, expect, it } from 'vitest';
import { uriForDatabase } from './mongo-uri.js';

describe('uriForDatabase', () => {
  it.each([
    ['the shape of the in-memory replica set', 'mongodb://127.0.0.1:27017/?replicaSet=testset', 'mongodb://127.0.0.1:27017/db1?replicaSet=testset'],
    ['no slash before the options', 'mongodb://127.0.0.1:27017?replicaSet=testset', 'mongodb://127.0.0.1:27017/db1?replicaSet=testset'],
    ['no options', 'mongodb://127.0.0.1:27017', 'mongodb://127.0.0.1:27017/db1'],
    ['a database already in the path (replaced, not appended)', 'mongodb://127.0.0.1:27017/other?replicaSet=testset', 'mongodb://127.0.0.1:27017/db1?replicaSet=testset'],
    ['several hosts', 'mongodb://a:1,b:2/?replicaSet=rs', 'mongodb://a:1,b:2/db1?replicaSet=rs'],
  ])('puts the database in the path for %s', (_, base, expected) => {
    expect(uriForDatabase(base, 'db1')).toBe(expected);
  });

  it.each(['postgres://localhost/db', 'mongodb+srv://cluster.example.net/', '127.0.0.1:27017', ''])(
    'refuses %j instead of silently returning a URI that points at the wrong database',
    (base) => {
      expect(() => uriForDatabase(base, 'db1')).toThrow(/Unsupported test MongoDB URI/);
    },
  );

  it('refuses a database name that would change the URI structure', () => {
    expect(() => uriForDatabase('mongodb://127.0.0.1:27017/', 'a/b?x=1')).toThrow(/Invalid test database name/);
  });
});
