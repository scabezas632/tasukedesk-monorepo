<script setup lang="ts">
import { computed } from 'vue';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../../components/config/ConfigPageAction.vue';
import BulletinBoardPanel from '../../../components/shirase/BulletinBoardPanel.vue';
import UiIcon from '../../../components/ui/UiIcon.vue';
import { useBulletinBoard, useBulletinCatalog } from '../../../composables/useBulletins';
import { useNow } from '../../../composables/useNow';
import { usePolling } from '../../../composables/usePolling';
import { mayDraft, mayPublish } from '../../../utils/bulletins';
import { problemCode } from '../../../utils/problem';

/** ADR-0173 §2: Shirase › «Comunicados», its home. It refreshes itself like the other queues, keeping what is on screen when a reading fails. */
const { t } = useI18n();
useHead({ title: () => t('shirase.bulletins.title') });
const { me, agent } = useWorkspace();
const board = useBulletinBoard();
const catalog = useBulletinCatalog();
const now = useNow();
const refresh = (): Promise<unknown> => Promise.all([board.refresh(), catalog.refresh()]);
usePolling(() => void refresh(), 30_000);

const ready = computed(() => board.data.value !== undefined && catalog.data.value !== undefined && agent.value !== undefined);
const failure = computed<unknown>(() => (ready.value ? undefined : (board.error.value ?? catalog.error.value ?? me.error.value)));
const state = computed(() => (ready.value ? 'ready' : failure.value === undefined || failure.value === null ? 'loading' : 'error'));
const hasComponents = computed(() => catalog.data.value !== undefined && (catalog.data.value.components.length > 0 || catalog.data.value.groups.some((group) => group.components.length > 0)));
const retry = (): Promise<unknown> => Promise.all([me.refresh(), refresh()]);
</script>

<template>
  <ConfigPage
    :title="t('shirase.bulletins.title')"
    :description="t('shirase.bulletins.description')"
    product-name=""
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <ConfigPageAction v-if="mayDraft(agent) && hasComponents">
      <NuxtLink
        class="new"
        to="/shirase/bulletins/new"
        data-part="new-bulletin"
      >
        <UiIcon name="plus" />
        <span class="new__wide">{{ t('shirase.bulletins.new') }}</span>
        <span
          class="new__phone"
          aria-hidden="true"
        >{{ t('shirase.bulletins.newShort') }}</span>
      </NuxtLink>
    </ConfigPageAction>
    <BulletinBoardPanel
      v-if="board.data.value && catalog.data.value"
      :board="board.data.value"
      :catalog="catalog.data.value"
      :publishes="mayPublish(agent)"
      :drafts="mayDraft(agent)"
      :administers="agent?.platformAdmin === true"
      :now="now"
    />
  </ConfigPage>
</template>

<style scoped>
.new {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
  padding: var(--space-2) var(--space-4);
  font-weight: 600;
  text-decoration: none;
  color: var(--color-action-ink);
  background: var(--color-action);
  border-radius: var(--radius-md);
}

.new:hover {
  background: var(--color-action-hover);
}

.new__phone {
  display: none;
}

/* A phone says it in one word; the whole name stays for a screen reader. */
@media (max-width: 47.99rem) {
  .new__phone {
    display: inline;
  }

  .new__wide {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}
</style>
