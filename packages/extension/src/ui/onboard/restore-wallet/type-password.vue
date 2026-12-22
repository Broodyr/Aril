<template>
  <div class="type-password">
    <h3 class="type-password__title">Confirm your password</h3>
    <p class="type-password__description">
      Enkrypt is non-custodial. We cannot restore or reset your password for
      you. Make sure you remember it.
    </p>

    <div class="type-password__form">
      <base-input
        type="password"
        :value="typePassword"
        placeholder="Password"
        @update:value="passwordUpdated"
        @keyup.enter="nextAction()"
      />

      <div
        v-if="isDisabled && typePassword.length > 0 && !isInitializing"
        class="type-password__error"
      >
        Passwords don't match
      </div>
      <div v-if="isError" class="type-password__error">
        The wallet could not be restored. Please try again.
      </div>

      <base-button title="Next" :click="nextAction" :disabled="isDisabled" />
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref, computed, unref } from 'vue';
import BaseButton from '@action/components/base-button/index.vue';
import BaseInput from '@action/components/base-input/index.vue';
import { useRouter } from 'vue-router';
import { routes } from '../restore-wallet/routes';
import { normalizePassword } from '@/libs/keyring/password';
import { useWalletState } from '../wallet-state';
import { useRestoreStore } from './store';
const store = useRestoreStore();
const router = useRouter();

const typePassword = ref('');
const isInitializing = ref(false);
const isError = ref(false);
const walletState = useWalletState();
const nextAction = async () => {
  if (isDisabled.value) return;
  isInitializing.value = true;
  isError.value = false;
  try {
    if (
      await walletState.create({
        mnemonic: unref(store.mnemonic),
        password: unref(store.password),
        extraWord: unref(store.extraWord),
      })
    )
      await router.push({ name: routes.walletReady.name });
  } catch (e) {
    console.error('Restoring the wallet failed', e);
    isError.value = true;
  }
  isInitializing.value = false;
};
const isDisabled = computed(() => {
  return (
    normalizePassword(typePassword.value) !== unref(store.password) ||
    isInitializing.value
  );
});
const passwordUpdated = (value: string) => {
  typePassword.value = value;
};

const checkMnemonicAndPassword = () => {
  if (!store.password || !store.mnemonic) {
    router.push({ path: routes.start.path });
  }
};

onMounted(() => {
  checkMnemonicAndPassword();
});
</script>

<style lang="less">
@import '@action/styles/theme.less';

.type-password {
  width: 100%;

  &__title {
    font-style: normal;
    font-weight: 700;
    font-size: 34px;
    line-height: 40px;
    letter-spacing: 0.25px;
    color: @primaryLabel;
    margin: 0 0 8px 0;
  }

  &__description {
    font-style: normal;
    font-weight: 400;
    font-size: 16px;
    line-height: 24px;
    color: @secondaryLabel;
    margin: 0;
  }

  &__form {
    padding: 16px 0;

    .button {
      margin-top: 16px;
    }
  }

  &__error {
    padding-top: 8px;
    padding-left: 12px;
    font-style: normal;
    font-weight: 400;
    font-size: 14px;
    line-height: 20px;
    letter-spacing: 0.25px;
    color: @error;
  }

  &__label {
    font-style: normal;
    font-weight: 400;
    font-size: 14px;
    line-height: 20px;
    color: @secondaryLabel;
    margin: 0;
  }
}
</style>
