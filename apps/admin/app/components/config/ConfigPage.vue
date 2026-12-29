<script setup lang="ts">
import { computed, inject, provide, useId } from 'vue';
import { PANEL_APPLICATION } from '../../utils/applications';
import { SECTION_ROW_SHOWN, sectionLabelKey } from '../../utils/navigation';
import type { SectionId } from '../../utils/navigation';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';
import { CONFIG_PAGE_ACTIONS } from './config-page-actions';

/**
 * The frame of every configuration screen: what it is (title, the product it is about, a line on what it is for), the way up when the screen is inside another (`breadcrumb`, above the title in every state) and the states a screen can be in before it can show
 * anything. A screen that is not for this agent says so and offers nothing: the API still refuses what it must, this only keeps the screen honest.
 * The context line above the title says where the screen is (its section of the rail and the product; the organization and its section; a section of its own names none, and neither do Dojo and Shirase, whose menus have none to name: ADR-0170 §8), unless the row of a section above the frame already says it; the description stays in every state, so a screen that failed or is
 * refused still says what it is for. The header holds the screen's one main action, which the panel gives through `ConfigPageAction`. The `controls` slot holds what chooses the
 * content (a filter of the page), under the header in every state, so the choice stays at hand while the content loads or fails. The `search` slot is the search of a screen that has its field in the row of the title.
 * `description-row`: the description takes the width of the header under the title, the search and the action, for a screen whose title shares its row with them.
 * `framed`: once ready, the screen brings its own frame and heading (an editor with its bar); the other states are told here as ever.
 */
const props = withDefaults(defineProps<{ title: string; description?: string; productName: string; state: 'ready' | 'loading' | 'forbidden' | 'error' | 'noProduct'; code?: string; audience?: 'product' | 'platform' | 'member'; forbidden?: { readonly title: string; readonly text: string }; section?: SectionId; breadcrumb?: { label: string; to: string }; framed?: boolean; descriptionRow?: boolean }>(), {
  description: undefined,
  breadcrumb: undefined,
  code: undefined,
  audience: 'product',
  forbidden: undefined,
  section: undefined,
});
const emit = defineEmits<{ retry: [] }>();
const { t } = useI18n();

const application = inject(PANEL_APPLICATION, undefined);
const sectionName = computed(() => (props.section === undefined || (application?.value ?? 'desk') !== 'desk' ? '' : t(sectionLabelKey(props.section))));
const place = computed(() => (props.audience === 'platform' ? [t('shell.platform.title'), sectionName.value].filter((part) => part !== '').join(' · ') : sectionName.value));
const underRow = inject(SECTION_ROW_SHOWN, undefined);
const actionsId = `cfg-actions-${useId()}`;
provide(CONFIG_PAGE_ACTIONS, `#${actionsId}`);
</script>

<template>
  <slot v-if="framed && state === 'ready'" />
  <section
    v-else
    class="cfg"
    :class="{ 'cfg--under-row': underRow }"
  >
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
    <header
      class="cfg__head"
      :class="{ 'cfg__head--search': $slots.search }"
    >
      <div class="cfg__title">
        <p
          v-if="!underRow && (place || productName)"
          class="cfg__context"
          data-part="context"
        >
          <span v-if="place">{{ place }}</span>
          <span
            v-if="place && productName"
            aria-hidden="true"
          > · </span>
          <span v-if="productName">{{ productName }}</span>
        </p>
        <h1>{{ title }}</h1>
        <p
          v-if="description && !descriptionRow"
          class="cfg__description"
          data-part="description"
        >
          {{ description }}
        </p>
      </div>
      <p
        v-if="description && descriptionRow"
        class="cfg__description cfg__description--row"
        data-part="description"
      >
        {{ description }}
      </p>
      <div
        v-if="$slots.search"
        class="cfg__search"
        data-part="search"
      >
        <slot name="search" />
      </div>
      <div
        :id="actionsId"
        class="cfg__actions"
        data-part="actions"
      />
    </header>
    <div
      v-if="$slots.controls"
      class="cfg__controls"
      data-part="controls"
    >
      <slot name="controls" />
    </div>
    <UiState
      v-if="state === 'loading'"
      kind="loading"
      :title="t('config.loading')"
    />
    <UiState
      v-else-if="state === 'forbidden' && forbidden"
      kind="empty"
      :title="forbidden.title"
      :description="forbidden.text"
      data-part="config-forbidden"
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
  padding: var(--space-5) var(--space-5) var(--space-6);
}

/* One edge per screen: this frame's. A list of tickets on it drops the inset the inbox gives its sheet, so it lines up with the header and the tabs. */
.cfg :deep(.queue-sheet) {
  margin-inline: 0;
}

.cfg__crumbs {
  margin-bottom: calc(-1 * var(--space-2));
}

.cfg__back {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 600;
  color: var(--color-action-text);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.cfg__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--space-3) var(--space-5);
}

.cfg__title {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  flex: 1 1 24rem;
}

/* With a search in the row, the title takes only its words and the field the room between it and the action. */
.cfg__head--search {
  align-items: center;
}

.cfg__head--search .cfg__title {
  flex: 0 1 auto;
}

.cfg__search {
  flex: 0 1 32.5rem;
  min-width: 12rem;
}

/* Where the screen is, in plain muted words above the title (not label caps: those are for term labels). */
.cfg__context {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
}

.cfg__description {
  max-width: 70ch;
  color: var(--color-ink-muted);
}

/* Read right after the title and drawn under the row it shares: nothing in it takes the focus. A maximum width would let it fit beside the title, so the measure
   of its lines comes from the space at their end. */
.cfg__description--row {
  flex: 1 0 100%;
  order: 1;
  max-width: none;
  padding-inline-end: max(0rem, 100% - 70ch);
}

/* The screen's one main action, at the header's trailing edge; empty when the screen has none or is not ready. */
.cfg__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.cfg__actions:empty {
  display: none;
}

@media (max-width: 47.99rem) {
  .cfg {
    padding: var(--space-4) var(--space-3) var(--space-6);
  }

  /* Here the search and the action go under the title, and the description stays with it. */
  .cfg__head--search .cfg__description--row {
    order: 0;
  }
}

/* The row of the section stands where the context line would, with its own height and inset above the title. */
.cfg--under-row {
  padding-block-start: var(--space-2);
}
</style>
