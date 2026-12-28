<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { Bulletin, BulletinComponent, ServiceCatalog } from '@tasuke/sdk';
import type { SubmitBulletin } from '../../composables/useBulletins';
import { BULLETIN_TITLE_MAX, changeRequest, componentLabel, formOfBulletin, onStatusPage } from '../../utils/bulletins';
import type { BulletinPart, DraftForm } from '../../utils/bulletins';
import { displayTimeZone } from '../../utils/format';
import { movesEnd, windowProblems } from '../../utils/maintenance';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import CompanyField from './CompanyField.vue';
import ComponentPicker from './ComponentPicker.vue';
import WindowField from './WindowField.vue';

/**
 * ADR-0173 §2: what a published bulletin says besides its updates, all of it audited: its title, its components, when it is if it is a maintenance, and the companies it is for.
 * Of a closed one only the title is corrected, and the rest is sent as it was. When somebody else changed it first, the fields show what they left: saving never writes over what
 * one has not seen. `part`: what it was opened for, or nothing while it is closed. `adding`: a component that an alert suggested, which comes in it without the impact that only a person
 * knows.
 */
const props = defineProps<{ part?: BulletinPart | undefined; adding?: string | undefined; bulletin: Bulletin; catalog: ServiceCatalog; submit: SubmitBulletin; now: number }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();

const zone = displayTimeZone();
const form = ref<DraftForm>(formOfBulletin(props.bulletin, zone));
const version = ref(1);
const busy = ref(false);
const code = ref<string>();
const closed = computed(() => props.bulletin.closedAt !== null);
/** ADR-0173 §8: whether the change puts in a public page what none tells yet, so whoever has the link reads what was written for some companies. */
const goesPublic = computed(() => onStatusPage(props.catalog, form.value) && !props.bulletin.statusPages.some(({ shown: told }) => told));
/** Whether somebody tried to save it: from then on each problem is said, and goes away as it is put right. */
const checked = ref(false);
const problems = computed(() => {
  const { kind, title, components, companyIds, window } = form.value;
  const asked = checked.value && !closed.value;
  const after = movesEnd(window, props.bulletin.schedule, zone) ? { after: props.now } : {};
  const impacts = asked && kind === 'INCIDENT' && components.some(({ impact }) => impact === null);
  return { title: title.trim() === '', impacts, components: asked && components.length === 0, companies: asked && companyIds?.length === 0, window: asked && kind === 'MAINTENANCE' ? windowProblems(window, zone, { whole: true, ...after }) : {} };
});
const fields = useTemplateRef<HTMLElement>('fields');

let shown = '';
function fill(): void {
  form.value = formOfBulletin(props.bulletin, zone);
  shown = JSON.stringify(form.value);
  const { components } = form.value;
  const { adding } = props;
  if (adding !== undefined && !components.some(({ componentId }) => componentId === adding)) form.value.components = [...components, { componentId: adding, impact: null }];
}

/** The hours and the companies are far below the title on a phone: the dialog opens at them for who came to change them, and at the component being added. */
function showPart(part: BulletinPart): void {
  const [place, first] = props.adding === undefined ? [`[data-part="change-${part}-field"]`, 'input:checked, input:not([type="radio"])'] : ['[data-part="chosen-component"]:last-child', 'input'];
  const field = fields.value?.querySelector(place);
  field?.scrollIntoView({ block: 'start' });
  field?.querySelector<HTMLElement>(first)?.focus({ preventScroll: true });
}

watch(
  () => props.part,
  async (part) => {
    if (part === undefined) return;
    fill();
    version.value = props.bulletin.version;
    code.value = undefined;
    checked.value = false;
    await nextTick();
    showPart(part);
  },
  { immediate: true },
);

const fixedLine = (component: BulletinComponent): string => `${componentLabel(component)}${component.impact === null ? '' : `: ${t(`shirase.bulletins.state.${component.impact}`)}`}`;

async function save(): Promise<void> {
  if (busy.value) return;
  checked.value = true;
  const { window, ...others } = problems.value;
  const body = changeRequest(form.value, props.bulletin, version.value, zone);
  if (Object.values(others).includes(true) || Object.keys(window).length > 0 || body === undefined) {
    await nextTick();
    fields.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"] input:checked, [data-part="chosen-component"] [data-invalid="true"] input')?.focus();
    return;
  }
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
    :open="part !== undefined"
    :title="t(closed ? 'shirase.bulletins.detail.changeResolvedTitle' : 'shirase.bulletins.detail.changeTitle')"
    :submit-label="t('shirase.bulletins.detail.changeSubmit')"
    :busy="busy"
    :error="code === 'CONCURRENT_MODIFICATION' ? undefined : code"
    @submit="save"
    @close="emit('close')"
  >
    <div
      v-if="part"
      ref="fields"
      class="change"
    >
      <UiInput
        v-model="form.title"
        data-part="change-title"
        :label="t('shirase.bulletins.editor.titleLabel')"
        :error="problems.title ? t('shirase.bulletins.editor.titleRequired') : undefined"
        :maxlength="BULLETIN_TITLE_MAX"
      />
      <div
        v-if="closed"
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
      <template v-else>
        <div class="change__part">
          <ComponentPicker
            v-model="form.components"
            :catalog="catalog"
            :named="bulletin.components"
            :planned="bulletin.kind === 'MAINTENANCE'"
            :asked="problems.impacts"
          />
          <UiNotice
            v-if="problems.components"
            tone="error"
          >
            {{ t('shirase.bulletins.detail.needComponent') }}
          </UiNotice>
        </div>
        <WindowField
          v-if="bulletin.kind === 'MAINTENANCE'"
          v-model="form.window"
          published
          data-part="change-window-field"
          :problems="problems.window"
          :now="now"
          :reminds="bulletin.stage === 'SCHEDULED' ? t('shirase.bulletins.editor.window.whoPublished') : undefined"
        />
        <CompanyField
          v-model="form.companyIds"
          data-part="change-companies-field"
          :named="bulletin.companies"
          :error="problems.companies ? t('shirase.bulletins.editor.companies.required') : undefined"
        />
        <UiNotice
          v-if="goesPublic"
          tone="warning"
          data-part="goes-public"
        >
          {{ t('shirase.bulletins.detail.goesPublic') }}
        </UiNotice>
      </template>
      <UiNotice
        v-if="code === 'CONCURRENT_MODIFICATION'"
        tone="error"
      >
        {{ t('shirase.bulletins.detail.conflict') }}
      </UiNotice>
    </div>
  </ConfigDialog>
</template>

<style scoped>
.change {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.change > * {
  scroll-margin-block-start: var(--space-4);
}

.change__part {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.fixed {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-wrap: anywhere;
}
</style>
