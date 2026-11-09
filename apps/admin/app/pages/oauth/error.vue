<script setup lang="ts">
import { computed } from 'vue';
import AuthFrame from '../../components/auth/AuthFrame.vue';
import UiNotice from '../../components/ui/UiNotice.vue';
import { mcpErrorReferenceOf } from '../../utils/mcp-consent';

/**
 * ADR-0103 §8: the ONE error of an MCP authorization, whatever failed (an unknown client or redirect, PKCE, the organization, an inactive agent, the provider's
 * cancellation, a refused decision): never the reason. The API's `/v1/oauth/authorize` and the panel's consent send the browser here with an opaque reference that
 * their log carries next to the reason; the page shows it when it has the shape of one, and nothing else from the address. No «Reintentar»: the transaction is gone,
 * and the AI client starts a new one.
 */
definePageMeta({ layout: false });

const { t } = useI18n();
const route = useRoute();
useHead({ meta: [{ name: 'referrer', content: 'no-referrer' }] });
const reference = computed(() => mcpErrorReferenceOf(route.query.reference));
</script>

<template>
  <AuthFrame
    :title="t('auth.mcp.error.title')"
    pose="fixing"
  >
    <template #notice>
      <UiNotice
        tone="error"
        :title="t('auth.mcp.error.noticeTitle')"
        data-part="mcp-error"
      >
        {{ t('auth.mcp.error.text') }}
      </UiNotice>
    </template>
    <p
      v-if="reference"
      class="mcp-error__reference"
      data-part="mcp-error-reference"
    >
      {{ t('auth.login.reference', { reference }) }}
    </p>
  </AuthFrame>
</template>

<style scoped>
.mcp-error__reference {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
}
</style>
