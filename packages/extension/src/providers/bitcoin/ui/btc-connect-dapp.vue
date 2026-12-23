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
      <h2>Connect to {{ Options.title }}</h2>

      <div class="common-popup__block no-inset">
        <div class="common-popup__account">
          <img :src="Options.faviconURL" />
          <div class="common-popup__account-info">
            <h4>{{ Options.title }}</h4>
            <p>{{ Options.site }}</p>
          </div>
        </div>
      </div>

      <div class="provider-connect-dapp__link">
        <link-icon />
      </div>

      <div class="common-popup__block no-inset no-padding">
        <select-account-input
          :name="accountHeaderData.selectedAccount?.name"
          :address="displayAddress"
          :identicon="identicon"
          @toggle:select-accounts="toggleAccounts"
        />
      </div>

      <div class="provider-connect-dapp__info">
        <info-icon-gray />
        <p>
          This will reveal your public address, its public key, your wallet
          balance and activity to {{ Options.site }}
        </p>
      </div>

      <div
        v-if="isChecking || keyWarning"
        class="provider-connect-dapp__key-warning"
      >
        <p v-if="isChecking">
          Checking what this account holds and whether its public key has been
          seen before…
        </p>
        <p v-else>{{ keyWarning }}</p>
      </div>

      <modal-accounts
        :show-accounts="showAccounts"
        :close="toggleAccounts"
        :network="network"
        :account-info="accountHeaderData"
        @address-changed="onSelectedAddressChanged"
      />
    </template>

    <template #button-left>
      <base-button title="Decline" :click="decline" :no-background="true" />
    </template>

    <template #button-right>
      <base-button
        :disabled="!accountHeaderData.selectedAccount?.address"
        title="Connect"
        :click="connect"
      />
    </template>
  </common-popup>
</template>

<script setup lang="ts">
import { onBeforeMount, ref, type Ref } from 'vue';
import SignLogo from '@action/icons/common/sign-logo.vue';
import BaseButton from '@action/components/base-button/index.vue';
import commonPopup from '@action/views/common-popup/index.vue';
import LinkIcon from '@action/icons/connect/link-icon.vue';
import InfoIconGray from '@action/icons/common/info-icon-gray.vue';
import SelectAccountInput from '@action/components/select-account-input/index.vue';
import ModalAccounts from '@action/views/modal-accounts/index.vue';
import { AccountsHeaderData } from '@action/types/account';
import { EnkryptAccount } from '@enkryptcom/types';
import { DEFAULT_BTC_NETWORK, getNetworkByName } from '@/libs/utils/networks';
import { WindowPromiseHandler } from '@/libs/window-promise';
import { BitcoinNetwork } from '../types/bitcoin-network';
import type { BaseNetwork } from '@/types/base-network';
import { ProviderRequestOptions } from '@/types/provider';
import { getError, toProviderError } from '@/libs/error';
import { ErrorCodes } from '@/providers/ethereum/types';
import {
  getAccountsByNetworkName,
  waitForAccounts,
  WAITING_FOR_ACCOUNT,
} from '@/libs/utils/accounts';
import AccountState from '../libs/accounts-state';
import type BitcoinAPI from '../libs/api';
import {
  dappAccountKey,
  getDappAccount,
  isDappAccount,
} from '@/libs/dapp-accounts';
import { useKeyWarning } from '@/providers/common/ui/connect-dapp/use-account-checks';

const windowPromise = WindowPromiseHandler(1);
const network = ref<BitcoinNetwork>(DEFAULT_BTC_NETWORK);
const identicon = ref<string>('');
const displayAddress = ref<string>('');
const accountHeaderData = ref<AccountsHeaderData>({
  activeAccounts: [],
  inactiveAccounts: [],
  selectedAccount: {
    name: WAITING_FOR_ACCOUNT,
    address: '',
  } as EnkryptAccount,
  activeBalances: [],
});

const Options = ref<ProviderRequestOptions>({
  origin: '',
  site: '',
  faviconURL: '',
  title: '',
  url: '',
  tabId: 0,
});

onBeforeMount(async () => {
  const { Request, options } = await windowPromise;
  network.value = (await getNetworkByName(
    Request.value.params![0],
  )) as BitcoinNetwork;
  Options.value = options;
  const accounts = await waitForAccounts(() =>
    getAccountsByNetworkName(network.value.name),
  );
  // Fork (WP12): the account set aside for dApps comes first
  const key = dappAccountKey(network.value);
  dappAddress.value = key ? await getDappAccount(key) : null;
  const first =
    accounts.find(a => isDappAccount(dappAddress.value, a.address)) ??
    accounts[0];
  displayAddress.value = network.value.displayAddress(first.address);
  identicon.value = network.value.identicon(first.address);
  checkKey(first);
  accountHeaderData.value = {
    activeAccounts: accounts,
    selectedAccount: first,
    activeBalances: accounts.map(() => '~'),
    inactiveAccounts: [],
  };
  loadBalances();
});

const showAccounts = ref(false);

// Fork (WP12): a connected site reads the public key of the account's first
// address (btc_getPublicKey), and dApp transactions send change back there.
// Warn before that happens to an account with funds whose keys no one has
// seen yet, unless it's the one set aside for dApps.
const dappAddress = ref<string | null>(null);
const { loadBalances, checkKey, isChecking, keyWarning } = useKeyWarning({
  header: accountHeaderData,
  network: network as Ref<BaseNetwork>,
  dappAddress,
  isKeyOut: async ({ address }) =>
    ((await network.value.api()) as BitcoinAPI).isKeyPublic(
      network.value.displayAddress(address),
    ),
  unseen: () => 'no one has seen its keys yet',
  consequence: () =>
    `Connecting lets ${Options.value.site} read the public key of its first address, and sites usually send change back there.`,
});

const decline = async () => {
  const { Resolve } = await windowPromise;
  Resolve.value({
    error: getError(ErrorCodes.userRejected),
  });
};

const connect = async () => {
  const address = accountHeaderData.value.selectedAccount?.address;
  if (!address) return;
  const { Resolve } = await windowPromise;
  try {
    await new AccountState().addApprovedAddress(
      address,
      Options.value.origin,
      network.value.name,
    );
    Resolve.value({ result: JSON.stringify([address]) });
  } catch (error) {
    Resolve.value({ error: toProviderError(error) });
  }
};

const toggleAccounts = () => {
  showAccounts.value = !showAccounts.value;
};

const onSelectedAddressChanged = async (newAccount: EnkryptAccount) => {
  accountHeaderData.value.selectedAccount = newAccount;
  checkKey(newAccount);
  displayAddress.value = network.value.displayAddress(newAccount.address);
  identicon.value = network.value.identicon(newAccount.address);
};
</script>

<style lang="less">
@import '@/providers/ethereum/ui/styles/common-popup.less';
@import '@action/styles/provider-connect-dapp.less';
</style>
