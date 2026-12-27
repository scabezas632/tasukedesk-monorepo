<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { Tag, TagCreated } from '@tasuke/sdk';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { MAX_TAGS_PER_TICKET, addableTags, cleanTagName, tagHolding } from '../../utils/tags';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * Chooses the tags of the open ticket (ADR-0091 §2): a box per active tag of the product, checked when the ticket has it, narrowed by what is typed. An archived tag the ticket still has is
 * listed, checked and marked, so it can be taken away; an archived tag is never offered to add. Saving sends only the difference, the tags to add and to remove, so two agents tagging at
 * once do not undo each other. The administrator of the product (`canCreate`) may also create a tag by typing a name the catalog does not have (§1); a name held by an archived tag offers
 * to restore it instead, whether the catalog already showed it or the API answered `TAG_NAME_TAKEN` (the panel finds the holder in the catalog it read). A created or restored tag is
 * checked, and `refresh` reads the catalog again so it is named. The page sends the change; a refusal is said here, next to the choice it keeps.
 */
const props = withDefaults(
  defineProps<{ open: boolean; productId: string; tags: readonly Tag[]; current: readonly string[]; canCreate: boolean; busy: boolean; error?: string; refresh: () => Promise<unknown> }>(),
  { error: undefined },
);
const emit = defineEmits<{ submit: [change: { add: string[]; remove: string[] }]; close: [] }>();
const { t, te } = useI18n();
const api = useApi();

const chosen = ref<string[]>([]);
const typed = ref('');
/** A create or restore on its way, and the code of the last one refused. */
const working = ref(false);
const actionError = ref<string>();
/** The archived tag whose name was typed (or refused as taken): restoring it is offered instead of creating. */
const refusedHolder = ref<Tag>();

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    chosen.value = [...props.current];
    typed.value = '';
    actionError.value = undefined;
    refusedHolder.value = undefined;
  },
  { immediate: true },
);
watch(typed, () => {
  actionError.value = undefined;
  refusedHolder.value = undefined;
});

/** The archived tags the ticket has (they can be taken away), then the active ones that match, by name. */
const choices = computed(() => {
  const archivedOnTicket = props.tags.filter((tag) => tag.archived && props.current.includes(tag.id));
  return [...archivedOnTicket, ...addableTags(props.tags, [], typed.value)];
});
const full = computed(() => chosen.value.length >= MAX_TAGS_PER_TICKET);
const labelOf = (tag: Tag): string => (tag.archived ? t('tags.archivedName', { name: tag.name }) : tag.name);

const name = computed(() => cleanTagName(typed.value));
const holder = computed(() => (name.value.ok ? tagHolding(props.tags, name.value.value) : undefined));
/** Restoring is offered to the administrator for an archived tag whose name was typed, or that the API said holds it. */
const restorable = computed(() => (props.canCreate ? (refusedHolder.value ?? (holder.value?.archived === true ? holder.value : undefined)) : undefined));
const creatable = computed(() => props.canCreate && name.value.ok && holder.value === undefined && refusedHolder.value === undefined);

function toggle(tagId: string, on: boolean): void {
  chosen.value = on ? [...chosen.value.filter((id) => id !== tagId), tagId] : chosen.value.filter((id) => id !== tagId);
}

/**
 * The archived tag that holds the typed name, after a `TAG_NAME_TAKEN` (the refusal names no tag): looked for in the catalog on screen and, when it is not there (another administrator
 * archived it meanwhile), in the catalog read again. `undefined` when the holder is active or unknown: the refusal is then said as it is.
 */
async function archivedHolder(): Promise<Tag | undefined> {
  if (!name.value.ok) return undefined;
  const typedName = name.value.value;
  let found = tagHolding(props.tags, typedName);
  if (found === undefined) {
    await props.refresh();
    await nextTick();
    found = tagHolding(props.tags, typedName);
  }
  return found?.archived === true ? found : undefined;
}

