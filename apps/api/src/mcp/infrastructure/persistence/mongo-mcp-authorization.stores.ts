import type { Model } from 'mongoose';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { TenantId } from '../../../shared/kernel/tenant-id.js';
import type {
  McpAuthorizationCode,
  McpAuthorizationCodeStore,
  McpAuthorizationTransaction,
  McpAuthorizationTransactionStore,
  McpAuthorizedIdentity,
  McpCodeRedemption,
} from '../../application/ports/mcp-authorization.js';
import type { McpOAuthClientId, McpScope } from '../../domain/mcp-oauth-clients.js';
import type { McpAuthorizationCodeDoc, McpAuthorizationTransactionDoc } from './mcp-authorization.schema.js';

const identityOf = (doc: { agentId: Parameters<typeof fromBinary>[0]; provider: string; subject: string }): McpAuthorizedIdentity => ({ agentId: fromBinary(doc.agentId), provider: doc.provider, subject: doc.subject });
const identityDocOf = (identity: McpAuthorizedIdentity) => ({ agentId: toBinary(identity.agentId), provider: identity.provider, subject: identity.subject });

function transactionOf(doc: McpAuthorizationTransactionDoc): McpAuthorizationTransaction {
  return {
    idHash: doc._id,
    tenantId: TenantId(fromBinary(doc.tenantId)),
    clientId: doc.clientId,
    mcpClient: doc.mcpClient as McpOAuthClientId,
    redirectUri: doc.redirectUri,
    codeChallenge: doc.codeChallenge,
    state: doc.state,
    scopes: doc.scopes as McpScope[],
    resource: doc.resource,
    issuer: doc.issuer,
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
    // A transaction stored before the browser binding existed has none: no presented binding ever matches the empty digest, so it cannot continue.
    browserHash: doc.browserHash ?? '',
    ...(doc.identity === undefined || doc.identity === null ? {} : { identity: identityOf(doc.identity) }),
    ...(doc.csrfHash === undefined || doc.csrfHash === null ? {} : { csrfHash: doc.csrfHash }),
  };
}

/** `McpAuthorizationTransactionStore` over the directory database. Binding and deciding are single conditional writes, so of two concurrent ones exactly one wins. */
export class MongoMcpAuthorizationTransactionStore implements McpAuthorizationTransactionStore {
  constructor(private readonly model: Model<McpAuthorizationTransactionDoc>) {}

  async save(transaction: McpAuthorizationTransaction): Promise<void> {
    await this.model.create([
      {
        _id: transaction.idHash,
        tenantId: toBinary(transaction.tenantId),
        clientId: transaction.clientId,
        mcpClient: transaction.mcpClient,
        redirectUri: transaction.redirectUri,
        codeChallenge: transaction.codeChallenge,
        state: transaction.state,
        scopes: [...transaction.scopes],
        resource: transaction.resource,
        issuer: transaction.issuer,
        createdAt: transaction.createdAt,
        expiresAt: transaction.expiresAt,
        browserHash: transaction.browserHash,
      },
    ]);
  }

  async find(idHash: string, now: Date): Promise<Option<McpAuthorizationTransaction>> {
    const doc = await this.model.findOne({ _id: idHash, expiresAt: { $gt: now } }).lean<McpAuthorizationTransactionDoc>().exec();
    return doc === null ? None : Some(transactionOf(doc));
  }

  async bindIdentity(idHash: string, identity: McpAuthorizedIdentity, csrfHash: string, now: Date): Promise<boolean> {
    const { matchedCount } = await this.model
      .updateOne({ _id: idHash, expiresAt: { $gt: now }, identity: null }, { $set: { identity: identityDocOf(identity), csrfHash } })
      .exec();
    return matchedCount === 1;
  }

  async consume(idHash: string, csrfHash: string, now: Date): Promise<Option<McpAuthorizationTransaction>> {
    const doc = await this.model.findOneAndDelete({ _id: idHash, csrfHash, expiresAt: { $gt: now }, identity: { $ne: null } }).lean<McpAuthorizationTransactionDoc>().exec();
    return doc === null ? None : Some(transactionOf(doc));
  }

  async cancel(idHash: string, now: Date): Promise<Option<McpAuthorizationTransaction>> {
    const doc = await this.model.findOneAndDelete({ _id: idHash, expiresAt: { $gt: now }, identity: null }).lean<McpAuthorizationTransactionDoc>().exec();
    return doc === null ? None : Some(transactionOf(doc));
  }
}

function codeOf(doc: McpAuthorizationCodeDoc): McpAuthorizationCode {
  return {
    codeHash: doc._id,
    clientId: doc.clientId,
    mcpClient: doc.mcpClient as McpOAuthClientId,
    redirectUri: doc.redirectUri,
    codeChallenge: doc.codeChallenge,
    resource: doc.resource,
    scopes: doc.scopes as McpScope[],
    identity: identityOf(doc.identity),
    createdAt: doc.createdAt,
    expiresAt: doc.expiresAt,
  };
}

/** `McpAuthorizationCodeStore` behind the tenant chokepoint. Redeeming is one conditional `findOneAndUpdate` on an unused, live code: of two presentations one wins. */
export class MongoMcpAuthorizationCodeStore implements McpAuthorizationCodeStore {
  constructor(private readonly codes: TenantScopedCollection<McpAuthorizationCodeDoc>) {}

  async save(code: McpAuthorizationCode): Promise<void> {
    await this.codes.create([
      {
        _id: code.codeHash,
        clientId: code.clientId,
        mcpClient: code.mcpClient,
        redirectUri: code.redirectUri,
        codeChallenge: code.codeChallenge,
        resource: code.resource,
        scopes: [...code.scopes],
        identity: identityDocOf(code.identity),
        createdAt: code.createdAt,
        expiresAt: code.expiresAt,
        usedAt: null,
        presentedAgainAt: null,
        grantId: null,
      },
    ]);
  }

  async peek(codeHash: string, now: Date): Promise<Option<McpAuthorizationCode>> {
    const doc = await this.codes.findOne({ _id: codeHash, usedAt: null, expiresAt: { $gt: now } });
    return doc === null ? None : Some(codeOf(doc));
  }

  async redeem(codeHash: string, now: Date): Promise<McpCodeRedemption> {
    // Outside any unit of work: the code is spent even when what follows fails, so it can never be presented twice to two successes.
    const spent = await this.codes.findOneAndUpdate({ _id: codeHash, usedAt: null, expiresAt: { $gt: now } }, { $set: { usedAt: now } }, { outsideTransaction: true });
    if (spent !== null) return { kind: 'REDEEMED', code: codeOf(spent) };
    // A used code presented again: recorded on the code in the same write that reads the grant it issued, so a redemption still issuing it sees this one.
    const used = await this.codes.findOneAndUpdate({ _id: codeHash, usedAt: { $ne: null } }, { $set: { presentedAgainAt: now } }, { outsideTransaction: true });
    return used === null ? { kind: 'UNKNOWN' } : { kind: 'ALREADY_USED', grantId: used.grantId === null || used.grantId === undefined ? null : fromBinary(used.grantId) };
  }

  async issued(codeHash: string, grantId: string): Promise<{ readonly presentedAgain: boolean }> {
    const code = await this.codes.findOneAndUpdate({ _id: codeHash }, { $set: { grantId: toBinary(grantId) } }, { outsideTransaction: true });
    return { presentedAgain: code !== null && code.presentedAgainAt !== null && code.presentedAgainAt !== undefined };
  }
}
