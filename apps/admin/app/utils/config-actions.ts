import { portalPath } from './academy-portal';
import type { PortalChanges, PortalOwner } from './academy-portal';
import type { IdentityRequest } from './product-config';
import type { ConfigureReplySettingsRequest, ConfigureSatisfactionSurveyRequest, UpdateTimeInStatusReportSettingsRequest } from '@tasuke/sdk';
import type { ProviderRequest } from './identity-providers';
import type { AddCustomFieldRequest, AddOrganizationCustomFieldRequest, AdoptCustomFieldRequestDefaultRule, CertificateSettings, ChangeCustomFieldRequest, ChangeOrganizationCustomFieldRequest, MailboxMode, RemoveAgentAvatarRequestReason, SetTopicFieldRuleRequestRule, StatusCategory, TagColor } from '@tasuke/sdk';
import { problemCode, problemDependentFieldId, problemField, problemProductIds, problemReason } from './problem';

/** Everything a product administrator can change on the configuration screens. Each one is a request to the BFF and a sentence that says it worked. */
export type ConfigAction =
  | { readonly kind: 'team.create'; readonly productId: string; readonly name: string; readonly level: number }
  | { readonly kind: 'team.level'; readonly teamId: string; readonly level: number }
  | { readonly kind: 'team.rename'; readonly teamId: string; readonly name: string }
  | { readonly kind: 'product.rename'; readonly productId: string; readonly name: string }
  | { readonly kind: 'product.internalRequests'; readonly productId: string; readonly receivesInternalRequests: boolean }
  /** ADR-0170 §4, §7, §8, §10: what each card of the settings of Dojo changes; the API leaves the rest as it is. */
  | { readonly kind: 'dojo.suggestions'; readonly productId: string; readonly suggestsArticles: boolean }
  | { readonly kind: 'dojo.academy'; readonly productId: string; readonly academyName: string | null; readonly academyUrl: string | null }
  | { readonly kind: 'dojo.certificates'; readonly productId: string; readonly sharesCertificates: boolean }
  | { readonly kind: 'dojo.companies'; readonly productId: string; readonly showsCompanyProgress: boolean }
  | { readonly kind: 'dojo.certificateDesign'; readonly productId: string; readonly certificate: CertificateSettings }
  /** ADR-0176 §3: what changes of the portal of an academy, of a product or of a group. */
  | { readonly kind: 'dojo.portal'; readonly owner: PortalOwner; readonly changes: PortalChanges }
  | { readonly kind: 'timeInStatusReport.configure'; readonly productId: string; readonly minimumRole: UpdateTimeInStatusReportSettingsRequest['minimumRole'] }
  | { readonly kind: 'team.addMember'; readonly teamId: string; readonly agentId: string }
  | { readonly kind: 'team.removeMember'; readonly teamId: string; readonly agentId: string }
  | { readonly kind: 'status.add'; readonly productId: string; readonly name: string; readonly category: StatusCategory }
  | { readonly kind: 'status.rename'; readonly productId: string; readonly statusId: string; readonly name: string }
  | { readonly kind: 'status.archive'; readonly productId: string; readonly statusId: string }
  | { readonly kind: 'status.default'; readonly productId: string; readonly statusId: string }
  | { readonly kind: 'topic.add'; readonly productId: string; readonly name: string; readonly parentTopicId?: string }
  | { readonly kind: 'topic.rename'; readonly topicId: string; readonly name: string }
  | { readonly kind: 'topic.archive'; readonly topicId: string }
  | { readonly kind: 'topic.restore'; readonly topicId: string }
  | { readonly kind: 'topic.move'; readonly topicId: string; readonly parentTopicId: string | null }
  | { readonly kind: 'topic.delete'; readonly topicId: string }
  | { readonly kind: 'product.deactivate'; readonly productId: string }
  | { readonly kind: 'product.reactivate'; readonly productId: string }
  | { readonly kind: 'product.delete'; readonly productId: string }
  | { readonly kind: 'tag.add'; readonly productId: string; readonly name: string; readonly color: TagColor | null }
  | { readonly kind: 'tag.rename'; readonly tagId: string; readonly name: string }
  | { readonly kind: 'tag.recolor'; readonly tagId: string; readonly color: TagColor | null }
  | { readonly kind: 'tag.archive'; readonly tagId: string }
  | { readonly kind: 'tag.restore'; readonly tagId: string }
  | { readonly kind: 'companyTags.set'; readonly productId: string; readonly companyId: string; readonly tagIds: readonly string[] }
  | { readonly kind: 'company.create'; readonly name: string }
  | { readonly kind: 'company.rename'; readonly companyId: string; readonly name: string }
  | { readonly kind: 'company.addDomain'; readonly companyId: string; readonly domain: string }
  | { readonly kind: 'company.removeDomain'; readonly companyId: string; readonly domain: string }
  | { readonly kind: 'companySuggestion.dismiss'; readonly domain: string }
  | { readonly kind: 'companySuggestion.restore'; readonly domain: string }
  | { readonly kind: 'agent.register'; readonly displayName: string; readonly email?: string }
  | { readonly kind: 'agent.linkIdentity'; readonly agentId: string; readonly provider: string; readonly subject: string }
  | { readonly kind: 'agent.grantRole'; readonly agentId: string; readonly productId: string; readonly role: 'VIEWER' | 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN' }
  | { readonly kind: 'agent.changeRole'; readonly agentId: string; readonly productId: string; readonly role: 'VIEWER' | 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN' }
  | { readonly kind: 'agent.revokeRole'; readonly agentId: string; readonly productId: string }
  | { readonly kind: 'agent.grantKnowledgeRole'; readonly agentId: string; readonly productId: string; readonly role: 'AUTHOR' | 'EDITOR' }
  | { readonly kind: 'agent.changeKnowledgeRole'; readonly agentId: string; readonly productId: string; readonly role: 'AUTHOR' | 'EDITOR' }
  | { readonly kind: 'agent.revokeKnowledgeRole'; readonly agentId: string; readonly productId: string }
  | { readonly kind: 'agent.grantPublisher'; readonly agentId: string }
  | { readonly kind: 'agent.revokePublisher'; readonly agentId: string }
  | { readonly kind: 'agent.platformAdmin'; readonly agentId: string; readonly platformAdmin: boolean }
  | { readonly kind: 'agent.privacyOfficer'; readonly agentId: string; readonly privacyOfficer: boolean }
  | { readonly kind: 'agent.deactivate'; readonly agentId: string }
  | { readonly kind: 'agent.revokeInvitation'; readonly agentId: string }
  | { readonly kind: 'agent.reactivate'; readonly agentId: string }
  | { readonly kind: 'agent.removeAvatar'; readonly agentId: string; readonly reason: RemoveAgentAvatarRequestReason }
  | { readonly kind: 'apiKey.revoke'; readonly keyId: string }
  | { readonly kind: 'provider.create'; readonly request: ProviderRequest }
  | { readonly kind: 'provider.update'; readonly providerId: string; readonly request: ProviderRequest }
  | { readonly kind: 'provider.enabled'; readonly providerId: string; readonly enabled: boolean }
  | { readonly kind: 'provider.remove'; readonly providerId: string }
  | { readonly kind: 'provider.rotateKey'; readonly providerId: string }
  | { readonly kind: 'provider.removeKey'; readonly providerId: string; readonly kid: string }
  | ({ readonly kind: 'identity.configure'; readonly productId: string } & IdentityRequest)
  // ADR-0116: the product groups of the organization, for its administrator; a group's customer identity takes the same request as a product's.
  | { readonly kind: 'productGroup.rename'; readonly groupId: string; readonly name: string }
  | { readonly kind: 'productGroup.delete'; readonly groupId: string }
  | { readonly kind: 'productGroup.addMember'; readonly groupId: string; readonly productId: string }
  | { readonly kind: 'productGroup.removeMember'; readonly groupId: string; readonly productId: string }
  | { readonly kind: 'productGroup.addAlias'; readonly groupId: string; readonly productId: string; readonly topicId: string; readonly label?: string }
  | { readonly kind: 'productGroup.renameAlias'; readonly groupId: string; readonly aliasId: string; readonly label: string }
  | { readonly kind: 'productGroup.reorderAliases'; readonly groupId: string; readonly aliasIds: readonly string[] }
  | { readonly kind: 'productGroup.removeAlias'; readonly groupId: string; readonly aliasId: string }
  | ({ readonly kind: 'productGroup.identity'; readonly groupId: string } & IdentityRequest)
  | { readonly kind: 'replies.configure'; readonly productId: string; readonly settings: ConfigureReplySettingsRequest }
  | { readonly kind: 'satisfactionSurvey.configure'; readonly productId: string; readonly body: ConfigureSatisfactionSurveyRequest }
  | { readonly kind: 'mailbox.register'; readonly address: string; readonly aliases: readonly string[]; readonly productId: string | null; readonly plusAddressing: boolean; readonly mode: MailboxMode }
  | { readonly kind: 'mailbox.update'; readonly mailboxId: string; readonly aliases: readonly string[]; readonly plusAddressing: boolean; readonly mode: MailboxMode }
  | { readonly kind: 'mailbox.disconnect'; readonly mailboxId: string }
  // ADR-0118 §2, §4, §9: the custom field catalog of a product («Formulario») and the rule each topic fixes for a field.
  | { readonly kind: 'customField.add'; readonly productId: string; readonly field: AddCustomFieldRequest }
  | { readonly kind: 'customField.change'; readonly productId: string; readonly fieldId: string; readonly field: ChangeCustomFieldRequest }
  | { readonly kind: 'customField.reorder'; readonly productId: string; readonly fieldIds: readonly string[] }
  | { readonly kind: 'customField.archive'; readonly productId: string; readonly fieldId: string }
  | { readonly kind: 'customField.restore'; readonly productId: string; readonly fieldId: string }
  /** ADR-0120 §2, §7: the PRODUCT_ADMIN uses a field of the organization in the product (the API's default rule when none is given), and stops using it. */
  | { readonly kind: 'customField.adopt'; readonly productId: string; readonly fieldId: string; readonly defaultRule?: AdoptCustomFieldRequestDefaultRule }
  | { readonly kind: 'customField.stopUsing'; readonly productId: string; readonly fieldId: string }
  /** ADR-0120 §5: the tenant admin makes a field of the product the organization's, with the same id. */
  | { readonly kind: 'customField.promote'; readonly productId: string; readonly fieldId: string }
  /** ADR-0120 §1, §3, §7: the tenant admin's catalog of the organization. */
  | { readonly kind: 'organizationField.add'; readonly field: AddOrganizationCustomFieldRequest }
  | { readonly kind: 'organizationField.change'; readonly fieldId: string; readonly field: ChangeOrganizationCustomFieldRequest }
  | { readonly kind: 'organizationField.archive'; readonly fieldId: string }
  | { readonly kind: 'organizationField.restore'; readonly fieldId: string }
  | { readonly kind: 'fieldRule.set'; readonly productId: string; readonly topicId: string; readonly fieldId: string; readonly rule: SetTopicFieldRuleRequestRule }
  | { readonly kind: 'fieldRule.clear'; readonly productId: string; readonly topicId: string; readonly fieldId: string };

export interface ConfigRequest {
  readonly method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly url: string;
  readonly body?: unknown;
  readonly successKey: string;
}

const id = encodeURIComponent;

export function requestOf(action: ConfigAction): ConfigRequest {
  switch (action.kind) {
    case 'team.create':
      return { method: 'POST', url: `/api/products/${id(action.productId)}/teams`, body: { name: action.name, level: action.level }, successKey: 'config.toast.teamCreated' };
    case 'team.level':
      return { method: 'PUT', url: `/api/teams/${id(action.teamId)}/level`, body: { level: action.level }, successKey: 'config.toast.levelChanged' };
    case 'team.rename':
      return { method: 'PUT', url: `/api/teams/${id(action.teamId)}/name`, body: { name: action.name }, successKey: 'config.toast.teamRenamed' };
    case 'product.rename':
      return { method: 'PUT', url: `/api/products/${id(action.productId)}/name`, body: { name: action.name }, successKey: 'config.toast.productRenamed' };
    case 'product.internalRequests':
      return {
        method: 'PUT',
        url: `/api/products/${id(action.productId)}/internal-requests`,
        body: { receivesInternalRequests: action.receivesInternalRequests },
        successKey: action.receivesInternalRequests ? 'config.toast.internalRequestsOn' : 'config.toast.internalRequestsOff',
      };
    case 'dojo.suggestions':
      return {
        method: 'PATCH',
        url: `/api/knowledge/products/${id(action.productId)}/settings`,
        body: { suggestsArticles: action.suggestsArticles },
        successKey: action.suggestsArticles ? 'dojo.settings.suggestions.on' : 'dojo.settings.suggestions.off',
      };
    case 'dojo.academy':
      return {
        method: 'PATCH',
        url: `/api/knowledge/products/${id(action.productId)}/settings`,
        body: { academyName: action.academyName, academyUrl: action.academyUrl },
        successKey: 'dojo.settings.academy.saved',
      };
    case 'dojo.certificates':
      return {
        method: 'PATCH',
        url: `/api/knowledge/products/${id(action.productId)}/settings`,
        body: { sharesCertificates: action.sharesCertificates },
        successKey: action.sharesCertificates ? 'dojo.settings.certificates.on' : 'dojo.settings.certificates.off',
      };
    case 'dojo.certificateDesign':
      return { method: 'PATCH', url: `/api/knowledge/products/${id(action.productId)}/settings`, body: { certificate: action.certificate }, successKey: 'dojo.certificateDesign.saved' };
    case 'dojo.portal': {
      const { on } = action.changes;
      return { method: 'PATCH', url: portalPath(action.owner), body: action.changes, successKey: on === undefined ? 'dojo.portal.saved' : on ? 'dojo.portal.turnedOn' : 'dojo.portal.turnedOff' };
    }
    case 'dojo.companies':
      return {
        method: 'PATCH',
        url: `/api/knowledge/products/${id(action.productId)}/settings`,
        body: { showsCompanyProgress: action.showsCompanyProgress },
        successKey: action.showsCompanyProgress ? 'dojo.settings.companies.on' : 'dojo.settings.companies.off',
      };
    case 'team.addMember':
      return { method: 'POST', url: `/api/teams/${id(action.teamId)}/members`, body: { agentId: action.agentId }, successKey: 'config.toast.memberAdded' };
    case 'team.removeMember':
      return { method: 'DELETE', url: `/api/teams/${id(action.teamId)}/members/${id(action.agentId)}`, successKey: 'config.toast.memberRemoved' };
    case 'status.add':
      return { method: 'POST', url: `/api/products/${id(action.productId)}/statuses`, body: { name: action.name, category: action.category }, successKey: 'config.toast.statusAdded' };
    case 'status.rename':
      return { method: 'PUT', url: `/api/products/${id(action.productId)}/statuses/${id(action.statusId)}/name`, body: { name: action.name }, successKey: 'config.toast.statusRenamed' };
    case 'status.archive':
      return { method: 'POST', url: `/api/products/${id(action.productId)}/statuses/${id(action.statusId)}/archive`, successKey: 'config.toast.statusArchived' };
    case 'status.default':
      return { method: 'PUT', url: `/api/products/${id(action.productId)}/default-new-status`, body: { statusId: action.statusId }, successKey: 'config.toast.defaultChanged' };
    case 'topic.add':
      return {
        method: 'POST',
        url: `/api/products/${id(action.productId)}/topics`,
        body: { name: action.name, ...(action.parentTopicId === undefined ? {} : { parentTopicId: action.parentTopicId }) },
        successKey: 'config.toast.topicAdded',
      };
    case 'topic.rename':
      return { method: 'PUT', url: `/api/topics/${id(action.topicId)}/name`, body: { name: action.name }, successKey: 'config.toast.topicRenamed' };
    case 'topic.archive':
      return { method: 'POST', url: `/api/topics/${id(action.topicId)}/archive`, successKey: 'config.toast.topicArchived' };
    case 'topic.restore':
      return { method: 'POST', url: `/api/topics/${id(action.topicId)}/restore`, successKey: 'config.toast.topicRestored' };
    case 'topic.move':
      return { method: 'PUT', url: `/api/topics/${id(action.topicId)}/parent`, body: { parentTopicId: action.parentTopicId }, successKey: 'config.toast.topicMoved' };
    case 'topic.delete':
      return { method: 'DELETE', url: `/api/topics/${id(action.topicId)}`, successKey: 'config.toast.topicDeleted' };
    case 'product.deactivate':
      return { method: 'POST', url: `/api/products/${id(action.productId)}/deactivate`, successKey: 'platform.toast.productDeactivated' };
    case 'product.reactivate':
      return { method: 'POST', url: `/api/products/${id(action.productId)}/reactivate`, successKey: 'platform.toast.productReactivated' };
    case 'product.delete':
      return { method: 'DELETE', url: `/api/products/${id(action.productId)}`, successKey: 'platform.toast.productDeleted' };
    case 'tag.add':
      return { method: 'POST', url: `/api/products/${id(action.productId)}/tags`, body: { name: action.name, color: action.color }, successKey: 'config.toast.tagAdded' };
    case 'tag.rename':
      return { method: 'PUT', url: `/api/tags/${id(action.tagId)}/name`, body: { name: action.name }, successKey: 'config.toast.tagRenamed' };
    case 'tag.recolor':
      return { method: 'PUT', url: `/api/tags/${id(action.tagId)}/color`, body: { color: action.color }, successKey: 'config.toast.tagRecolored' };
    case 'tag.archive':
      return { method: 'POST', url: `/api/tags/${id(action.tagId)}/archive`, successKey: 'config.toast.tagArchived' };
    case 'tag.restore':
      return { method: 'POST', url: `/api/tags/${id(action.tagId)}/restore`, successKey: 'config.toast.tagRestored' };
    case 'companyTags.set':
      return { method: 'PUT', url: `/api/products/${id(action.productId)}/company-tags/${id(action.companyId)}`, body: { tagIds: [...action.tagIds] }, successKey: 'config.toast.companyTagsChanged' };
    case 'company.create':
      return { method: 'POST', url: '/api/companies', body: { name: action.name }, successKey: 'config.toast.companyCreated' };
    case 'company.rename':
      return { method: 'PUT', url: `/api/companies/${id(action.companyId)}/name`, body: { name: action.name }, successKey: 'config.toast.companyRenamed' };
    case 'company.addDomain':
      return { method: 'POST', url: `/api/companies/${id(action.companyId)}/domains`, body: { domain: action.domain }, successKey: 'config.toast.domainAdded' };
    case 'company.removeDomain':
      return { method: 'DELETE', url: `/api/companies/${id(action.companyId)}/domains/${id(action.domain)}`, successKey: 'config.toast.domainRemoved' };
    case 'companySuggestion.dismiss':
      return { method: 'POST', url: `/api/company-suggestions/${id(action.domain)}/dismiss`, successKey: 'config.toast.suggestionDismissed' };
    case 'companySuggestion.restore':
      return { method: 'POST', url: `/api/company-suggestions/${id(action.domain)}/restore`, successKey: 'config.toast.suggestionRestored' };
    case 'agent.register':
      return { method: 'POST', url: '/api/agents', body: { displayName: action.displayName, ...(action.email === undefined ? {} : { email: action.email }) }, successKey: 'platform.toast.agentRegistered' };
    case 'agent.linkIdentity':
      return { method: 'POST', url: `/api/agents/${id(action.agentId)}/identities`, body: { provider: action.provider, subject: action.subject }, successKey: 'platform.toast.identityLinked' };
    case 'agent.grantRole':
      return { method: 'PUT', url: `/api/agents/${id(action.agentId)}/roles/${id(action.productId)}`, body: { role: action.role }, successKey: 'platform.toast.roleGranted' };
    case 'agent.changeRole':
      // The same request as granting: the API grants when there is no role in the product and changes it when there is one.
      return { method: 'PUT', url: `/api/agents/${id(action.agentId)}/roles/${id(action.productId)}`, body: { role: action.role }, successKey: 'platform.toast.roleChanged' };
    case 'agent.revokeRole':
      return { method: 'DELETE', url: `/api/agents/${id(action.agentId)}/roles/${id(action.productId)}`, successKey: 'platform.toast.roleRevoked' };
    // ADR-0170 §9: the roles of Dojo, a list of their own; granting and changing are the same request too.
    case 'agent.grantKnowledgeRole':
      return { method: 'PUT', url: `/api/agents/${id(action.agentId)}/knowledge-roles/${id(action.productId)}`, body: { role: action.role }, successKey: 'platform.toast.roleGranted' };
    case 'agent.changeKnowledgeRole':
      return { method: 'PUT', url: `/api/agents/${id(action.agentId)}/knowledge-roles/${id(action.productId)}`, body: { role: action.role }, successKey: 'platform.toast.roleChanged' };
    case 'agent.revokeKnowledgeRole':
      return { method: 'DELETE', url: `/api/agents/${id(action.agentId)}/knowledge-roles/${id(action.productId)}`, successKey: 'platform.toast.roleRevoked' };
    // ADR-0173 §9: the role Publicador, of the organization.
    case 'agent.grantPublisher':
      return { method: 'PUT', url: `/api/agents/${id(action.agentId)}/bulletin-publisher`, successKey: 'platform.toast.roleGranted' };
    case 'agent.revokePublisher':
      return { method: 'DELETE', url: `/api/agents/${id(action.agentId)}/bulletin-publisher`, successKey: 'platform.toast.roleRevoked' };
    case 'agent.privacyOfficer':
      return {
        method: action.privacyOfficer ? 'PUT' : 'DELETE',
        url: `/api/agents/${id(action.agentId)}/privacy-officer`,
        successKey: action.privacyOfficer ? 'platform.toast.privacyOfficerMarked' : 'platform.toast.privacyOfficerUnmarked',
      };
    case 'agent.platformAdmin':
      return {
        method: action.platformAdmin ? 'PUT' : 'DELETE',
        url: `/api/agents/${id(action.agentId)}/platform-admin`,
        successKey: action.platformAdmin ? 'platform.toast.platformAdminMarked' : 'platform.toast.platformAdminUnmarked',
      };
    case 'agent.deactivate':
      return { method: 'POST', url: `/api/agents/${id(action.agentId)}/deactivation`, successKey: 'platform.toast.agentDeactivated' };
    case 'agent.revokeInvitation':
      return { method: 'DELETE', url: `/api/agents/${id(action.agentId)}/invitations`, successKey: 'platform.toast.invitationRevoked' };
    case 'agent.reactivate':
      return { method: 'POST', url: `/api/agents/${id(action.agentId)}/reactivation`, successKey: 'platform.toast.agentReactivated' };
    case 'agent.removeAvatar':
      // ADR-0102 §2.10: a DELETE that carries the reason, which the API keeps in the audit and tells the agent.
      return { method: 'DELETE', url: `/api/agents/${id(action.agentId)}/avatar`, body: { reason: action.reason }, successKey: 'platform.toast.avatarRemoved' };
    case 'apiKey.revoke':
      return { method: 'POST', url: `/api/api-keys/${id(action.keyId)}/revocation`, successKey: 'platform.toast.keyRevoked' };
    case 'provider.create':
      return { method: 'POST', url: '/api/identity-providers', body: action.request, successKey: 'platform.toast.providerCreated' };
    case 'provider.update':
      return { method: 'PUT', url: `/api/identity-providers/${id(action.providerId)}`, body: action.request, successKey: 'platform.toast.providerUpdated' };
    case 'provider.enabled':
      return {
        method: action.enabled ? 'PUT' : 'DELETE',
        url: `/api/identity-providers/${id(action.providerId)}/enabled`,
        successKey: action.enabled ? 'platform.toast.providerEnabled' : 'platform.toast.providerDisabled',
      };
    case 'provider.remove':
      return { method: 'DELETE', url: `/api/identity-providers/${id(action.providerId)}`, successKey: 'platform.toast.providerRemoved' };
    case 'provider.rotateKey':
      return { method: 'POST', url: `/api/identity-providers/${id(action.providerId)}/client-keys`, successKey: 'platform.toast.keyRotated' };
    case 'provider.removeKey':
      return { method: 'DELETE', url: `/api/identity-providers/${id(action.providerId)}/client-keys/${id(action.kid)}`, successKey: 'platform.toast.clientKeyRemoved' };
    case 'mailbox.register':
      return { method: 'POST', url: '/api/mailboxes', body: { address: action.address, aliases: [...action.aliases], productId: action.productId, plusAddressing: action.plusAddressing, mode: action.mode }, successKey: 'mailboxes.toast.registered' };
    case 'mailbox.update':
      return { method: 'PUT', url: `/api/mailboxes/${id(action.mailboxId)}`, body: { aliases: [...action.aliases], plusAddressing: action.plusAddressing, mode: action.mode }, successKey: 'mailboxes.toast.updated' };
    case 'mailbox.disconnect':
      return { method: 'DELETE', url: `/api/mailboxes/${id(action.mailboxId)}/connection`, successKey: 'mailboxes.toast.disconnected' };
    case 'satisfactionSurvey.configure':
      return { method: 'PUT', url: `/api/products/${id(action.productId)}/satisfaction-survey`, body: action.body, successKey: 'config.toast.satisfactionSurveyConfigured' };
    case 'timeInStatusReport.configure':
      return { method: 'PUT', url: `/api/products/${id(action.productId)}/time-in-status-report`, body: { minimumRole: action.minimumRole }, successKey: 'config.toast.timeInStatusReportConfigured' };
    case 'replies.configure':
      return { method: 'PUT', url: `/api/products/${id(action.productId)}/reply-settings`, body: { ...action.settings }, successKey: 'config.toast.repliesConfigured' };
    case 'identity.configure':
      return { method: 'PUT', url: `/api/products/${id(action.productId)}/customer-identity`, body: identityBody(action), successKey: 'config.toast.identityConfigured' };
    case 'customField.add':
      return { method: 'POST', url: `/api/products/${id(action.productId)}/custom-fields`, body: action.field, successKey: 'config.toast.customFieldAdded' };
    case 'customField.change':
      return { method: 'PUT', url: `/api/products/${id(action.productId)}/custom-fields/${id(action.fieldId)}`, body: action.field, successKey: 'config.toast.customFieldChanged' };
    case 'customField.reorder':
      return { method: 'PUT', url: `/api/products/${id(action.productId)}/custom-fields/order`, body: { fieldIds: [...action.fieldIds] }, successKey: 'config.toast.customFieldsReordered' };
    case 'customField.archive':
      return { method: 'POST', url: `/api/products/${id(action.productId)}/custom-fields/${id(action.fieldId)}/archive`, successKey: 'config.toast.customFieldArchived' };
    case 'customField.restore':
      return { method: 'POST', url: `/api/products/${id(action.productId)}/custom-fields/${id(action.fieldId)}/restore`, successKey: 'config.toast.customFieldRestored' };
    case 'customField.adopt':
      return {
        method: 'POST',
        url: `/api/products/${id(action.productId)}/custom-fields/${id(action.fieldId)}/adopt`,
        body: action.defaultRule === undefined ? {} : { defaultRule: action.defaultRule },
        successKey: 'config.toast.customFieldAdopted',
      };
    case 'customField.stopUsing':
      return { method: 'POST', url: `/api/products/${id(action.productId)}/custom-fields/${id(action.fieldId)}/stop-using`, successKey: 'config.toast.customFieldStoppedUsing' };
    case 'customField.promote':
      return { method: 'POST', url: '/api/organization/custom-fields/promotions', body: { productId: action.productId, fieldId: action.fieldId }, successKey: 'config.toast.customFieldPromoted' };
    case 'organizationField.add':
      return { method: 'POST', url: '/api/organization/custom-fields', body: action.field, successKey: 'organizationFields.toast.added' };
    case 'organizationField.change':
      return { method: 'PUT', url: `/api/organization/custom-fields/${id(action.fieldId)}`, body: action.field, successKey: 'organizationFields.toast.changed' };
    case 'organizationField.archive':
      return { method: 'POST', url: `/api/organization/custom-fields/${id(action.fieldId)}/archive`, successKey: 'organizationFields.toast.archived' };
    case 'organizationField.restore':
      return { method: 'POST', url: `/api/organization/custom-fields/${id(action.fieldId)}/restore`, successKey: 'organizationFields.toast.restored' };
    case 'fieldRule.set':
      return { method: 'PUT', url: `/api/products/${id(action.productId)}/topics/${id(action.topicId)}/field-rules/${id(action.fieldId)}`, body: { rule: action.rule }, successKey: 'config.toast.fieldRuleSet' };
    case 'fieldRule.clear':
      return { method: 'DELETE', url: `/api/products/${id(action.productId)}/topics/${id(action.topicId)}/field-rules/${id(action.fieldId)}`, successKey: 'config.toast.fieldRuleCleared' };
    case 'productGroup.rename':
      return { method: 'PUT', url: `/api/product-groups/${id(action.groupId)}/name`, body: { name: action.name }, successKey: 'platform.toast.productGroupRenamed' };
    case 'productGroup.delete':
      return { method: 'DELETE', url: `/api/product-groups/${id(action.groupId)}`, successKey: 'platform.toast.productGroupDeleted' };
    case 'productGroup.addMember':
      return { method: 'POST', url: `/api/product-groups/${id(action.groupId)}/members`, body: { productId: action.productId }, successKey: 'platform.toast.productGroupMemberAdded' };
    case 'productGroup.removeMember':
      return { method: 'DELETE', url: `/api/product-groups/${id(action.groupId)}/members/${id(action.productId)}`, successKey: 'platform.toast.productGroupMemberRemoved' };
    case 'productGroup.addAlias':
      return {
        method: 'POST',
        url: `/api/product-groups/${id(action.groupId)}/aliases`,
        body: { productId: action.productId, topicId: action.topicId, ...(action.label === undefined ? {} : { label: action.label }) },
        successKey: 'platform.toast.productGroupAliasAdded',
      };
    case 'productGroup.renameAlias':
      return { method: 'PUT', url: `/api/product-groups/${id(action.groupId)}/aliases/${id(action.aliasId)}/label`, body: { label: action.label }, successKey: 'platform.toast.productGroupAliasRenamed' };
    case 'productGroup.reorderAliases':
      return { method: 'PUT', url: `/api/product-groups/${id(action.groupId)}/aliases/order`, body: { aliasIds: [...action.aliasIds] }, successKey: 'platform.toast.productGroupAliasesReordered' };
    case 'productGroup.removeAlias':
      return { method: 'DELETE', url: `/api/product-groups/${id(action.groupId)}/aliases/${id(action.aliasId)}`, successKey: 'platform.toast.productGroupAliasRemoved' };
    case 'productGroup.identity':
      return { method: 'PUT', url: `/api/product-groups/${id(action.groupId)}/customer-identity`, body: identityBody(action), successKey: 'config.toast.identityConfigured' };
  }
}

/** The customer identity as the API takes it, for a product or a group: only the parts that were given. */
function identityBody(action: IdentityRequest): Record<string, unknown> {
  return {
    issuer: action.issuer,
    ...(action.jwksUri === undefined ? {} : { jwksUri: action.jwksUri }),
    ...(action.publicKeys === undefined ? {} : { publicKeys: action.publicKeys }),
    ...(action.algorithms === undefined ? {} : { algorithms: action.algorithms }),
    ...(action.allowedOrigins === undefined ? {} : { allowedOrigins: action.allowedOrigins }),
  };
}

/**
 * A refusal's code, its fixed `reason` when the API names one (why a signature was refused, ADR-0087 §5), and what a refused custom field is about (ADR-0118
 * §2, §5).
 */
export type ConfigOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: string;
      readonly reason?: string;
      /** ADR-0118 §2: the input a refused custom field is about (`INVALID_CUSTOM_FIELD_DATA` only, so other refusals keep their plain code). */
      readonly field?: string;
      /** ADR-0118 §5: the field whose condition a field controls, when that keeps it from being archived (`CUSTOM_FIELD_CONTROLS_OTHERS`). */
      readonly dependentFieldId?: string;
      /** ADR-0120 §7: the products where a field of the organization is still in use (`ORGANIZATION_CUSTOM_FIELD_IN_USE`), by id. */
      readonly productIds?: readonly string[];
    };

export interface ConfigDeps {
  readonly api: (url: string, options: { method: string; body?: unknown }) => Promise<unknown>;
  /** Reads the configuration again (the directory every screen shares). */
  readonly refresh: () => Promise<unknown>;
  readonly notify: (successKey: string) => void;
}

/**
 * Sends one action and, when the API accepts it, reads the configuration again and then says so: once the toast shows, the screen shows what was saved, so an edit made after
 * it is not overwritten by the new reading. A refusal comes back as its code for the dialog to show; nothing is announced. A failed new reading does not undo the change: the
 * write went through, it is announced, and the next reading shows it.
 */
export async function runConfigAction(action: ConfigAction, { api, refresh, notify }: ConfigDeps): Promise<ConfigOutcome> {
  const request = requestOf(action);
  try {
    await api(request.url, request.body === undefined ? { method: request.method } : { method: request.method, body: request.body });
  } catch (error) {
    const reason = problemReason(error);
    const code = problemCode(error);
    const field = code === 'INVALID_CUSTOM_FIELD_DATA' ? problemField(error) : undefined;
    const dependentFieldId = problemDependentFieldId(error);
    const productIds = code === 'ORGANIZATION_CUSTOM_FIELD_IN_USE' ? problemProductIds(error) : undefined;
    return {
      ok: false,
      code,
      ...(reason === undefined ? {} : { reason }),
      ...(field === undefined ? {} : { field }),
      ...(dependentFieldId === undefined ? {} : { dependentFieldId }),
      ...(productIds === undefined ? {} : { productIds }),
    };
  }
  try {
    await refresh();
  } catch {
    // The change is made; what is on screen catches up with the next reading.
  }
  notify(request.successKey);
  return { ok: true };
}
