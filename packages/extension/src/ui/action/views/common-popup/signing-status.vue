<template>
  <div class="signing-status">
    <template v-if="error">
      <alert-icon />
      <h4>Couldn't load this request</h4>
      <p>{{ error }}</p>
      <button
        type="button"
        class="signing-status__retry"
        @click="emit('retry')"
      >
        Try again
      </button>
    </template>
    <template v-else>
      <div class="signing-status__spinner"></div>
      <p>{{ loading }}</p>
    </template>
  </div>
</template>

<script setup lang="ts">
import AlertIcon from '@action/icons/send/alert-icon.vue';

defineProps({
  /** why there is nothing to sign; empty while it loads */
  error: { type: String, default: '' },
  loading: { type: String, default: 'Loading request...' },
});
const emit = defineEmits<{ (e: 'retry'): void }>();
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.signing-status {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  width: 100%;
  min-height: 300px;
  padding: 16px;
  box-sizing: border-box;
  text-align: center;

  svg {
    position: static;
    margin: 0;
  }

  h4 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    color: @primaryLabel;
  }

  p {
    margin: 0;
    max-width: 100%;
    font-size: 14px;
    line-height: 20px;
    color: @secondaryLabel;
    overflow-wrap: anywhere;
  }

  &__retry {
    padding: 8px 20px;
    border: 1px solid @gray02;
    border-radius: 10px;
    background: @primaryBg;
    font-family: inherit;
    font-size: 14px;
    font-weight: 500;
    color: @primaryLabel;
    cursor: pointer;

    &:hover {
      background: @black004;
    }
  }

  &__spinner {
    width: 40px;
    height: 40px;
    border: 3px solid @gray01;
    border-top-color: @primary;
    border-radius: 50%;
    animation: signing-status-spin 0.8s linear infinite;
  }
}

@keyframes signing-status-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
