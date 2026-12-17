<script setup lang="ts">
import { computed } from 'vue';
import type { McpConsent, McpConsentScopesItem } from '@tasuke/sdk';
import UiIcon from '../ui/UiIcon.vue';
import { mcpClientDisplayName } from '../../utils/ai-assistants';
import { isLoopbackHost, mcpScopeKeyOf } from '../../utils/mcp-consent';

/**
 * ADR-0103 §7, proposal A of the consent: the facts of an MCP authorization in one list, label caps over each value like the facts of a ticket (the organization, who
 * signs in once known, the host the browser returns to, at the same level as the others), then, once the agent signed in, what the AI may do (its scopes, in words)
 * and what it may not. Presentational: the page decides when it shows.
 */
const props = defineProps<{ consent: McpConsent }>();
const { t, te } = useI18n();

/** Claude Code returns to this computer (a loopback redirect): its host alone would read like a website. */
const returnsTo = computed(() => (isLoopbackHost(props.consent.redirectHost) ? t('auth.mcp.consent.thisComputer', { host: props.consent.redirectHost }) : props.consent.redirectHost));
/** ADR-0133 §1: a client with a name of its own in the panel's language (mcp-remote) is named so; every other one keeps the API's name. */
const clientName = computed(() => mcpClientDisplayName(t, te, props.consent.client, props.consent.clientName));
const signedIn = computed(() => props.consent.status === 'AWAITING_CONSENT');
/** The scopes of an action, never a kind of content (ADR-0153 §4, ADR-0156 §7). */
type ActionScope = Extract<McpConsentScopesItem, 'mcp:reply' | 'mcp:edit' | 'mcp:note' | 'mcp:escalate' | 'mcp:linear'>;
const ACTION_SCOPES: ReadonlySet<string> = new Set<ActionScope>(['mcp:reply', 'mcp:edit', 'mcp:note', 'mcp:escalate', 'mcp:linear']);
/**
 * ADR-0104 §2, §8: a scope beyond the facts lets the AI read text people wrote on the tickets. The consent then says that a third party processes it, and «No podrá»
 * stops saying it cannot read what people write: it names what never leaves instead (the content of the files, the customers' e-mail).
 */
const readsContent = computed(() => props.consent.scopes.some((scope) => scope !== 'mcp:tickets' && !ACTION_SCOPES.has(scope)));
/**
 * ADR-0153 §4, §8 and ADR-0156 §7, §12: the scopes of an action (`mcp:reply` and the four groups `mcp:edit`, `mcp:note`, `mcp:escalate` and `mcp:linear`) let the AI write or
 * change things in the agent's name, so «No podrá» stops saying it cannot (it names what it still cannot do) while any of them is asked for. An action is not a kind of
 * content: it never counts as reading content.
 */
const actsToo = computed(() => props.consent.scopes.some((scope) => ACTION_SCOPES.has(scope)));
/**
 * What the AI may not read, by the scopes asked for: with the facts alone, nothing people write (one line); with a content scope, each kind of content it was
 * not given by name, then what never leaves whatever is given. A scope the panel does not know never removes a line: it can only describe less, never more.
 */
/** The line of each content scope (every scope of the contract but the facts, the attachments, which changes the last line instead, and the action scopes), in the order the consent says them: a new scope fails the build until it has one. */
const CANNOT_READ: Readonly<Record<Exclude<McpConsentScopesItem, 'mcp:tickets' | 'mcp:attachments' | ActionScope>, string>> = {
  'mcp:conversation': 'auth.mcp.consent.cannotReadConversation',
  'mcp:internal-notes': 'auth.mcp.consent.cannotReadNotes',
  'mcp:escalation-dialogue': 'auth.mcp.consent.cannotReadDialogue',
  'mcp:ticket-data': 'auth.mcp.consent.cannotReadTicketData',
};
const cannotRead = computed((): string[] => {
  if (!readsContent.value) return [t('auth.mcp.consent.cannotRead')];
  const asked = new Set<string>(props.consent.scopes);
  const kinds = Object.entries(CANNOT_READ) as [McpConsentScopesItem, string][];
  // ADR-0157 §1: with `mcp:attachments` asked, the last line no longer says it cannot see the content of the attachments, only what is still never shown.
  const other = asked.has('mcp:attachments') ? 'auth.mcp.consent.cannotReadOtherWithAttachments' : 'auth.mcp.consent.cannotReadOther';
  return [...kinds.filter(([scope]) => !asked.has(scope)).map(([, key]) => t(key)), t(other)];
});
/**
 * A scope in words (`auth.mcp.consent.scopes.<name>`). One this panel has no words for yet is never hidden and never passed off as described: it reads as a
 * permission the panel does not know, with the name the API gives it.
 */
