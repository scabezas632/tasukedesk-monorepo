<script setup lang="ts">
import { computed } from 'vue';
import type { LinearConnectionState } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import { connectionStanding } from '../../utils/linear';
import type { LinearConnectionStanding } from '../../utils/linear';
import ConfigCard from '../config/ConfigCard.vue';
import type { ConfigState } from '../ui/UiStateTag.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * The organization's Linear connection (ADR-0124 §1), presentational: its state in a word and a mark, the workspace and when it was connected (never a token), and the actions its state
 * allows: «Conectar Linear» while there is none, «Volver a autorizar» and «Desconectar Linear» once there is one. An installation without a Linear app says so and offers nothing.
 */
const props = defineProps<{ state: LinearConnectionState; busy?: 'connect' | 'disconnect' }>();
const emit = defineEmits<{ connect: []; disconnect: [] }>();
const { t, locale } = useI18n();

const standing = computed(() => connectionStanding(props.state));
const TAG: Readonly<Record<LinearConnectionStanding, ConfigState>> = { connected: 'on', revoked: 'off', disconnected: 'off', notConfigured: 'unavailable' };
const connection = computed(() => props.state.connection);
const connectedOn = computed(() => (connection.value === null ? '' : formatDate(connection.value.connectedAt, locale.value)));
</script>

<template>
  <div
    class="linear-connection"
    data-part="linear-connection"
    :data-standing="standing"
  >
    <ConfigCard
      :title="t('linear.connection.title')"
      :purpose="t('linear.connection.appNote')"
      :state="TAG[standing]"
    >
      <UiNotice
        v-if="standing === 'notConfigured'"
        tone="info"
        data-part="linear-not-configured"
      >
        {{ t('linear.connection.notConfigured') }}
      </UiNotice>
      <p
        v-else-if="standing === 'disconnected'"
        class="linear-connection__text"
      >
        {{ t('linear.connection.disconnectedText') }}
      </p>
      <template v-else-if="connection">
        <UiNotice
          v-if="standing === 'revoked'"
          tone="warning"
          data-part="linear-revoked"
        >
          {{ t('linear.connection.revoked') }}
        </UiNotice>
        <dl class="linear-connection__facts">
          <div>
            <dt>{{ t('linear.connection.workspace') }}</dt>
            <dd data-part="linear-workspace">
              {{ connection.workspace.name }}
            </dd>
          </div>
          <div>
            <dt>{{ t('linear.connection.connectedAt') }}</dt>
            <dd data-part="linear-connected-at">
              {{ connectedOn }}
            </dd>
          </div>
        </dl>
      </template>
      <div
        v-if="standing !== 'notConfigured' || connection"
        class="cfg-card__foot"
      >
        <UiButton
          v-if="connection === null"
          data-part="linear-connect"
          :busy="busy === 'connect'"
          :disabled="busy !== undefined"
          @click="emit('connect')"
        >
          {{ t('linear.connection.connect') }}
        </UiButton>
        <template v-else>
          <UiButton
            v-if="state.configured"
            :variant="standing === 'revoked' ? 'action' : 'secondary'"
            data-part="linear-reauthorize"
            :busy="busy === 'connect'"
            :disabled="busy !== undefined"
            @click="emit('connect')"
          >
            {{ t('linear.connection.reauthorize') }}
          </UiButton>
          <UiButton
            variant="quiet"
            data-part="linear-disconnect"
            :busy="busy === 'disconnect'"
            :disabled="busy !== undefined"
            @click="emit('disconnect')"
          >
            {{ t('linear.connection.disconnect') }}
          </UiButton>
        </template>
      </div>
    </ConfigCard>
  </div>
</template>

<style scoped>
.linear-connection__text {
  margin: 0;
  color: var(--color-ink-muted);
}

.linear-connection__facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: var(--space-3);
  margin: 0;
}

.linear-connection__facts dt {
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.linear-connection__facts dd {
  margin: 0;
  font-weight: 600;
}
</style>
