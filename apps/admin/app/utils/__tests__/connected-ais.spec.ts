import { describe, expect, it } from 'vitest';
import { connectedAiRevocationKey } from '../connected-ais';

describe('connectedAiRevocationKey', () => {
  it('says a grant that no longer exists as gone, and anything else as a failure to try again', () => {
    expect(connectedAiRevocationKey('MCP_GRANT_NOT_FOUND')).toBe('profile.connectedAis.revoke.gone');
    expect(['CONCURRENT_MODIFICATION', 'UNKNOWN', 'RATE_LIMITED'].map(connectedAiRevocationKey)).toEqual(Array(3).fill('profile.connectedAis.revoke.failed'));
  });
});
