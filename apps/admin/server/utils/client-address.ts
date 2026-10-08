import { isIP } from 'node:net';

export interface ClientAddressInput {
  /** The address of the peer that opened the connection to the panel. */
  readonly socketAddress: string | undefined;
  /** The raw `X-Forwarded-For` header. */
  readonly forwardedFor: string | undefined;
  /** How many proxies in front of the panel are trusted to append to `X-Forwarded-For`; 0 trusts none. */
  readonly trustedHops: number;
}

/**
 * The address of the end user, as far as the panel may know it. Nothing is trusted by default: with 0 trusted hops the socket's
 * address is the answer and the header is not even read. With N trusted hops the chain is `X-Forwarded-For` followed by the
 * socket peer, and the client is the entry N places from the right: whatever a client wrote to the left of the first trusted
 * proxy cannot be picked. A chain shorter than that, or an entry that is not an IP address, falls back to the socket peer.
 */
export function resolveClientAddress({ socketAddress, forwardedFor, trustedHops }: ClientAddressInput): string | undefined {
  if (trustedHops <= 0 || forwardedFor === undefined) return socketAddress;
  const entries = forwardedFor.split(',').map((entry) => entry.trim()).filter((entry) => entry !== '');
  // The socket peer is the first trusted proxy itself, so it is one of the hops: the client is `trustedHops` entries from the right of the header.
  const client = entries.length >= trustedHops ? entries[entries.length - trustedHops] : undefined;
  return client !== undefined && isIP(client) !== 0 ? client : socketAddress;
}
