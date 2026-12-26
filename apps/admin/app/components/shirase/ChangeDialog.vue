<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Bulletin, BulletinComponent, ServiceCatalog } from '@tasuke/sdk';
import type { SubmitBulletin } from '../../composables/useBulletins';
import { BULLETIN_TITLE_MAX, changeRequest, formOfBulletin } from '../../utils/bulletins';
import type { DraftForm } from '../../utils/bulletins';
import { displayTimeZone } from '../../utils/format';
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

const zone = displayTimeZone();
const form = ref<DraftForm>(formOfBulletin(props.bulletin, zone));
const version = ref(1);
const busy = ref(false);
const code = ref<string>();
const missing = ref(false);
const resolved = computed(() => props.bulletin.closedAt !== null);

let shown = '';
function fill(): void {
  form.value = formOfBulletin(props.bulletin, zone);
  shown = JSON.stringify(form.value);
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

const fixedLine = ({ name, groupName, impact }: BulletinComponent): string =>
  `${groupName === null ? name : `${groupName} · ${name}`}${impact === null ? '' : `: ${t(`shirase.bulletins.state.${impact}`)}`}`;

async function save(): Promise<void> {
  if (busy.value) return;
  missing.value = form.value.components.length === 0;
  const body = changeRequest(form.value, props.bulletin, version.value, zone);
  if (missing.value || form.value.title.trim() === '' || body === undefined) return;
  busy.value = true;
  code.value = undefined;
  const outcome = await props.submit({ kind: 'change', id: props.bulletin.id, body });
  busy.value = false;
  if (outcome.ok) return emit('close');
  code.value = outcome.code;
  version.value = props.bulletin.version;
  if (JSON.stringify(formOfBulletin(props.bulletin, zone)) !== shown) fill();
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
        v-model="form.title"
        data-part="change-title"
        :label="t('shirase.bulletins.editor.titleLabel')"
        :error="form.title.trim() === '' ? t('shirase.bulletins.editor.titleRequired') : undefined"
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
            {{ fixedLine(component) }}
          </li>
        </ul>
      </div>
      <ComponentPicker
        v-else
        v-model="form.components"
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
