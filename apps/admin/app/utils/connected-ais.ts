/**
 * ADR-0103 §7, «IAs conectadas»: the words of a revocation the API refused. A grant that no longer exists (revoked from another tab, expired, replaced) is said as
 * such (the profile page settles that one itself: it closes the dialog and reads the list again); anything else (the network, a conflict with a refresh, a fault)
 * can be tried again.
 */
export function connectedAiRevocationKey(code: string): string {
  return code === 'MCP_GRANT_NOT_FOUND' ? 'profile.connectedAis.revoke.gone' : 'profile.connectedAis.revoke.failed';
}
