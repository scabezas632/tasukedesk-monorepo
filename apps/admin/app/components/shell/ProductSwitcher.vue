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
/** The rail is narrow: a product is shown by its prefix (two to five capitals, `IBU`), its full name kept as the tooltip, the accessible name and in the list. The platform keeps its words, and so does a product read without its prefix (Dojo, ADR-0170 §9). */
const short = computed(() => current.value?.prefix ?? name.value);
const title = computed(() => (current.value?.prefix === undefined ? undefined : current.value.name));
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
        :class="{ 'switcher__name--prefix': title !== undefined }"
        data-part="switcher-name"
        :title="title"
        :aria-hidden="title === undefined ? undefined : 'true'"
      >{{ short }}</span>
      <span
        v-if="title !== undefined"
        class="sr-only"
      >{{ title }}</span>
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
        <UiIcon
          name="swap"
          :size="16"
        />
        <span
          class="switcher__name"
          :class="{ 'switcher__name--prefix': title !== undefined }"
          data-part="switcher-name"
          :title="title"
        >{{ short }}</span>
        <span
          v-if="title !== undefined || current === undefined"
          class="switcher__change"
        >{{ t('shell.switcher.change') }}</span>
        <UiIcon
          name="chevron-down"
          :size="16"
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

.switcher__single {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  width: 100%;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  color: var(--color-rail-ink);
}

/*
 * The trigger is the rail (12.5rem) less its padding: 142px inside a 16px padding, 150px inside this 12px one. A five-letter prefix (the domain's longest,
 * `^[A-Z]{2,5}$`) is about 56px, «Cambiar» 46px, the two icons 32px and the three 4px gaps 12px: 146px. The prefix never shrinks; «Cambiar» is the
 * one part that gives way, cut with an ellipsis, when a wide prefix (WMWMW) or a longer translation still does not fit.
 */
.switcher :deep(.switcher__trigger) {
  padding-inline: var(--space-3);
  background: var(--color-rail-hover);
  border: 1px solid var(--color-rail-edge);
  font-weight: 600;
}

.switcher :deep(.switcher__trigger .btn__label) {
  justify-content: space-between;
  gap: var(--space-1);
  width: 100%;
  min-width: 0;
}

.switcher :deep(.switcher__trigger svg) {
  flex-shrink: 0;
}

.switcher__change {
  flex: 0 1 auto;
  min-width: 0;
  margin-inline-start: auto;
  overflow: hidden;
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--color-rail-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switcher__name {
  min-width: 0;
  overflow-wrap: anywhere; /* a long name ("Tasuke Desk · Plataforma") goes to a second line: it is the name of where the agent is, not something to cut */
  text-align: start;
}

.switcher__name--prefix {
  font-family: var(--font-title);
  letter-spacing: 0.06em;
  flex-shrink: 0;
  white-space: nowrap; /* a prefix is at most five capitals: it fits the rail whole, never cut or wrapped */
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
