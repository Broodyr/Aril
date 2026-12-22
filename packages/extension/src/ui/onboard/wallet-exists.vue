<template>
  <div class="wallet-exists">
    <h3>You already have a wallet</h3>
    <p v-if="hasUnusedPhrase" class="wallet-exists__alert">
      The recovery phrase shown in this tab is not in use. If you wrote it down,
      cross it out: it doesn't restore your wallet.
    </p>
    <p v-else>Nothing was changed.</p>
    <p>
      Open Enkrypt from the toolbar to use your wallet. To set up a different
      one, reset this one there first.
    </p>
    <base-button title="Close" :click="close" />
  </div>
</template>
<script setup lang="ts">
import BaseButton from '@action/components/base-button/index.vue';

defineProps<{ hasUnusedPhrase: boolean }>();

const close = () => {
  window.close();
};
</script>

<style lang="less">
@import '@action/styles/theme.less';

.wallet-exists {
  width: 100%;

  h3 {
    font-style: normal;
    font-weight: 700;
    font-size: 34px;
    line-height: 40px;
    letter-spacing: 0.25px;
    color: @primaryLabel;
    margin: 0 0 16px 0;
  }

  p {
    font-style: normal;
    font-weight: 400;
    font-size: 16px;
    line-height: 24px;
    color: @secondaryLabel;
    margin: 0 0 16px 0;
  }

  p.wallet-exists__alert {
    background: @error01;
    border-radius: 10px;
    padding: 12px 16px;
    color: @error;
  }
}
</style>
