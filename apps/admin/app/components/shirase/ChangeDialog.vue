<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Bulletin, ServiceCatalog } from '@tasuke/sdk';
import type { SubmitBulletin } from '../../composables/useBulletins';
import { BULLETIN_TITLE_MAX, companyAudience, companyIdsOf } from '../../utils/bulletins';
import type { DraftForm } from '../../utils/bulletins';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import ComponentPicker from './ComponentPicker.vue';

/**
 * ADR-0173 §2: the title and the components of a published incident, both audited. A resolved one keeps its components: only its title is corrected, and they are sent as they
 * were. When somebody else changed them first, the fields show what they left: saving never writes over what one has not seen.
 */
const props = defineProps<{ open: boolean; bulletin: Bulletin; catalog: ServiceCatalog; submit: SubmitBulletin }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();

const title = ref('');
const components = ref<DraftForm['components']>([]);
const version = ref(1);
const busy = ref(false);
const code = ref<string>();
const missing = ref(false);
const resolved = computed(() => props.bulletin.closedAt !== null);

const current = () => ({ title: props.bulletin.title, components: props.bulletin.components.map(({ id, impact }) => ({ componentId: id, impact })) });
let shown = '';
function fill(): void {
  const read = current();
  title.value = read.title;
  components.value = read.components;
  shown = JSON.stringify(read);
}

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    fill();
    version.value = props.bulletin.version;
    code.value = undefined;
    missing.value = false;
  },
  { immediate: true },
);

async function save(): Promise<void> {
  if (busy.value) return;
  missing.value = components.value.length === 0;
  if (missing.value || title.value.trim() === '') return;
  busy.value = true;
  code.value = undefined;
  const outcome = await props.submit({ kind: 'change', id: props.bulletin.id, body: { expectedVersion: version.value, title: title.value.trim(), components: components.value, audience: companyAudience(companyIdsOf(props.bulletin)) } });
  busy.value = false;
  if (outcome.ok) return emit('close');
  code.value = outcome.code;
  version.value = props.bulletin.version;
  if (JSON.stringify(current()) !== shown) fill();
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t(resolved ? 'shirase.bulletins.detail.changeResolvedTitle' : 'shirase.bulletins.detail.changeTitle')"
    :submit-label="t('shirase.bulletins.detail.changeSubmit')"
    :busy="busy"
    :error="code === 'CONCURRENT_MODIFICATION' ? undefined : code"
    @submit="save"
    @close="emit('close')"
  >
    <template v-if="open">
      <UiInput
        v-model="title"
        data-part="change-title"
        :label="t('shirase.bulletins.editor.titleLabel')"
        :error="title.trim() === '' ? t('shirase.bulletins.editor.titleRequired') : undefined"
        :maxlength="BULLETIN_TITLE_MAX"
      />
      <div
        v-if="resolved"
        data-part="fixed-components"
      >
        <p class="cfg-strong">
          {{ t('shirase.bulletins.detail.components') }}
        </p>
        <ul class="fixed">
          <li
            v-for="component in bulletin.components"
            :key="component.id"
          >
            {{ component.groupName === null ? component.name : `${component.groupName} · ${component.name}` }}: {{ t(`shirase.bulletins.state.${component.impact}`) }}
          </li>
        </ul>
      </div>
      <ComponentPicker
        v-else
        v-model="components"
        :catalog="catalog"
        :named="bulletin.components"
      />
      <UiNotice
        v-if="code === 'CONCURRENT_MODIFICATION'"
        tone="error"
      >
        {{ t('shirase.bulletins.detail.conflict') }}
      </UiNotice>
      <UiNotice
        v-if="missing"
        tone="error"
      >
        {{ t('shirase.bulletins.detail.needComponent') }}
      </UiNotice>
    </template>
  </ConfigDialog>
</template>

<style scoped>
.fixed {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-wrap: anywhere;
}
</style>