async function act(request: () => Promise<string>): Promise<void> {
  if (working.value) return;
  working.value = true;
  actionError.value = undefined;
  try {
    const tagId = await request();
    await props.refresh();
    toggle(tagId, true);
    typed.value = '';
  } catch (failure) {
    const code = problemCode(failure);
    const taken = code === 'TAG_NAME_TAKEN' ? await archivedHolder() : undefined;
    if (taken !== undefined) refusedHolder.value = taken;
    else actionError.value = code;
  } finally {
    working.value = false;
  }
}

const create = (): Promise<void> =>
  act(async () => {
    if (!name.value.ok) throw new Error('unreachable');
    const created = await api<TagCreated>(`/api/products/${encodeURIComponent(props.productId)}/tags`, { method: 'POST', body: { name: name.value.value, color: null } });
    return created.id;
  });

function restore(): Promise<void> {
  const tag = restorable.value;
  if (tag === undefined) return Promise.resolve();
  return act(async () => {
    await api(`/api/tags/${encodeURIComponent(tag.id)}/restore`, { method: 'POST' });
    return tag.id;
  });
}

function submit(): void {
  const add = chosen.value.filter((id) => !props.current.includes(id));
  const remove = props.current.filter((id) => !chosen.value.includes(id));
  if (add.length === 0 && remove.length === 0) return void emit('close');
  emit('submit', { add, remove });
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('tags.ticket.title')"
    :submit-label="t('common.save')"
    :busy="busy"
    :disabled="working"
    :error="error"
    @submit="submit"
    @close="emit('close')"
  >
    <!-- The fields exist only while the dialog is open: a closed one keeps no search box and no list of the whole catalog in the page. -->
    <template v-if="open">
    <UiInput
      v-model="typed"
      :label="canCreate ? t('tags.ticket.searchOrCreate') : t('tags.ticket.search')"
      :hint="canCreate ? t('tags.noPersonalData') : undefined"
      data-part="tag-search"
    />
    <div
      v-if="restorable !== undefined"
      class="tags-dialog__offer"
      data-part="restore-offer"
    >
      <p>{{ t('tags.restoreOffer', { name: restorable.name }) }}</p>
      <UiButton
        variant="secondary"
        data-part="restore-tag"
        :busy="working"
        @click="restore"
      >
        {{ t('tags.restoreAndChoose') }}
      </UiButton>
    </div>
    <UiButton
      v-else-if="creatable && name.ok"
      variant="secondary"
      data-part="create-tag"
      :busy="working"
      @click="create"
    >
      {{ t('tags.ticket.create', { name: name.value }) }}
    </UiButton>
    <UiNotice
      v-if="actionError"
      tone="error"
      data-part="tag-action-error"
    >
      {{ t(problemMessageKey(actionError, (key) => te(key))) }}
    </UiNotice>
    <div
      role="group"
      class="tags-dialog__choices"
      :aria-label="t('tags.ticket.choices')"
      data-part="tag-choices"
    >
      <UiCheckbox
        v-for="tag in choices"
        :key="tag.id"
        :label="labelOf(tag)"
        :value="tag.id"
        :model-value="chosen.includes(tag.id)"
        :disabled="full && !chosen.includes(tag.id)"
        @update:model-value="toggle(tag.id, $event)"
      />
      <p
        v-if="choices.length === 0"
        class="cfg-muted"
        data-part="no-tags"
      >
        {{ tags.length === 0 ? t('tags.ticket.emptyCatalog') : t('tags.ticket.noMatch') }}
      </p>
    </div>
    <p
      v-if="full"
      class="cfg-muted"
      data-part="tags-full"
    >
      {{ t('tags.ticket.full', { max: MAX_TAGS_PER_TICKET }) }}
    </p>
    </template>
  </ConfigDialog>
</template>

<style scoped>
.tags-dialog__choices {
  display: grid;
  grid-auto-rows: max-content; /* a long name keeps its lines in a full list */
  max-height: 16rem;
  overflow-y: auto;
}

.tags-dialog__offer {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.tags-dialog__offer p {
  margin: 0;
}
</style>
