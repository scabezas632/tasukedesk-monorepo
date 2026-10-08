<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';
import { searchProducts } from '../../utils/navigation';
import type { ProductRef } from '../../utils/navigation';
import UiIcon from '../ui/UiIcon.vue';

/** Chooses which product the panel works in. With one product there is nothing to choose, so it is only a label. */
const props = defineProps<{ products: readonly ProductRef[]; current: string }>();
const emit = defineEmits<{ select: [productId: string] }>();
const { t } = useI18n();

const open = ref(false);
const query = ref('');
const search = useTemplateRef<HTMLInputElement>('search');
const trigger = useTemplateRef<HTMLButtonElement>('trigger');

const current = computed(() => props.products.find((product) => product.id === props.current));
/** What the block says: the product in use, or the platform on the screens that belong to no product. */
const name = computed(() => current.value?.name ?? t('shell.switcher.platform'));
const found = computed(() => searchProducts(props.products, query.value));

const root = useTemplateRef<HTMLElement>('root');
const onPointerDown = (event: Event): void => {
  if (open.value && !(event.target instanceof Node && root.value?.contains(event.target))) open.value = false;
};
const onKeyDown = (event: KeyboardEvent): void => {
  if (open.value && event.key === 'Escape') close();
};
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('keydown', onKeyDown);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown);
  document.removeEventListener('keydown', onKeyDown);
});

async function toggle(): Promise<void> {
  open.value = !open.value;
  query.value = '';
  if (open.value) {
    await nextTick();
    search.value?.focus();
  }
}

function close(): void {
  open.value = false;
  void nextTick(() => trigger.value?.focus());
}

function choose(id: string): void {
  emit('select', id);
  close();
}
</script>

<template>
  <div
    ref="root"
    class="switcher"
  >
    <p
      v-if="products.length < 2"
      class="switcher__single"
    >
      <span class="switcher__name">{{ name }}</span>
    </p>
    <template v-else>
      <button
        ref="trigger"
        class="switcher__trigger"
        type="button"
        data-part="trigger"
        aria-haspopup="listbox"
        :aria-expanded="open ? 'true' : 'false'"
        :aria-label="t('shell.switcher.label', { product: name })"
        @click="toggle"
      >
        <UiIcon
          name="swap"
          :size="16"
        />
        <span class="switcher__name">{{ name }}</span>
        <span class="switcher__change">{{ t('shell.switcher.change') }}</span>
        <UiIcon
          name="chevron-down"
          :size="16"
        />
      </button>
      <div
        v-if="open"
        class="switcher__panel"
        @keydown.esc.stop="close"
      >
        <input
          ref="search"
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
              @click="choose(product.id)"
            >
              <span>{{ product.name }}</span> <span class="switcher__prefix">{{ product.prefix }}</span>
            </button>
          </li>
        </ul>
        <p
          v-else
          class="switcher__none"
          data-part="none"
        >{{ t('shell.switcher.none') }}</p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.switcher {
  position: relative;
}

.switcher__single,
.switcher__trigger {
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

.switcher__trigger {
  background: var(--color-rail-hover);
  border: 1px solid rgb(255 255 255 / 0.35);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.switcher__change {
  margin-inline-start: auto;
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--color-rail-muted);
}

.switcher__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switcher__panel {
  position: absolute;
  inset-inline: 0;
  z-index: 20;
  margin-top: var(--space-1);
  padding: var(--space-2);
  color: var(--color-ink);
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
  font-family: var(--font-band);
  letter-spacing: 0.06em;
  color: var(--color-ink-muted);
}

.switcher__none {
  padding: var(--space-3) var(--space-2);
  color: var(--color-ink-muted);
}
</style>
