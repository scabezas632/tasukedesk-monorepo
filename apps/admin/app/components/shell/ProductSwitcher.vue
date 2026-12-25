<script setup lang="ts">
import { computed, ref } from 'vue';
import { searchProducts } from '../../utils/navigation';
import type { ProductRef } from '../../utils/navigation';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';

/** Chooses which product the panel works in. With one product there is nothing to choose, so it is only a label. The list is a menu (open, close, focus) with a search box in it. */
const props = defineProps<{ products: readonly ProductRef[]; current: string }>();
const emit = defineEmits<{ select: [productId: string] }>();
const { t } = useI18n();

const open = ref(false);
const query = ref('');

const current = computed(() => props.products.find((product) => product.id === props.current));
/** What the block says: the product in use, or the platform on the screens that belong to no product. */
const name = computed(() => current.value?.name ?? t('shell.switcher.platform'));
const found = computed(() => searchProducts(props.products, query.value));

function onToggle(next: boolean): void {
  open.value = next;
  query.value = '';
}

function choose(id: string, close: () => void): void {
  emit('select', id);
  close();
}
</script>

<template>
  <div class="switcher">
    <p
      v-if="products.length < 2"
      class="switcher__single"
    >
      <span
        class="switcher__name"
        data-part="switcher-name"
      >{{ name }}</span>
    </p>
    <UiMenu
      v-else
      :open="open"
      part="trigger"
      variant="rail"
      haspopup="listbox"
      focus-on-open
      floating
      trigger-class="switcher__trigger"
      panel-class="switcher__panel"
      :label="t('shell.switcher.label', { product: name })"
      @update:open="onToggle"
    >
      <template #trigger>
        <span
          class="switcher__name"
          data-part="switcher-name"
        >{{ name }}</span>
        <UiIcon
          name="chevron-down"
          :size="18"
        />
      </template>
      <template #default="{ close }">
        <input
          v-model="query"
          class="switcher__search"
          type="search"
          :aria-label="t('shell.switcher.search')"
          :placeholder="t('shell.switcher.search')"
          autocomplete="off"
        >
        <ul
          v-if="found.length > 0"
          class="switcher__list"
          role="listbox"
          :aria-label="t('shell.switcher.products')"
        >
          <li
            v-for="product in found"
            :key="product.id"
            role="presentation"
          >
            <button
              class="switcher__option"
              type="button"
              role="option"
              :aria-selected="product.id === current?.id ? 'true' : 'false'"
              @click="choose(product.id, close)"
            >
              <span>{{ product.name }}</span> <span
                v-if="product.prefix"
                class="switcher__prefix"
              >{{ product.prefix }}</span>
            </button>
          </li>
        </ul>
        <p
          v-else
          class="switcher__none"
          data-part="none"
        >
          {{ t('shell.switcher.none') }}
        </p>
      </template>
    </UiMenu>
  </div>
</template>

<style scoped>
.switcher {
  position: relative;
}

/* A plain row of the rail, the same in both applications: the name, the chevron and a line under it. */
.switcher__single,
.switcher :deep(.switcher__trigger) {
  width: 100%;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  font-weight: 700;
  color: var(--color-rail-ink);
  border: 0;
  border-bottom: 1px solid var(--color-rail-divider);
  border-radius: 0;
}

.switcher__single {
  display: flex;
  align-items: center;
  margin: 0;
}

.switcher :deep(.switcher__trigger .btn__label) {
  justify-content: space-between;
  gap: var(--space-2);
  width: 100%;
  min-width: 0;
}

.switcher :deep(.switcher__trigger svg) {
  flex-shrink: 0;
  color: var(--color-rail-muted);
}

.switcher__name {
  min-width: 0;
  overflow-wrap: anywhere; /* a long name ("Tasuke Desk · Plataforma") goes to a second line: it is the name of where the agent is, not something to cut */
  text-align: start;
}

.switcher :deep(.switcher__panel) {
  padding: var(--space-2);
  color: var(--color-ink);
  --color-surface: var(--color-surface-pop); /* what lies on this layer takes its surface too */
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-pop);
}

.switcher__search {
  width: 100%;
  min-height: 2.25rem;
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.switcher__list {
  margin: var(--space-2) 0 0;
  padding: 0;
  list-style: none;
  max-height: 14rem;
  overflow-y: auto;
}

.switcher__option {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  width: 100%;
  min-height: 2.5rem;
  padding: var(--space-1) var(--space-2);
  text-align: start;
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.switcher__option:hover {
  background: var(--color-surface-sunken);
}

.switcher__option[aria-selected='true'] {
  font-weight: 700;
  background: var(--color-surface-sunken);
}

.switcher__prefix {
  font-family: var(--font-title);
  letter-spacing: 0.06em;
  color: var(--color-ink-muted);
}

.switcher__none {
  padding: var(--space-3) var(--space-2);
  color: var(--color-ink-muted);
}
</style>
