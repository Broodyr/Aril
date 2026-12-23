<template>
  <div class="wallet-ready">
    <logo :height="40" class="wallet-ready__logo" />
    <h3>Your wallet is ready</h3>
    <base-button title="Finish" :click="finishAction" />
  </div>
</template>
<script setup lang="ts">
import BaseButton from '@action/components/base-button/index.vue';
import Logo from '@action/icons/common/logo.vue';
import { useRestoreStore } from '../restore-wallet/store';
import { useOnboardStore } from './store';
import { onMounted } from 'vue';

const onboardStore = useOnboardStore();
const restoreStore = useRestoreStore();

// Overwrite the string with random data before setting empty
const secureClear = (value: string) => {
  const array = new Uint8Array(value.length);
  crypto.getRandomValues(array);
  const random = String.fromCharCode(...array);
  value = random;
  value = '';
  return value;
};

onMounted(() => {
  onboardStore.setPassword(secureClear(onboardStore.password));
  onboardStore.setMnemonic(secureClear(onboardStore.mnemonic));
  restoreStore.setMnemonic(secureClear(onboardStore.mnemonic));
  restoreStore.setPassword(secureClear(onboardStore.password));
  restoreStore.setExtraWord(secureClear(restoreStore.extraWord));
});

const finishAction = () => {
  window.close();
};
</script>

<style lang="less">
@import '@action/styles/theme.less';

.wallet-ready {
  width: 100%;

  &__logo {
    margin-bottom: 24px;
  }

  h3 {
    font-style: normal;
    font-weight: 700;
    font-size: 34px;
    line-height: 40px;
    letter-spacing: 0.25px;
    color: @primaryLabel;
    margin: 0 0 24px 0;
  }
}
</style>
