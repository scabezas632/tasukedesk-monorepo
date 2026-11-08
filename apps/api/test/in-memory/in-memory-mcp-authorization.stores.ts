import { None, Some } from '../../src/shared/kernel/result.js';
import type { Option } from '../../src/shared/kernel/result.js';
import type {
  McpAuthorizationCode,
  McpAuthorizationCodeStore,
  McpAuthorizationTransaction,
  McpAuthorizationTransactionStore,
  McpAuthorizedIdentity,
  McpCodeRedemption,
} from '../../src/mcp/application/ports/mcp-authorization.js';

/** `McpAuthorizationTransactionStore` in memory, with the semantics of the Mongo one (the contract suite runs on both). */
export class InMemoryMcpAuthorizationTransactionStore implements McpAuthorizationTransactionStore {
  private readonly rows = new Map<string, McpAuthorizationTransaction>();

  save(transaction: McpAuthorizationTransaction): Promise<void> {
    if (this.rows.has(transaction.idHash)) throw new Error('A transaction reference was drawn twice');
    this.rows.set(transaction.idHash, transaction);
    return Promise.resolve();
  }

  find(idHash: string, now: Date): Promise<Option<McpAuthorizationTransaction>> {
    const row = this.rows.get(idHash);
    return Promise.resolve(row !== undefined && row.expiresAt > now ? Some(row) : None);
  }

  bindIdentity(idHash: string, identity: McpAuthorizedIdentity, csrfHash: string, now: Date): Promise<boolean> {
    const row = this.rows.get(idHash);
    if (row === undefined || row.expiresAt <= now || row.identity !== undefined) return Promise.resolve(false);
    this.rows.set(idHash, { ...row, identity, csrfHash });
    return Promise.resolve(true);
  }

  consume(idHash: string, csrfHash: string, now: Date): Promise<Option<McpAuthorizationTransaction>> {
    const row = this.rows.get(idHash);
    if (row === undefined || row.expiresAt <= now || row.identity === undefined || row.csrfHash !== csrfHash) return Promise.resolve(None);
    this.rows.delete(idHash);
    return Promise.resolve(Some(row));
  }

  cancel(idHash: string, now: Date): Promise<Option<McpAuthorizationTransaction>> {
    const row = this.rows.get(idHash);
    if (row === undefined || row.expiresAt <= now || row.identity !== undefined) return Promise.resolve(None);
    this.rows.delete(idHash);
    return Promise.resolve(Some(row));
  }

  size(): number {
    return this.rows.size;
  }
}

/** `McpAuthorizationCodeStore` in memory, with the semantics of the Mongo one. */
export class InMemoryMcpAuthorizationCodeStore implements McpAuthorizationCodeStore {
  private readonly rows = new Map<string, { code: McpAuthorizationCode; used: boolean; presentedAgain: boolean; grantId: string | null }>();

  save(code: McpAuthorizationCode): Promise<void> {
    if (this.rows.has(code.codeHash)) throw new Error('An authorization code was drawn twice');
    this.rows.set(code.codeHash, { code, used: false, presentedAgain: false, grantId: null });
    return Promise.resolve();
  }

  peek(codeHash: string, now: Date): Promise<Option<McpAuthorizationCode>> {
    const row = this.rows.get(codeHash);
    return Promise.resolve(row === undefined || row.used || row.code.expiresAt <= now ? None : Some(row.code));
  }

  redeem(codeHash: string, now: Date): Promise<McpCodeRedemption> {
    const row = this.rows.get(codeHash);
    if (row === undefined) return Promise.resolve({ kind: 'UNKNOWN' });
    if (row.used) {
      row.presentedAgain = true;
      return Promise.resolve({ kind: 'ALREADY_USED', grantId: row.grantId });
    }
    if (row.code.expiresAt <= now) return Promise.resolve({ kind: 'UNKNOWN' });
    row.used = true;
    return Promise.resolve({ kind: 'REDEEMED', code: row.code });
  }

  issued(codeHash: string, grantId: string): Promise<{ readonly presentedAgain: boolean }> {
    const row = this.rows.get(codeHash);
    if (row !== undefined) row.grantId = grantId;
    return Promise.resolve({ presentedAgain: row?.presentedAgain === true });
  }

  all(): readonly McpAuthorizationCode[] {
    return [...this.rows.values()].map((row) => row.code);
  }
}
