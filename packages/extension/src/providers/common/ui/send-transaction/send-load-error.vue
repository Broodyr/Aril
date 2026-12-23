<template>
  <div class="send-load-error">
    <p class="send-load-error__message" role="alert">
      <alert-icon />
      Couldn't load your balances: {{ error }}
    </p>
    <div class="send-load-error__buttons">
      <base-button title="Cancel" :click="cancel" :no-background="true" />
      <base-button title="Try again" :click="retry" />
    </div>
  </div>
</template>

<script setup lang="ts">
import AlertIcon from '@action/icons/send/alert-icon.vue';
import BaseButton from '@action/components/base-button/index.vue';

// Fork: the same on every chain. The account can still be changed above it.
defineProps<{ error: string; cancel: () => void; retry: () => void }>();
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.send-load-error {
  &__message {
    position: relative;
    margin: 4px 24px 8px 24px;
    padding: 12px 16px 12px 48px;
    border: 1.5px solid color-mix(in srgb, @error 20%, transparent);
    border-radius: 12px;
    font-weight: 500;
    font-size: 13px;
    line-height: 18px;
    letter-spacing: 0.15px;
    color: @error;
    word-break: break-word;

    svg {
      position: absolute;
      left: 14px;
      top: 50%;
      transform: translateY(-50%);
    }
  }

  &__buttons {
    position: absolute;
    left: 0;
    bottom: 0;
    width: 100%;
    padding: 16px 24px 24px 24px;
    box-sizing: border-box;
    display: flex;
    gap: 12px;
  }
}
</style>
