<script setup lang="ts">
import { computed } from 'vue';
import PersonalQuickRepliesPanel from '../../components/quick-replies/PersonalQuickRepliesPanel.vue';
import ProductQuickRepliesPanel from '../../components/quick-replies/ProductQuickRepliesPanel.vue';
import TeamQuickRepliesPanel from '../../components/quick-replies/TeamQuickRepliesPanel.vue';
import UiTabs from '../../components/ui/UiTabs.vue';
import { quickRepliesAddress, quickReplyScopes, scopeOf } from '../../composables/quick-reply-scopes';
import type { QuickReplyScope } from '../../composables/quick-reply-scopes';

/**
 * «Respuestas rápidas» (ADR-0080 §2, §9): one page with a scope filter, Producto / Equipo / Mías, showing only the scopes this agent may manage. The scope is in the address
 * (`?scope=product|team|mine`), so a link opens on it; each scope is its own panel, which reads and changes its replies as before.
 */
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { agent, productId } = useWorkspace();
const scopes = computed(() => quickReplyScopes(agent.value, productId.value));
const scope = computed(() => scopeOf(route.query, scopes.value));
const tabs = computed(() => scopes.value.map((id) => ({ id, label: t(`config.quickReplies.page.scopes.${id}`) })));
const select = (id: string): void => {
  void router.replace(quickRepliesAddress(id as QuickReplyScope, route.query));
};
useHead({ title: () => t('config.quickReplies.page.title') });
</script>

<template>
  <ProductQuickRepliesPanel
    v-if="scope === 'product'"
    :title="t('config.quickReplies.page.title')"
  >
    <template #controls>
      <UiTabs
        :model-value="scope"
        :tabs="tabs"
        :label="t('config.quickReplies.page.scope')"
        data-part="quick-replies-scope"
        @update:model-value="select"
      />
    </template>
  </ProductQuickRepliesPanel>
  <TeamQuickRepliesPanel
    v-else-if="scope === 'team'"
    :title="t('config.quickReplies.page.title')"
  >
    <template #controls>
      <UiTabs
        :model-value="scope"
        :tabs="tabs"
        :label="t('config.quickReplies.page.scope')"
        data-part="quick-replies-scope"
        @update:model-value="select"
      />
    </template>
  </TeamQuickRepliesPanel>
  <PersonalQuickRepliesPanel
    v-else
    :title="t('config.quickReplies.page.title')"
  >
    <template #controls>
      <UiTabs
        :model-value="scope"
        :tabs="tabs"
        :label="t('config.quickReplies.page.scope')"
        data-part="quick-replies-scope"
        @update:model-value="select"
      />
    </template>
  </PersonalQuickRepliesPanel>
</template>