const scopeText = (scope: string): string => {
  const key = mcpScopeKeyOf(scope);
  return key !== undefined && te(key) ? t(key) : t('auth.mcp.consent.unknownScope', { scope });
};
</script>

<template>
  <dl
    class="consent-facts"
    data-part="consent-facts"
  >
    <div v-if="consent.organizationName">
      <dt>{{ t('auth.mcp.consent.organization') }}</dt>
      <dd data-part="consent-organization">
        {{ consent.organizationName }}
      </dd>
    </div>
    <div v-if="signedIn && consent.agentName">
      <dt>{{ t('auth.mcp.consent.as') }}</dt>
      <dd data-part="consent-agent">
        {{ consent.agentName }}
      </dd>
    </div>
    <div>
      <dt>{{ t('auth.mcp.consent.returnsTo') }}</dt>
      <dd data-part="consent-redirect-host">
        {{ returnsTo }}
      </dd>
    </div>
  </dl>
  <template v-if="signedIn">
    <div class="consent-scopes">
      <p class="consent-scopes__head">
        {{ t('auth.mcp.consent.can') }}
      </p>
      <ul
        class="consent-scopes__list"
        data-part="consent-can"
      >
        <li
          v-for="scope in consent.scopes"
          :key="scope"
          class="consent-scopes__yes"
        >
          <UiIcon
            name="check"
            :size="18"
          />
          <span>{{ scopeText(scope) }}</span>
        </li>
      </ul>
    </div>
    <div class="consent-scopes">
      <p class="consent-scopes__head">
        {{ t('auth.mcp.consent.cannot') }}
      </p>
      <ul
        class="consent-scopes__list"
        data-part="consent-cannot"
      >
        <li
          v-for="line in cannotRead"
          :key="line"
          class="consent-scopes__no"
        >
          <UiIcon
            name="minus"
            :size="18"
          />
          <span>{{ line }}</span>
        </li>
        <li class="consent-scopes__no">
          <UiIcon
            name="minus"
            :size="18"
          />
          <span>{{ t(actsToo ? 'auth.mcp.consent.cannotWriteExceptActions' : 'auth.mcp.consent.cannotWrite') }}</span>
        </li>
      </ul>
    </div>
    <p
      v-if="readsContent"
      class="consent-notice"
      data-part="consent-content-notice"
    >
      {{ t('auth.mcp.consent.contentNotice', { client: clientName }) }}
    </p>
  </template>
</template>

<style scoped>
.consent-facts {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: var(--space-3) 0;
  border-block: 1px solid var(--color-line);
}

.consent-facts > div {
  display: grid;
  gap: 2px;
}

.consent-facts dt {
  font: 700 var(--text-xs) var(--font-title);
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--color-ink-muted);
}

.consent-facts dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.consent-scopes {
  display: grid;
  gap: var(--space-2);
}

.consent-scopes__head {
  margin: 0;
  font-weight: 700;
  font-size: var(--text-sm);
}

.consent-scopes__list {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--text-sm);
}

.consent-scopes__list li {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-2);
  align-items: start;
}

.consent-scopes__yes :deep(svg) {
  color: var(--color-success-line);
}

.consent-scopes__no :deep(svg) {
  color: var(--color-ink-muted);
}

.consent-notice {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
