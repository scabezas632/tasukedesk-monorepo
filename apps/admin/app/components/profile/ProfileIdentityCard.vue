<script setup lang="ts">
import { computed } from 'vue';
import type { AgentProfile } from '@tasuke/sdk';
import ProfileCard from './ProfileCard.vue';
import UiAgentMark from '../ui/UiAgentMark.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import { avatarSrc } from '../../utils/agent-avatar';
import { nameSource, providerPicture } from '../../utils/profile';
import { agentHueOf } from '../../utils/agent-hue';
import { initialsOf } from '../../utils/select-marks';

/**
 * ADR-0102 §2, §3: who the agent is. The image (or the initials in the tone of the agent's id, §2.6), «Cambiar imagen» (the cropper), «Usar mi foto de …» only for a session of a
 * trusted provider, and «Quitar imagen» when there is one. The name is read-only: the provider that manages it says so, with its link; the e-mail is read-only too.
 */
const props = defineProps<{ profile: AgentProfile; status?: string | undefined; refusal?: string | undefined; busy?: 'provider' | 'remove' | undefined }>();
defineEmits<{ change: []; 'from-provider': []; remove: [] }>();
const { t, te } = useI18n();

const image = computed(() => avatarSrc(props.profile.id, props.profile.avatar, 256));
const source = computed(() => nameSource(props.profile));
const picture = computed(() => providerPicture(props.profile));
const alt = computed(() => (image.value === undefined ? t('profile.identity.initialsAlt', { name: props.profile.displayName }) : t('profile.identity.avatarAlt', { name: props.profile.displayName })));
const refusalText = computed(() => {
  if (props.refusal === undefined) return undefined;
  const key = `profile.identity.refused.${props.refusal}`;
  return te(key) ? t(key) : t('profile.identity.refused.other');
});
</script>

<template>
  <ProfileCard
    part="identity"
    :title="t('profile.identity.title')"
    :purpose="t('profile.identity.purpose')"
    :status="status"
  >
    <div class="identity">
      <div class="identity__picture">
        <UiAgentMark
          size="large"
          :initials="initialsOf(profile.displayName)"
          :src="image"
          :hue="agentHueOf(profile.id)"
          :alt="alt"
          data-part="profile-avatar"
        />
        <UiButton
          variant="secondary"
          data-part="change-avatar"
          aria-haspopup="dialog"
          @click="$emit('change')"
        >
          {{ t('profile.identity.change') }}
        </UiButton>
        <UiButton
          v-if="picture !== undefined"
          variant="quiet"
          data-part="provider-avatar"
          :busy="busy === 'provider'"
          @click="$emit('from-provider')"
        >
          {{ t('profile.identity.providerPhoto', { provider: picture }) }}
        </UiButton>
        <UiButton
          v-if="profile.avatar !== null"
          variant="quiet"
          data-part="remove-avatar"
          :busy="busy === 'remove'"
          @click="$emit('remove')"
        >
          {{ t('profile.identity.remove') }}
        </UiButton>
      </div>
      <dl class="identity__facts">
        <div>
          <dt>{{ t('profile.identity.name') }}</dt>
          <dd
            class="identity__value"
            data-part="display-name"
          >
            {{ profile.displayName }}
          </dd>
          <dd
            class="identity__note"
            data-part="name-source"
          >
            <template v-if="source !== undefined">
              {{ t('profile.identity.managedBy', { provider: source.label }) }}
              <a
                v-if="source.manageUrl !== undefined"
                :href="source.manageUrl"
                target="_blank"
                rel="noopener noreferrer"
              >{{ t('profile.identity.changeThere') }}</a>
            </template>
            <template v-else>
              {{ t('profile.identity.nameByAdmin') }}
            </template>
          </dd>
        </div>
        <div>
          <dt>{{ t('profile.identity.email') }}</dt>
          <dd
            class="identity__value"
            data-part="email"
          >
            {{ profile.email ?? t('profile.identity.noEmail') }}
          </dd>
          <dd class="identity__note">
            {{ t('profile.identity.emailFixed') }}
          </dd>
        </div>
      </dl>
    </div>
    <UiNotice
      v-if="refusalText !== undefined"
      tone="error"
      compact
      data-part="avatar-refused"
    >
      {{ refusalText }}
    </UiNotice>
  </ProfileCard>
</template>

<style scoped>
.identity {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-5);
  align-items: flex-start;
}

.identity__picture {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
}

.identity__facts {
  display: grid;
  flex: 1 1 20rem;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-4) var(--space-5);
  min-width: 0;
  margin: 0;
}

.identity__facts dt {
  font-family: var(--font-title);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-ink-muted);
}

.identity__facts dd {
  margin: var(--space-1) 0 0;
}

.identity__value {
  overflow-wrap: anywhere;
}

.identity__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

@media (width < 48rem) {
  .identity {
    flex-direction: column;
    align-items: stretch;
  }

  .identity__facts {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
