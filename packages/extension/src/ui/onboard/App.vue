<template>
  <div class="onboard__container">
    <logo :height="24" class="onboard__logo" />
    <div class="onboard__wrap" :class="wrapClassObject()">
      <a v-if="isShowBackButton()" class="onboard__back" @click="router.go(-1)">
        <arrow-back />
      </a>
      <wallet-exists
        v-if="walletState.exists && !isReady"
        :has-unused-phrase="walletState.hasUnusedPhrase"
      />
      <router-view v-else />
    </div>

    <div v-if="isReady" class="onboard__info">
      <h4>Pin the Aril extension</h4>
      <p>Click on <extension-icon /> in your browser</p>
      <p>
        Find <online-icon class="onboard__online" /> Aril and click
        <pin-icon /> to pin it
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import Logo from '@action/icons/common/logo.vue';
import ArrowBack from '@action/icons/common/arrow-back.vue';
import ExtensionIcon from '@action/icons/tip/extension-icon.vue';
import OnlineIcon from '@action/icons/tip/online-icon.vue';
import PinIcon from '@action/icons/tip/pin-icon.vue';
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { isGeoRestricted } from '@/libs/utils/screening';
import WalletExists from './wallet-exists.vue';
import { useWalletState } from './wallet-state';

const route = useRoute();
const router = useRouter();
const walletState = useWalletState();

const isReady = computed(
  () =>
    route.name == 'create-wallet-wallet-ready' ||
    route.name == 'restore-wallet-wallet-ready',
);

// Another tab may finish at any time: look whenever this one is used.
const checkWallet = () => {
  walletState.check().catch(console.error);
};
watch(() => route.name, checkWallet, { immediate: true });
onMounted(() => {
  window.addEventListener('focus', checkWallet);
  document.addEventListener('visibilitychange', checkWallet);
});
onBeforeUnmount(() => {
  window.removeEventListener('focus', checkWallet);
  document.removeEventListener('visibilitychange', checkWallet);
});

onMounted(async () => {
  isGeoRestricted().then(restricted => {
    if (restricted) {
      window.open(
        'https://help.myetherwallet.com/en/articles/12897302-geographic-restrictions-for-mew',
        '_blank',
        'noopener',
      );
      window.close();
    }
  });
});
const isShowBackButton = () => {
  return (
    route.name &&
    route.name != 'new-wallet' &&
    !isReady.value &&
    !walletState.exists
  );
};

const wrapClassObject = () => {
  return {
    'onboard__wrap--ready': isReady.value,
  };
};
</script>

<style lang="less">
@import '@action/styles/theme.less';
@import '@action/styles/theme-vars.less';
@import '@action/styles/roboto.less';

body {
  width: 100vw;
  height: 100vh;
  margin: 0;
  overflow: hidden;
  font-size: 0;
  font-family: 'Roboto', sans-serif;
  overflow-y: auto;
  background: @actionBg;
  color: @primaryLabel;
}

.onboard {
  &__logo {
    position: absolute;
    left: 32px;
    top: 24px;
  }

  &__back {
    position: absolute;
    top: 8px;
    left: 8px;
    border-radius: 8px;
    cursor: pointer;
    padding: 8px;
    transition: background 300ms ease-in-out;
    color: @primaryLabel;

    &:hover {
      background: @black007;
    }
  }

  &__container {
    background-color: @lightBg;
    width: 100vw;
    height: 100vh;
    position: relative;
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: center;
    min-height: 700px;
  }

  &__wrap {
    width: 460px;
    height: 650px;
    background: @primaryBg;
    box-shadow: 0px 0px 3px rgba(0, 0, 0, 0.16);
    border-radius: 12px;
    padding: 56px;
    box-sizing: border-box;
    position: relative;
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: flex-start;
    overflow: hidden;

    &--ready {
      background: transparent;
      box-shadow: none;
    }
  }

  &__info {
    position: absolute;
    right: 8px;
    top: 8px;
    background: @tip;
    border: 1px solid @black01;
    width: 301px;
    height: 96px;
    border-radius: 10px;
    padding: 12px 20px;
    box-sizing: border-box;

    h4 {
      font-style: normal;
      font-weight: 500;
      font-size: 16px;
      line-height: 24px;
      color: @black;
      opacity: 0.9;
      margin: 0;
    }

    p {
      font-style: normal;
      font-weight: 400;
      font-size: 16px;
      line-height: 24px;
      color: @black;
      opacity: 0.7;
      margin: 0;
    }
  }

  &__online {
    width: 16px;
    height: 16px;
  }
}
</style>
