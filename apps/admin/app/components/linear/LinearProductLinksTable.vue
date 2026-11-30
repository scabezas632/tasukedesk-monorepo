<script setup lang="ts">
import type { LinkedProductRow } from '../../utils/linear';

/**
 * The organization's products and their Linear link (ADR-0124 §1), presentational: team · project and what a Linear comment becomes, or «Sin vincular». A row of a product the viewer
 * administers (`administered`: its PRODUCT_ADMIN) leads to the product's own «Linear» page, where it is linked and configured («Configurar», «Vincular»); any other row says who configures
 * it instead of leading to a page that would refuse them. A link of another workspace says it does not sync, in words.
 */
const props = defineProps<{ rows: readonly LinkedProductRow[]; administered: readonly string[] }>();
const { t } = useI18n();

const destination = (row: LinkedProductRow): string => (row.link === null ? '' : [row.link.team.name, row.link.project?.name].filter((part) => part !== undefined).join(' · '));
const productPage = (productId: string): string => `/product/linear?product=${encodeURIComponent(productId)}`;
const administers = (productId: string): boolean => props.administered.includes(productId);
</script>

<template>
  <section
    class="linear-products"
    aria-labelledby="linear-products-title"
    data-part="linear-products"
  >
    <h2 id="linear-products-title">
      {{ t('linear.products.title') }}
    </h2>
    <p
      v-if="rows.length === 0"
      class="linear-products__none"
    >
      {{ t('linear.products.none') }}
    </p>
    <div
      v-else
      class="linear-products__scroll"
    >
      <table
        class="cfg-table"
        :aria-label="t('linear.products.label')"
      >
        <thead>
          <tr>
            <th scope="col">
              {{ t('linear.products.product') }}
            </th>
            <th scope="col">
              {{ t('linear.products.team') }}
            </th>
            <th scope="col">
              {{ t('linear.products.comments') }}
            </th>
            <th
              scope="col"
              class="cfg-table__actions"
            >
              {{ t('linear.products.actions') }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in rows"
            :key="row.productId"
            data-part="linear-product-row"
            :data-product="row.productId"
          >
            <th scope="row">
              {{ row.productName }}
            </th>
            <td>
              <template v-if="row.link">
                <span>{{ destination(row) }}</span>
                <span
                  v-if="row.link.workspaceMismatch"
                  class="linear-products__mismatch"
                  data-part="linear-mismatch"
                >{{ t('linear.products.mismatch') }}</span>
              </template>
              <span
                v-else
                class="linear-products__unlinked"
              >{{ t('linear.products.unlinked') }}</span>
            </td>
            <td>{{ row.link ? t(`linear.commentMode.${row.link.commentMode}`) : t('linear.products.noValue') }}</td>
            <td class="cfg-table__actions">
              <NuxtLink
                v-if="administers(row.productId)"
                class="linear-products__action"
                :to="productPage(row.productId)"
              >
                {{ row.link ? t('linear.products.configure') : t('linear.products.link') }}
              </NuxtLink>
              <span
                v-else
                class="linear-products__not-administered"
                data-part="linear-not-administered"
              >{{ t('linear.products.notAdministered') }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.linear-products {
  display: grid;
  gap: var(--space-3);
}

.linear-products h2 {
  margin: 0;
  font-size: var(--text-lg);
}

.linear-products__none,
.linear-products__unlinked,
.linear-products__not-administered {
  color: var(--color-ink-muted);
}

.linear-products__none {
  margin: 0;
}

.linear-products__scroll {
  overflow-x: auto;
}

.linear-products__mismatch {
  display: block;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.linear-products__action {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 600;
}

.linear-products__action:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
</style>
