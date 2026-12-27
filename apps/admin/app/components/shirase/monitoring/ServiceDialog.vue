<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import type { MonitoredService, ServiceCatalog } from '@tasuke/sdk';
import { useMonitoringAction } from '../../../composables/useMonitoring';
import type { ServiceActions } from '../../../composables/useMonitoring';
import { catalogEntries, componentLabel } from '../../../utils/bulletins';
import { SERVICE_NAME_MAX, serviceNames, SERVICES_ADDED_MAX } from '../../../utils/monitoring';
import ConfigDialog from '../../config/ConfigDialog.vue';
import UiButton from '../../ui/UiButton.vue';
import UiChip from '../../ui/UiChip.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiInput from '../../ui/UiInput.vue';
import UiMenu from '../../ui/UiMenu.vue';
import ServiceName from './ServiceName.vue';

/** ADR-0173 §7: services added before an alert names them, all with the same components; or what one of them affects (`service`). */
const props = defineProps<{ open: boolean; service?: MonitoredService | undefined; catalog: ServiceCatalog; actions: ServiceActions }>();
const emit = defineEmits<{ close: []; remove: [] }>();
const { t } = useI18n();
const id = useId();
const { busy, code, reset, run } = useMonitoringAction();

const typed = ref('');
const picked = ref<readonly string[]>([]);
/** Somebody asked to save it: from then on what is missing is said. */
const checked = ref(false);
/** Which time it opened: the answer to a request of an earlier one does not close this one. */
let opening = 0;
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    opening += 1;
    typed.value = '';
    picked.value = props.service?.components.map((component) => component.id) ?? [];
    checked.value = false;
    reset();
  },
  { immediate: true },
);

const entries = computed(() => catalogEntries(props.catalog));
const chosen = computed(() => picked.value.flatMap((componentId) => entries.value.find((entry) => entry.id === componentId) ?? []));
const left = computed(() => entries.value.filter((entry) => !picked.value.includes(entry.id)));

const names = computed(() => serviceNames(typed.value));
const nameProblem = computed(() => {
  if (props.service !== undefined) return undefined;
  if (names.value.length === 0) return 'noName';
  if (names.value.length > SERVICES_ADDED_MAX) return 'tooMany';
  return names.value.some((name) => name.length > SERVICE_NAME_MAX) ? 'tooLong' : undefined;
});
const lacksComponent = computed(() => props.service === undefined && chosen.value.length === 0);
const said = (problem: string | undefined): string | undefined => (checked.value && problem !== undefined ? t(`shirase.monitoring.services.dialog.${problem}`) : undefined);
const componentError = computed(() => said(lacksComponent.value ? 'noComponent' : undefined));

const fields = useTemplateRef<HTMLElement>('fields');
async function remove(componentId: string): Promise<void> {
  const at = chosen.value.findIndex((entry) => entry.id === componentId);
  picked.value = picked.value.filter((other) => other !== componentId);
  await nextTick();
  const crosses = fields.value?.querySelectorAll<HTMLElement>('[data-part="component-remove"]') ?? [];
  (crosses[Math.min(at, crosses.length - 1)] ?? fields.value?.querySelector<HTMLElement>('[data-part="add-component"]'))?.focus();
}

async function save(): Promise<void> {
  checked.value = true;
  if (nameProblem.value !== undefined || lacksComponent.value) {
    await nextTick();
    fields.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-part="add-component"]')?.focus();
    return;
  }
  const componentIds = chosen.value.map((entry) => entry.id);
  const { service } = props;
  const mine = opening;
  const done = await run(() => (service === undefined ? props.actions.add(names.value, componentIds) : props.actions.assign(service.id, componentIds)));
  if (done && mine === opening) emit('close');
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t(`shirase.monitoring.services.${service ? 'dialog.changeTitle' : 'add'}`)"
    :submit-label="service ? t('common.save') : t('shirase.monitoring.services.dialog.submit', { count: names.length }, names.length)"
    :busy="busy"
    :error="code"
    @submit="save"
    @close="emit('close')"
  >
    <div
      ref="fields"
      class="service"
    >
      <p v-if="service">
        <ServiceName :name="service.name" />
      </p>
      <UiInput
        v-else
        v-model="typed"
        multiline
        required
        :rows="4"
        :label="t('shirase.monitoring.services.dialog.names')"
        :hint="t('shirase.monitoring.services.dialog.namesHint')"
        :error="said(nameProblem)"
      />
      <div
        class="service__field"
        role="group"
        :aria-labelledby="`${id}-components`"
        :aria-describedby="componentError ? `${id}-error` : undefined"
      >
        <span
          :id="`${id}-components`"
          class="service__label"
        >{{ t('shirase.monitoring.services.components') }}</span>
        <div class="service__chosen">
          <ul
            v-if="chosen.length > 0"
            class="service__chips"
          >
            <UiChip
              v-for="entry in chosen"
              :key="entry.id"
              data-part="chosen-component"
              remove-part="component-remove"
              :remove-label="t('shirase.bulletins.editor.removeComponent', { name: componentLabel(entry) })"
              @remove="remove(entry.id)"
            >
              {{ componentLabel(entry) }}
            </UiChip>
          </ul>
          <UiMenu
            v-if="left.length > 0"
            :label="t('shirase.bulletins.editor.add')"
            part="add-component"
            variant="quiet"
            layer
          >
            <template #trigger>
              <UiIcon name="plus" />
              {{ t('shirase.bulletins.editor.add') }}
            </template>
            <template #default="{ choose }">
              <div class="menu__items service__choices">
                <UiButton
                  v-for="entry in left"
                  :key="entry.id"
                  variant="quiet"
                  data-part="component-choice"
                  @click="choose(() => { picked = [...picked, entry.id] })"
                >
                  {{ componentLabel(entry) }}
                </UiButton>
              </div>
            </template>
          </UiMenu>
        </div>
        <p
          v-if="componentError"
          :id="`${id}-error`"
          class="service__error"
        >
          {{ componentError }}
        </p>
        <p
          v-else-if="service && chosen.length === 0"
          class="service__hint"
          role="status"
        >
          {{ t('shirase.monitoring.services.dialog.noneLeft') }}
        </p>
      </div>
      <p
        v-if="!service"
        class="service__note"
      >
        <UiIcon
          name="info"
          :size="16"
        />
        <span>{{ t('shirase.monitoring.services.dialog.note') }}</span>
      </p>
      <div v-else>
        <UiButton
          variant="quiet"
          data-part="remove-service"
          @click="emit('remove')"
        >
          <UiIcon name="trash" />
          {{ t('shirase.monitoring.services.dialog.remove') }}
        </UiButton>
      </div>
    </div>
  </ConfigDialog>
</template>

<style scoped>
.service {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.service__field {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.service__label,
.service__error {
  font-size: var(--text-sm);
  font-weight: 600;
}

.service__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.service__chosen,
.service__chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.service__chips {
  margin: 0;
  padding: 0;
  list-style: none;
}

.service__chips :deep(li) {
  max-inline-size: 100%;
  overflow-wrap: anywhere;
}

.service__chips :deep(button) {
  min-width: var(--tap);
  min-height: var(--tap);
}

.service__choices {
  max-height: min(20rem, 60vh);
  overflow-y: auto;
}

.service__note {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.service__note :deep(svg) {
  flex: none;
  margin-top: 0.2em;
}
</style>
