<template>
  <common-popup>
    <template #header>
      <sign-logo class="common-popup__logo" />
      <div class="common-popup__network">
        <img :src="network.icon" />
        <p>{{ network.name_long }}</p>
      </div>
    </template>

    <template #content>
      <h2>Connect with Enkrypt</h2>

      <div class="common-popup__block no-inset">
        <div class="common-popup__account">
          <img :src="Options.faviconURL" />
          <div class="common-popup__account-info">
            <h4>{{ Options.site }}</h4>
          </div>
        </div>
      </div>

      <div class="provider-connect-dapp__link">
        <link-icon />
      </div>

      <div class="common-popup__block no-inset">
        <div class="common-popup__account">
          <img :src="imgAccount" />
          <div class="common-popup__account-info">
            <h4>All accounts</h4>
          </div>
        </div>
      </div>

      <div class="provider-connect-dapp__info">
        <info-icon-gray />
        <p>
          This will reveal your all your public addresses, wallet balance and
          activity to
          {{ Options.site }}
        </p>
      </div>
    </template>

    <template #button-left>
      <base-button title="Decline" :click="decline" :no-background="true" />
    </template>

    <template #button-right>
      <base-button :disabled="!hasAccount" title="Connect" :click="connect" />
    </template>
  </common-popup>
</template>

<script setup lang="ts">
import { onBeforeMount, ref } from 'vue';
import SignLogo from '@action/icons/common/sign-logo.vue';
import BaseButton from '@action/components/base-button/index.vue';
import CommonPopup from '@action/views/common-popup/index.vue';
import LinkIcon from '@action/icons/connect/link-icon.vue';
import InfoIconGray from '@action/icons/common/info-icon-gray.vue';
import { WindowPromiseHandler } from '@/libs/window-promise';
import { ProviderRequestOptions } from '@/types/provider';
import { getError, toProviderError } from '@/libs/error';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { waitForAccounts } from '@/libs/utils/accounts';
import AccountState from '../libs/accounts-state';
import { SubstrateNetwork } from '../types/substrate-network';
import { ErrorCodes } from '@/providers/ethereum/types';
import Polkadot from '@/providers/polkadot/networks/polkadot';
import imgAccount from '@/ui/action/icons/raw/account.png';

const windowPromise = WindowPromiseHandler(0);
const network = ref<SubstrateNetwork>(Polkadot);
const hasAccount = ref(false);

const Options = ref<ProviderRequestOptions>({
  origin: '',
  site: '',
  faviconURL: '',
  title: '',
  url: '',
  tabId: 0,
});

onBeforeMount(async () => {
  const { options } = await windowPromise;
  Options.value = options;
  await waitForAccounts(() =>
    new PublicKeyRing().getAccounts(network.value.signer),
  );
  hasAccount.value = true;
});

const decline = async () => {
  const { Resolve } = await windowPromise;
  Resolve.value({
    error: getError(ErrorCodes.userRejected),
  });
};

const connect = async () => {
  if (!hasAccount.value) return;
  const { Resolve } = await windowPromise;
  try {
    await new AccountState().addApprovedDomain(Options.value.origin);
    Resolve.value({ result: JSON.stringify(true) });
  } catch (error) {
    Resolve.value({ error: toProviderError(error) });
  }
};
</script>

<style lang="less">
@import '@/providers/ethereum/ui/styles/common-popup.less';
@import '@action/styles/provider-connect-dapp.less';
</style>
