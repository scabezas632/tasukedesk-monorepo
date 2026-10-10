import { existsSync, globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** `apps/api/src`, where every repository, reader and module of the API lives. */
const SRC = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * The files that may touch a Mongoose model, a driver collection or the connection directly, each with its reason (ADR-0030: «una sola compuerta»). Everything
 * else reaches MongoDB through `TenantScopedCollection` only. A file listed here that no longer exists fails the test, so the list never outlives its reasons.
 */
const RAW_ACCESS_EXCEPTIONS: ReadonlyArray<{ readonly file: string; readonly classes: readonly string[]; readonly reason: string }> = [
  { file: 'shared/infrastructure/persistence/tenant-scoped-collection.ts', classes: ['TenantScopedCollection'], reason: 'The chokepoint itself.' },
  {
    file: 'shared/infrastructure/persistence/aggregate-writer.ts',
    classes: ['AggregateWriter'],
    reason: 'Writes the outbox rows of every aggregate (stamped with the tenant of the event) and the tenants directory, which is not tenant-scoped.',
  },
  {
    file: 'shared/infrastructure/messaging/in-process-event-dispatcher.ts',
    classes: ['InProcessEventDispatcher'],
    reason: 'The relay: claims outbox rows across tenants by design and runs each handler inside the tenant of its row.',
  },
  { file: 'shared/infrastructure/persistence/mongo-inbox.ts', classes: ['MongoInbox'], reason: 'Deduplicates (consumer, event id), unique across tenants; used by the dispatcher only.' },
  ...['mongo.module.ts', 'mongo.setup.ts', 'mongo-connection.lifecycle.ts', 'mongo-readiness-probe.ts', 'mongo-transaction-runner.ts'].map((name) => ({
    file: `shared/infrastructure/persistence/${name}`,
    classes: [],
    reason: 'Connection plumbing (open, close, index creation, ping, transactions): reads and writes no document.',
  })),
  {
    file: 'identity/infrastructure/persistence/agent.schema.ts',
    classes: [],
    reason: 'Registers the model of the admin-set sentinel once per connection (reuses `connection.models`); the repository wraps it in the chokepoint.',
  },
  { file: 'tenancy/infrastructure/persistence/mongo-tenant.repository.ts', classes: ['MongoTenantRepository'], reason: 'The tenants directory (ADR-0030 §3): not data of one tenant.' },
  {
    file: 'identity/infrastructure/persistence/mongo-used-token.store.ts',
    classes: ['MongoUsedTokenStore'],
    reason: 'The replay store of external agent tokens is installation-wide on purpose (a used jti is refused in every tenant); the directory in S5.',
  },
  {
    file: 'audit/infrastructure/persistence/mongo-audit-entry.repository.ts',
    classes: ['MongoAuditEntryRepository'],
    reason: 'Appended by the dispatcher inside the tenant of each event; no route reads it yet. The first read for a tenant moves it behind the chokepoint.',
  },
];

/** Types of a raw handle: whoever holds one can read or write any tenant's documents. */
const RAW_TYPES = new Set(['Model', 'Connection', 'Collection', 'Db', 'mongoose.Model', 'mongoose.Connection', 'mongo.Collection', 'mongo.Db']);
/** Property names that open a raw handle wherever they appear (`connection.collection('x')`, `model.collection.find`, `connection.models`, `connection.useDb`). */
const RAW_PROPERTIES = new Set(['collection', 'models', 'useDb']);

const allowedClasses = new Set(['TenantScopedCollection', ...RAW_ACCESS_EXCEPTIONS.flatMap((entry) => entry.classes)]);

/** Where a value annotated with a raw type may go: wrapped in the chokepoint (or handed to an exception), possibly through `model.db` and a `*Model(...)` registration helper. */
function flowsIntoAllowedClass(identifier: ts.Node): boolean {
  let node = identifier;
  for (;;) {
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node && parent.name.text === 'model') {
      // `connection.model('Name', Schema)`: a registration (the provider then hands the model to a factory, checked there). A lookup chained into a query is not.
      const call = parent.parent;
      return ts.isCallExpression(call) && call.expression === parent && call.arguments.length >= 2 && !ts.isPropertyAccessExpression(call.parent);
    }
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node && parent.name.text === 'db') {
      node = parent;
      continue;
    }
    if (ts.isCallExpression(parent) && parent.arguments.some((arg) => arg === node) && /Model$/.test(parent.expression.getText())) {
      node = parent;
      continue;
    }
    if (ts.isNewExpression(parent) && (parent.arguments ?? []).some((arg) => arg === node)) return allowedClasses.has(parent.expression.getText());
    return false;
  }
}

