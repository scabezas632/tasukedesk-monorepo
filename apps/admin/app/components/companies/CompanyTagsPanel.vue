<script setup lang="ts">
import { computed, ref } from 'vue';
import type { CompanyTagsByProductItemsItem } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import type { Lookup } from '../../utils/directory';
import { MAX_TAGS_PER_TICKET, tagViews } from '../../utils/tags';
import ConfigDialog from '../config/ConfigDialog.vue';
import TagChips from '../tags/TagChips.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';

/**
 * «Etiquetas» of a company (ADR-0091 §3): the tags it has in each product of the viewer, named from that product's catalog (an archived one marked). Every agent of a product reads them;
 * the administrator of a product (`administers`) changes that product's set from here, in a dialog of its active tags, where a tag the company has that was archived since stays listed so it
 * can be taken away. The whole set is sent; the API decides what may be added.
 */
const props = defineProps<{
  companyId: string;
  entries: readonly CompanyTagsByProductItemsItem[];
  /** The catalog of each product, by product id; a product not read yet names its tags as unknown. */
  lookups: ReadonlyMap<string, Lookup>;
  administers: (productId: string) => boolean;
  submit: SubmitAction;
}>();
const { t } = useI18n();

const MAX_COMPANY_TAGS = MAX_TAGS_PER_TICKET; // the same cap as a ticket's (ADR-0091 §3, L9)
const rows = computed(() =>
  props.entries.map((entry) => {
    const lookup = props.lookups.get(entry.productId);
    return { entry, tags: lookup === undefined ? entry.tagIds.map((id) => ({ id, name: undefined, color: null, archived: false })) : tagViews(entry.tagIds, lookup) };
  }),
);

const editing = ref<CompanyTagsByProductItemsItem>();
const chosen = ref<string[]>([]);
const action = useDialogAction(props.submit);
const choices = computed(() => {
  const entry = editing.value;
  const lookup = entry === undefined ? undefined : props.lookups.get(entry.productId);
  if (entry === undefined || lookup === undefined) return [];
  const archivedHeld = entry.tagIds.flatMap((id) => {
    const tag = lookup.tag(id);
    return tag?.archived === true ? [tag] : [];
  });
  return [...archivedHeld, ...lookup.activeTags()];
});
const full = computed(() => chosen.value.length >= MAX_COMPANY_TAGS);

function openEdit(entry: CompanyTagsByProductItemsItem): void {
  editing.value = entry;
  chosen.value = [...entry.tagIds];
  action.reset();
}
function toggle(tagId: string, on: boolean): void {
  chosen.value = on ? [...chosen.value.filter((id) => id !== tagId), tagId] : chosen.value.filter((id) => id !== tagId);
}
async function save(): Promise<void> {
  const entry = editing.value;
  if (entry === undefined) return;
  const same = chosen.value.length === entry.tagIds.length && chosen.value.every((id) => entry.tagIds.includes(id));
  if (same) return void (editing.value = undefined);
  if (await action.run({ kind: 'companyTags.set', productId: entry.productId, companyId: props.companyId, tagIds: chosen.value })) editing.value = undefined;
}
</script>

<template>
  <div class="company-tags">
    <p class="cfg-muted">
      {{ t('companies.tags.description') }}
    </p>
    <p
      v-if="entries.length === 0"
      class="cfg-muted"
    >
      {{ t('companies.tags.noProducts') }}
    </p>
    <dl
      v-else
      class="company-tags__list"
    >
      <div
        v-for="row in rows"
        :key="row.entry.productId"
        class="company-tags__row"
        data-part="company-product-tags"
        :data-product-id="row.entry.productId"
      >
        <dt>{{ row.entry.productName }}</dt>
        <dd>
          <TagChips
            :tags="row.tags"
            :label="t('tags.company.listLabel')"
          />
          <span
            v-if="row.tags.length === 0"
            class="cfg-muted"
          >{{ t('companies.tags.none') }}</span>
          <UiButton
            v-if="administers(row.entry.productId)"
            variant="quiet"
            data-part="edit-company-tags"
            :aria-label="t('companies.tags.editOf', { product: row.entry.productName })"
            @click="openEdit(row.entry)"
          >
            {{ t('companies.tags.edit') }}
          </UiButton>
        </dd>
      </div>
    </dl>

    <ConfigDialog
      :open="editing !== undefined"
      :title="t('companies.tags.editTitle', { product: editing?.productName ?? '' })"
      :submit-label="t('common.save')"
      :busy="action.busy.value"
      :error="action.error.value"
      @submit="save"
      @close="editing = undefined"
    >
      <div
        role="group"
        class="company-tags__choices"
        :aria-label="t('companies.tags.choices')"
        data-part="company-tag-choices"
      >
        <UiCheckbox
          v-for="tag in choices"
          :key="tag.id"
          :label="tag.archived ? t('tags.archivedName', { name: tag.name }) : tag.name"
          :value="tag.id"
          :model-value="chosen.includes(tag.id)"
          :disabled="full && !chosen.includes(tag.id)"
          @update:model-value="toggle(tag.id, $event)"
        />
      </div>
      <p
        v-if="choices.length === 0"
        class="cfg-muted"
      >
        {{ t('companies.tags.emptyCatalog') }}
      </p>
      <p
        v-if="full"
        class="cfg-muted"
      >
        {{ t('companies.tags.full', { max: MAX_COMPANY_TAGS }) }}
      </p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.company-tags {
  display: grid;
  gap: var(--space-3);
}

.company-tags__list {
  display: grid;
  gap: var(--space-3);
  margin: 0;
}

.company-tags__row {
  display: grid;
  gap: var(--space-1);
}

.company-tags__row dt {
  font-weight: 600;
}

.company-tags__row dd {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
}

.company-tags__choices {
  display: grid;
  grid-auto-rows: max-content; /* a long name keeps its lines in a full list */
  max-height: 16rem;
  overflow-y: auto;
}
</style>
