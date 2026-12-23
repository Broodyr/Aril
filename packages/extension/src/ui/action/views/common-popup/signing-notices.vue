<template>
  <div v-if="notices.length" class="signing-notices">
    <p
      v-for="notice in notices"
      :key="notice.text"
      class="signing-notices__item"
      :class="notice.level"
      :role="notice.level === 'info' ? undefined : 'alert'"
    >
      {{ notice.text }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { PropType } from 'vue';
import type { Notice } from '@/libs/signing/types';

defineProps({
  notices: { type: Array as PropType<Notice[]>, default: () => [] },
});
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.signing-notices {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  margin: 12px 0;

  &__item {
    margin: 0;
    padding: 10px 12px;
    border: 1px solid @gray01;
    border-radius: 10px;
    background: @lightBg;
    font-size: 13px;
    line-height: 18px;
    text-align: left;
    color: @primaryLabel;
    overflow-wrap: anywhere;

    &.warning {
      background: rgba(245, 158, 11, 0.1);
      border-color: rgba(245, 158, 11, 0.35);
    }

    &.danger {
      background: color-mix(in srgb, @error 10%, transparent);
      border-color: color-mix(in srgb, @error 40%, transparent);
      color: @dangerText;
    }
  }
}
</style>
