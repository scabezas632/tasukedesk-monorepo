<script setup lang="ts">
import { computed } from 'vue';
import { VIEWS } from '../../utils/navigation';
import type { NavItem, ProductRef, View } from '../../utils/navigation';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/UiIcon.vue';
import ProductSwitcher from './ProductSwitcher.vue';

/**
 * The navy rail: the product in use, the views of the queue, then the sections that depend on role. A screen that is not built yet is named as plain text with "soon" and is never a link.
 * It carries no counts: the API has no count to give, and the rail does not invent one.
 */
defineProps<{ products: readonly ProductRef[]; productId: string; view: View | undefined; agentName: string; navigation: { product: NavItem[] | null; platform: NavItem[] | null } }>();
defineEmits<{ 'select-product': [productId: string]; logout: []; locale: [locale: string] }>();
const { t, locale, locales } = useI18n();

const ICONS: Record<View, IconName> = { inbox: 'inbox', assigned: 'user', unassigned: 'unassigned', discarded: 'trash' };
const localeOptions = computed(() => (locales.value as ReadonlyArray<string | { code: string; name?: string }>).map((entry) => (typeof entry === 'string' ? { code: entry, name: entry } : { code: entry.code, name: entry.name ?? entry.code })));
</script>

<template>
  <div class="rail">
    <ProductSwitcher
      :products="products"
      :current="productId"
      @select="$emit('select-product', $event)"
    />
    <nav
      class="rail__nav"
      :aria-label="t('shell.nav.label')"
    >
      <ul class="rail__list">
        <li
          v-for="entry in VIEWS"
          :key="entry"
        >
          <NuxtLink
            class="rail__link"
            :to="`/${entry}`"
            :aria-current="entry === view ? 'page' : undefined"
          >
            <UiIcon :name="ICONS[entry]" />
            <span>{{ t(`shell.queue.${entry}`) }}</span>
          </NuxtLink>
        </li>
      </ul>
      <section
        v-if="navigation.product"
        data-part="product-section"
      >
        <h2 class="rail__heading">
          {{ t('shell.product.title') }}
        </h2>
        <ul class="rail__list">
          <li
            v-for="item in navigation.product"
            :key="item.id"
            class="rail__item rail__item--soon"
            aria-disabled="true"
          >
            <span>{{ t(item.labelKey) }}</span> <span class="rail__soon">{{ t('shell.soon') }}</span>
          </li>
        </ul>
      </section>
      <section
        v-if="navigation.platform"
        data-part="platform-section"
      >
        <h2 class="rail__heading">
          {{ t('shell.platform.title') }}
        </h2>
        <ul class="rail__list">
          <li
            v-for="item in navigation.platform"
            :key="item.id"
            class="rail__item rail__item--soon"
            aria-disabled="true"
          >
            <span>{{ t(item.labelKey) }}</span> <span class="rail__soon">{{ t('shell.soon') }}</span>
          </li>
        </ul>
      </section>
    </nav>
    <div class="rail__foot">
      <p
        class="rail__agent"
        data-testid="agent-name"
      >{{ agentName }}</p>
      <label class="sr-only" for="rail-locale">{{ t('shell.language') }}</label>
      <select
        id="rail-locale"
        class="rail__locale"
        :value="locale"
        @change="$emit('locale', ($event.target as HTMLSelectElement).value)"
      >
        <option
          v-for="option in localeOptions"
          :key="option.code"
          :value="option.code"
        >
          {{ option.name }}
        </option>
      </select>
      <button
        class="rail__logout"
        type="button"
        data-part="logout"
        @click="$emit('logout')"
      >
        <UiIcon name="logout" />
        <span>{{ t('auth.logout.action') }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.rail {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-height: 100%;
  padding: var(--space-4) var(--space-3);
  color: var(--color-rail-ink);
  background: var(--color-rail);
  --color-focus: #ffffff;
}

.rail__nav {
  display: grid;
  gap: var(--space-5);
  flex: 1;
  align-content: start;
}

.rail__list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.rail__link,
.rail__item,
.rail__logout {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  color: var(--color-rail-ink);
  text-decoration: none;
  border-radius: var(--radius-md);
}

.rail__link:hover,
.rail__logout:hover {
  background: var(--color-rail-hover);
}

.rail__link[aria-current='page'] {
  font-weight: 700;
  background: rgb(255 255 255 / 0.2);
}

.rail__heading {
  padding: 0 var(--space-3);
  margin-bottom: var(--space-1);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--color-rail-muted);
}

.rail__item--soon {
  justify-content: space-between;
  color: var(--color-rail-muted);
}

.rail__soon {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.rail__foot {
  display: grid;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid rgb(255 255 255 / 0.25);
}

.rail__agent {
  padding: 0 var(--space-3);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.rail__locale {
  min-height: 2.25rem;
  padding: var(--space-1) var(--space-2);
  color: var(--color-rail-ink);
  background: var(--color-rail-hover);
  border: 1px solid rgb(255 255 255 / 0.35);
  border-radius: var(--radius-sm);
}

.rail__locale option {
  color: var(--color-ink);
}

.rail__logout {
  width: 100%;
  background: transparent;
  border: 0;
  cursor: pointer;
}
</style>
