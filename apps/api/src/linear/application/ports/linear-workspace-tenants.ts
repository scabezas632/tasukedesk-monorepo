import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';

/**
 * `TAKEN`: another organization already holds the Linear workspace. One workspace belongs to one organization at most, because Linear signs and sends a
 * workspace's webhooks once (to the installation's OAuth app), so they can reach one organization only. Checked before the write; a concurrent writer that
 * wins between the check and the write is answered `TAKEN` after it, which the caller's unit of work rolls back.
 */
export type LinearWorkspaceRecording = 'RECORDED' | 'TAKEN';

/**
 * ADR-0124 §7: which organization a Linear workspace (Linear's `organizationId`) is connected to, asked before any tenant is known, when a webhook arrives.
 * Kept OUTSIDE the tenants' data (`linear_workspace_tenants`, in the global directory's database), ids only. Its writes are always in the tenant of the work
 * in progress (never an argument) and join the unit of work of the connection they describe, so an entry exists exactly while its connection does
 * (CONNECTED or REVOKED). An entry of another organization is never taken over nor removed.
 */
export interface LinearWorkspaceTenants {
  /** The organization connected to `workspaceId`, as committed; `None` for a workspace no organization connected. */
  tenantOf(workspaceId: string): Promise<Option<TenantId>>;
  /** Records the workspace for the organization in context. Recording it again is fine. */
  record(workspaceId: string): Promise<LinearWorkspaceRecording>;
  /** Removes the organization's own entry of the workspace; forgetting what is not there, or another organization's entry, changes nothing. */
  forget(workspaceId: string): Promise<void>;
}
