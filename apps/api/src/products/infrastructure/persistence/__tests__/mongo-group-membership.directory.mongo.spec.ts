import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoGroupMembershipDirectory } from '../mongo-group-membership.directory.js';
import { ProductGroupSchema } from '../product-group.schema.js';
import type { ProductGroupDoc } from '../product-group.schema.js';

const GROUP = '00000000-0000-7000-8000-0000000000d1';
const EMPTY_GROUP = '00000000-0000-7000-8000-0000000000d2';
const FOREIGN_GROUP = '00000000-0000-7000-8000-0000000000d3';
const PORTAL = '00000000-0000-7000-8000-0000000000a1';
const BILLING = '00000000-0000-7000-8000-0000000000a2';
const OUTSIDE = '00000000-0000-7000-8000-0000000000a3';

/** ADR-0116 §13: the current members of a group, for the destinations of a move or a split of a ticket that entered through it. */
describe('MongoGroupMembershipDirectory', () => {
  let db: TestDatabase;
  let groups: Model<ProductGroupDoc>;
  let directory: MongoGroupMembershipDirectory;

  const aGroup = (id: string, members: readonly string[] | undefined) => ({
    _id: toBinary(id),
    version: 1,
    name: 'Secret group name',
    ...(members === undefined ? {} : { members: members.map(toBinary) }),
    aliases: [],
    createdAt: new Date('2026-11-17T09:00:00.000Z'),
    updatedAt: new Date('2026-11-17T09:00:00.000Z'),
  });

  beforeAll(async () => {
    db = await openTestDatabase();
    groups = db.connection.model<ProductGroupDoc>('ProductGroup', ProductGroupSchema);
    await groups.init();
    directory = new MongoGroupMembershipDirectory(scoped(groups));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await groups.deleteMany({});
    await scoped(groups).create([aGroup(GROUP, [PORTAL, BILLING]), aGroup(EMPTY_GROUP, undefined)]);
    await inTenant(OTHER_TENANT_ID, () => scoped(groups).create([aGroup(FOREIGN_GROUP, [OUTSIDE])]));
  });

  it('answers the current members of a group of the organization, whatever the letter case of its id', async () => {
    expect([...(await directory.membersOf(GROUP.toUpperCase()))].sort()).toEqual([PORTAL, BILLING]);
    expect(await directory.isMember(GROUP, BILLING.toUpperCase())).toBe(true);
    expect(await directory.isMember(GROUP, OUTSIDE)).toBe(false);
  });

  it('answers no members for a group without them, one that does not exist and one of another organization', async () => {
    expect(await directory.membersOf(EMPTY_GROUP)).toEqual([]);
    expect(await directory.membersOf(OUTSIDE)).toEqual([]);
    expect(await directory.membersOf(FOREIGN_GROUP)).toEqual([]);
    expect(await directory.isMember(FOREIGN_GROUP, OUTSIDE)).toBe(false);
  });

  it('never takes a value that is not an id to the store, whose BSON conversion would throw on it', async () => {
    expect(await directory.membersOf('Portal Acme')).toEqual([]);
    expect(await directory.isMember('Portal Acme', PORTAL)).toBe(false);
    expect(await directory.isMember(GROUP, 'Portal')).toBe(false);
  });
});
