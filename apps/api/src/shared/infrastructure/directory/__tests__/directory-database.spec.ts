import { describe, expect, it } from 'vitest';
import { directoryDatabaseOf } from '../directory-database.js';

describe('directoryDatabaseOf (ADR-0030 §3: the directory is a database of its own in the same cluster)', () => {
  it.each([
    ['mongodb://localhost:27017/tasuke', 'tasuke_directory'],
    ['mongodb://localhost:27017/tasuke?replicaSet=rs0', 'tasuke_directory'],
    ['mongodb://user:p%40ss@a.example.com:27017,b.example.com:27017/desk?authSource=admin', 'desk_directory'],
    ['mongodb+srv://user:secret@cluster0.example.mongodb.net/prod?retryWrites=true', 'prod_directory'],
  ])('names the directory after the database of %s', (uri, expected) => {
    expect(directoryDatabaseOf(uri)).toBe(expected);
  });

  it.each(['mongodb://localhost:27017', 'mongodb://localhost:27017/', 'mongodb://localhost:27017/?replicaSet=rs0'])(
    'uses the driver default database (test) when %s names none',
    (uri) => {
      expect(directoryDatabaseOf(uri)).toBe('test_directory');
    },
  );

  it('refuses a URI that is not a MongoDB one, without echoing it', () => {
    expect(() => directoryDatabaseOf('postgres://user:s3cr3t@localhost/db')).toThrow(/^Not a MongoDB connection string$/);
  });
});
