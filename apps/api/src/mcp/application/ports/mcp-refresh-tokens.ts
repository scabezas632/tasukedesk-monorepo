/** A refresh token of an MCP grant: the plaintext is handed to the client once and kept nowhere; the grant keeps the hash. */
export interface GeneratedMcpRefreshToken {
  readonly plaintext: string;
  /** SHA-256 (hex) of the secret part. */
  readonly hash: string;
}

/** Everything that touches MCP refresh token material (ADR-0103 §3, as ADR-0040 §3-§4). */
export interface McpRefreshTokens {
  /** A fresh random token: the first one of a grant. */
  generate(): GeneratedMcpRefreshToken;
  /** The token that follows `presentedHash` in `grantId`, DERIVED from a server secret: the same token always yields the same successor (a retry gets it again). */
  successorOf(grantId: string, presentedHash: string): GeneratedMcpRefreshToken;
  /** The hash of a presented token, or `undefined` when it is not shaped like one (nothing is looked up for it). */
  hashOf(presented: string): string | undefined;
}
