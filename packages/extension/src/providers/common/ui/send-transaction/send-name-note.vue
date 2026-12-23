<template>
  <p v-if="recipient.name || recipient.isLooking" class="send-name-note">
    <template v-if="recipient.isLooking">
      Looking up {{ recipient.text.trim() }}…
    </template>
    <template v-else>
      {{ recipient.name }} →
      <span>{{ network.displayAddress(recipient.address ?? '') }}</span>
    </template>
  </p>
</template>

<script setup lang="ts">
import type { BaseNetwork } from '@/types/base-network';
import type { Recipient } from '@/providers/common/libs/send/send-state';

defineProps<{ recipient: Recipient; network: BaseNetwork }>();
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.send-name-note {
  font-size: 12px;
  line-height: 16px;
  margin: 0 32px 8px 32px;
  color: @secondaryLabel;
  word-break: break-word;

  span {
    color: @primaryLabel;
    word-break: break-all;
  }
}
</style>