/** Every raw access in one source file, as `file:line what`. The fixtures below also run it on purpose-made sources. */
function rawAccessesIn(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const report = (node: ts.Node, what: string): void => {
    found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} ${what}`);
  };
  const rawType = (type: ts.TypeNode | undefined): string | undefined =>
    type !== undefined && ts.isTypeReferenceNode(type) && RAW_TYPES.has(type.typeName.getText(source)) ? type.typeName.getText(source) : undefined;

  const visit = (node: ts.Node): void => {
    // A class (a repository, a reader, a guard) that keeps a raw handle as a member or a constructor parameter.
    if ((ts.isParameter(node) && ts.isConstructorDeclaration(node.parent)) || ts.isPropertyDeclaration(node)) {
      const type = rawType(node.type);
      if (type !== undefined) report(node, `a class holds a raw ${type}`);
    }
    if (ts.isPropertyAccessExpression(node) && (RAW_PROPERTIES.has(node.name.text) || (node.expression.getText(source) === 'mongoose' && ['connection', 'model', 'models'].includes(node.name.text)))) {
      report(node, `opens a raw handle with .${node.name.text}`);
    }
    // A raw handle a function receives (a module factory): it may only be wrapped in the chokepoint, handed to an exception, or registered.
    if (ts.isFunctionLike(node) && !ts.isConstructorDeclaration(node) && 'body' in node && node.body !== undefined) {
      for (const parameter of node.parameters) {
        const type = rawType(parameter.type);
        if (type === undefined || !ts.isIdentifier(parameter.name)) continue;
        const name = parameter.name.text;
        const uses = (inner: ts.Node): void => {
          if (ts.isIdentifier(inner) && inner.text === name && !(ts.isPropertyAccessExpression(inner.parent) && inner.parent.name === inner) && !flowsIntoAllowedClass(inner)) {
            report(inner, `uses a raw ${type} outside the chokepoint`);
          }
          ts.forEachChild(inner, uses);
        };
        ts.forEachChild(node.body, uses);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const exceptionFiles = new Set(RAW_ACCESS_EXCEPTIONS.map((entry) => entry.file));
const productionFiles = globSync('**/*.ts', { cwd: SRC }).filter((file) => !file.split('/').includes('__tests__') && !file.endsWith('.spec.ts'));

describe('architecture: repositories and readers reach MongoDB only through the tenant chokepoint (ADR-0030)', () => {
  it('scans the production sources of the API', () => {
    expect(productionFiles.length).toBeGreaterThan(200);
    expect(productionFiles).toContain('ticketing/infrastructure/persistence/mongo-ticket.repository.ts');
  });

  it('finds no raw model, collection or connection access outside the chokepoint and its listed exceptions', () => {
    const found = productionFiles.filter((file) => !exceptionFiles.has(file)).flatMap((file) => rawAccessesIn(file, readFileSync(`${SRC}${file}`, 'utf8')));
    expect(found).toEqual([]);
  });

  it('keeps no exception for a file that is gone, and explains every one', () => {
    expect(RAW_ACCESS_EXCEPTIONS.filter((entry) => !existsSync(`${SRC}${entry.file}`))).toEqual([]);
    expect(RAW_ACCESS_EXCEPTIONS.filter((entry) => entry.reason.trim().length < 20)).toEqual([]);
  });

  // The detector itself, on sources made for it: each one is a way a new store could slip past the chokepoint.
  describe.each<[string, string]>([
    [
      'a repository that keeps the Mongoose model',
      `import type { Model } from 'mongoose';
       export class MongoThingRepository { constructor(private readonly model: Model<ThingDoc>) {} find() { return this.model.find({}); } }`,
    ],
    [
      'a reader that keeps the connection',
      `import { Inject } from '@nestjs/common';
       export class ThingReader { @Inject(MONGO_CONNECTION) private readonly connection!: Connection; }`,
    ],
    ['a reader that opens a driver collection', `export class ThingReader { constructor(private readonly things: TenantScopedCollection<ThingDoc>, private readonly c: { collection(n: string): unknown }) {} list() { return this.c.collection('things'); } }`],
    ['a store that reaches the driver collection of a model', `export class ThingStore { constructor(private readonly things: { collection: unknown }) {} raw() { return this.things.collection; } }`],
    ['a module factory that hands the raw model to a repository', `export const p = { useFactory: (model: Model<ThingDoc>, writer: AggregateWriter) => new MongoThingRepository(model, writer) };`],
    ['a module factory that queries the model itself', `export const p = { useFactory: (model: Model<ThingDoc>) => ({ all: () => model.find({}) }) };`],
    ['a module factory that looks a model up and queries it', `export const p = { useFactory: (connection: Connection) => connection.model('Thing').find({}) };`],
    ['the global mongoose connection', `import mongoose from 'mongoose'; export const count = () => mongoose.connection.db;`],
  ])('the detector catches %s', (_, code) => {
    it('reports it', () => {
      expect(rawAccessesIn('fixture.ts', code)).not.toEqual([]);
    });
  });

  it('accepts what the modules do today: register a model, wrap it in the chokepoint, register a helper model on its connection', () => {
    const code = `export const providers = [
      { provide: THING_MODEL, useFactory: (connection: Connection) => connection.model<ThingDoc>('Thing', ThingSchema) },
      { provide: THING_REPOSITORY, useFactory: (model: Model<ThingDoc>, tenants: TenantContext) => new MongoThingRepository(new TenantScopedCollection(model, tenants), new TenantScopedCollection(sentinelModel(model.db), tenants)) },
    ];`;
    expect(rawAccessesIn('fixture.ts', code)).toEqual([]);
  });
});
