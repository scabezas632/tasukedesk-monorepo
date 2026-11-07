<script setup lang="ts">
import { computed } from 'vue';
import ProfileCard from './ProfileCard.vue';
import ProfileFieldError from './ProfileFieldError.vue';
import UiFieldHelp from '../ui/UiFieldHelp.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import { notificationRows } from '../../utils/profile';

/**
 * ADR-0102 §6: on the panel, every notice stays in the bell; per kind the agent chooses only whether it ALSO sounds and pops up. One row per kind × «sonido y aviso», saved
 * at once. `SLA_BREACHED` and `TICKET_ASSIGNED` always sound: a mark and «Siempre suena» with why, never a disabled checkbox. Who receives each notice is the organization's.
 */
const props = defineProps<{ notifications: Readonly<Record<string, Readonly<Record<string, boolean>>>>; errors: Readonly<Record<string, string | undefined>>; status?: string | undefined }>();
const emit = defineEmits<{ save: [kind: string, alerts: boolean, said: string]; retry: [field: string] }>();
const { t } = useI18n();
const rows = computed(() => notificationRows(props.notifications));
const kindName = (kind: string): string => t(`profile.notifications.kinds.${kind}`);
const said = (kind: string, alerts: boolean): string => t('profile.saved', { field: kindName(kind), value: t(alerts ? 'profile.notifications.on' : 'profile.notifications.off') });
</script>

<template>
  <ProfileCard
    part="notifications"
    :title="t('profile.notifications.title')"
    :purpose="t('profile.notifications.purpose')"
    :status="status"
  >
    <table class="kinds">
      <thead>
        <tr>
          <th scope="col">
            {{ t('profile.notifications.kindHead') }}
          </th>
          <th
            scope="col"
            class="kinds__channel"
          >
            {{ t('profile.notifications.channelHead') }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.kind"
          data-part="notification-kind"
          :data-kind="row.kind"
        >
          <th scope="row">
            {{ kindName(row.kind) }}
            <ProfileFieldError
              :code="errors[`notifications.${row.kind}`]"
              @retry="emit('retry', `notifications.${row.kind}`)"
            />
          </th>
          <td class="kinds__channel">
            <span
              v-if="row.locked"
              class="kinds__always"
              data-part="always"
            >
              <UiIcon
                name="check"
                aria-hidden="true"
              />
              <span>{{ t('profile.notifications.always') }}</span>
              <UiFieldHelp
                :label="t('profile.notifications.alwaysWhy')"
                :text="t('profile.notifications.alwaysHelp')"
              />
            </span>
            <input
              v-else
              type="checkbox"
              class="kinds__box"
              :checked="row.alerts"
              :aria-label="t('profile.notifications.channelName', { kind: kindName(row.kind) })"
              data-part="alerts"
              @change="emit('save', row.kind, ($event.target as HTMLInputElement).checked, said(row.kind, ($event.target as HTMLInputElement).checked))"
            >
          </td>
        </tr>
      </tbody>
    </table>
    <UiNotice tone="fact">
      {{ t('profile.notifications.later') }}
    </UiNotice>
  </ProfileCard>
</template>

<style scoped>
.kinds {
  width: 100%;
  border-collapse: collapse;
}

.kinds thead th {
  padding: var(--space-2) var(--space-3);
  text-align: start;
  font-family: var(--font-title);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
}

.kinds tbody th {
  padding: var(--space-2) var(--space-3);
  text-align: start;
  font-weight: 400;
}

.kinds tbody td,
.kinds tbody th {
  height: var(--tap);
  border-top: 1px solid var(--color-line);
}

.kinds__channel {
  width: 12rem;
  padding: var(--space-2) var(--space-3);
  text-align: end;
}

.kinds__always {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.kinds__box {
  width: 1.25rem;
  height: 1.25rem;
  margin: 0;
}

@media (width < 30rem) {
  .kinds__channel {
    width: auto;
  }
}
</style>
