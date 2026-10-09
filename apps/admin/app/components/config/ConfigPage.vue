<script setup lang="ts">
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';

/**
 * The frame of every configuration screen: what it is (title, the product it is about, a line on what it is for), the way up when the screen is inside another (`breadcrumb`, above the title in every state) and the states a screen can be in before it can show
 * anything. A screen that is not for this agent says so and offers nothing: the API still refuses what it must, this only keeps the screen honest.
 */
withDefaults(defineProps<{ title: string; description?: string; productName: string; state: 'ready' | 'loading' | 'forbidden' | 'error' | 'noProduct'; code?: string; audience?: 'product' | 'platform' | 'member'; breadcrumb?: { label: string; to: string } }>(), {
  description: undefined,
  breadcrumb: undefined,
  code: undefined,
  audience: 'product',
});
const emit = defineEmits<{ retry: [] }>();
const { t } = useI18n();
</script>

<template>
  <section class="cfg">
    <nav
      v-if="breadcrumb"
      class="cfg__crumbs"
      :aria-label="t('config.breadcrumb')"
    >
      <NuxtLink
        class="cfg__back"
        data-part="back"
        :to="breadcrumb.to"
      >
        {{ breadcrumb.label }}
      </NuxtLink>
    </nav>
    <header class="cfg__head">
      <div class="cfg__title">
        <h1>{{ title }}</h1>
        <p
          v-if="productName"
          class="cfg__product"
        >
          {{ productName }}
        </p>
      </div>
    </header>
    <p
      v-if="description && state === 'ready'"
      class="cfg__description"
    >
      {{ description }}
    </p>
    <UiState
      v-if="state === 'loading'"
      kind="loading"
      :title="t('config.loading')"
    />
    <UiState
      v-else-if="state === 'forbidden' && audience === 'platform'"
      kind="empty"
      :title="t('config.forbiddenPlatform.title')"
      :description="t('config.forbiddenPlatform.text')"
    />
    <UiState
      v-else-if="state === 'forbidden' && audience === 'member'"
      kind="empty"
      :title="t('config.forbiddenMember.title')"
      :description="t('config.forbiddenMember.text')"
    />
    <UiState
      v-else-if="state === 'forbidden'"
      kind="empty"
      :title="t('config.forbidden.title')"
      :description="t('config.forbidden.text', { product: productName })"
    />
    <UiState
      v-else-if="state === 'noProduct'"
      kind="empty"
      pose="at-work"
      :title="t('config.noProduct.title')"
      :description="t('config.noProduct.text')"
    />
    <UiState
      v-else-if="state === 'error'"
      kind="error"
      pose="fixing"
      :code="code"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          @click="emit('retry')"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <slot v-else />
  </section>
</template>

<style scoped>
.cfg {
  display: grid;
  gap: var(--space-4);
  align-content: start;
  max-width: 72rem;
  padding: var(--space-5) var(--space-5) var(--space-6);
}

.cfg__crumbs {
  margin-bottom: calc(-1 * var(--space-2));
}

.cfg__back {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 600;
  color: var(--color-action);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.cfg__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--space-3);
}

.cfg__product {
  margin-top: var(--space-1);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.cfg__description {
  max-width: 70ch;
  color: var(--color-ink-muted);
}

@media (max-width: 47.99rem) {
  .cfg {
    padding: var(--space-4) var(--space-3) var(--space-6);
  }
}
</style>
