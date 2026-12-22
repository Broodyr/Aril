<template>
  <div>
    <div
      :class="['app', 'restricted-container', 'expanded']"
      v-if="isAddressRestricted.isRestricted || geoRestricted"
    >
      <restricted
        :isInitialized="isWalletInitialized"
        :is-address-restricted="isAddressRestricted.isRestricted"
        :restricted-address="isAddressRestricted.address"
        @restricted:switch-account="switchToUnrestrictedAddress"
      />
    </div>
    <div :class="[{ locked: isLocked }, 'app']" v-else>
      <div
        v-if="isLoading"
        :class="['app__loading', isExpanded ? 'expanded' : 'collapsed']"
      >
        <swap-looking-animation />
      </div>
      <div v-show="!isLoading">
        <app-menu
          :active-network="currentNetwork"
          :is-portfolio="route.name === 'portfolio'"
          @show:portfolio="router.push({ name: 'portfolio' })"
          @update:network="setNetwork"
          @show:settings-dialog="settingsShow = true"
          @show:other-networks-dialog="addNetworkShow = true"
          @action:lock-enkrypt="lockAction"
        />
      </div>

      <div
        v-show="!isLoading"
        :class="[
          isExpanded ? 'app__content-expand' : 'app__content-collapse',
          'app__content',
        ]"
      >
        <accounts-header
          v-show="showNetworkMenu"
          :account-info="accountHeaderData"
          :network="currentNetwork"
          :show-deposit="showDepositWindow"
          @update:init="init"
          @address-changed="onSelectedAddressChanged"
          @toggle:deposit="toggleDepositWindow"
        />
        <router-view v-slot="{ Component }" name="view">
          <transition :name="transitionName" mode="out-in">
            <component
              :is="Component"
              :key="`${route.fullPath} ${viewVersion}`"
              :network="currentNetwork"
              :account-info="accountHeaderData"
              @update:init="init"
              @update:balances="refreshActiveBalances"
              @toggle:deposit="toggleDepositWindow"
              @open:asset="openPortfolioAsset"
            />
          </transition>
        </router-view>

        <network-menu
          v-show="showNetworkMenu"
          :selected="route.params.id as string"
          :network="currentNetwork"
        />
      </div>

      <add-network
        v-if="addNetworkShow"
        @close:popup="addNetworkShow = !addNetworkShow"
      />
      <settings
        v-if="settingsShow"
        @close:popup="settingsShow = !settingsShow"
        @action:lock="lockAction"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import DomainState from '@/libs/domain-state';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import { waitForFoundAccounts } from '@/libs/keyring/client';
import { sendToBackgroundFromAction } from '@/libs/messenger/extension';
import {
  getAccountsByNetworkName,
  getOtherSigners,
} from '@/libs/utils/accounts';
import { DEFAULT_EVM_NETWORK, getNetworkByName } from '@/libs/utils/networks';
import openOnboard from '@/libs/utils/open-onboard';
import { switchSiteAccount } from '@/libs/utils/switch-site-account';
import { MessageMethod } from '@/providers/ethereum/types';
import { EvmNetwork } from '@/providers/ethereum/types/evm-network';
import { BaseNetwork } from '@/types/base-network';
import { InternalMethods } from '@/types/messenger';
import { EnkryptAccount } from '@enkryptcom/types';
import { fromBase } from '@enkryptcom/utils';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AccountsHeader from './components/accounts-header/index.vue';
import AppMenu from './components/app-menu/index.vue';
import NetworkMenu from './components/network-menu/index.vue';
import { AccountsHeaderData } from './types/account';
import AddNetwork from './views/add-network/index.vue';
import Settings from './views/settings/index.vue';
import Restricted from './views/restricted/index.vue';
import { EnkryptProviderEventMethods, ProviderName } from '@/types/provider';
import SwapLookingAnimation from '@action/icons/swap/swap-looking-animation.vue';
import { trackNetwork } from '@/libs/metrics';
import { useNetworksStore } from './store/networks-store';
import { storeToRefs } from 'pinia';
import { NetworkChangeEvents } from '@/libs/metrics/types';
import { useMenuStore } from './store/menu-store';
import { useCurrencyStore, type Currency } from './views/settings/store';
import { isGeoRestricted, isWalletRestricted } from '@/libs/utils/screening';

const domainState = new DomainState();
const showDepositWindow = ref(false);
const accountHeaderData = ref<AccountsHeaderData>({
  activeAccounts: [],
  inactiveAccounts: [],
  selectedAccount: null,
  activeBalances: [],
});

const router = useRouter();
const route = useRoute();
const transitionName = 'fade';
const defaultNetwork = DEFAULT_EVM_NETWORK;
const currentNetwork = ref<BaseNetwork>(defaultNetwork);
const kr = new PublicKeyRing();
const addNetworkShow = ref(false);
const settingsShow = ref(false);
const isLoading = ref(true);
const geoRestricted = ref(false);
const isWalletInitialized = ref(false);
const isAddressRestricted = ref<{ isRestricted: boolean; address: string }>({
  isRestricted: false,
  address: '',
});

/** -------------------
 * Exapnded Menu
 -------------------*/
const menuStore = useMenuStore();
const { isExpanded } = storeToRefs(menuStore);

/** -------------------
 * Currency
 -------------------*/
const currencyStore = useCurrencyStore();
const { setCurrencyList } = currencyStore;

/**  -------------------
 * Networks
 -------------------*/

const networksStore = useNetworksStore();

/** -------------------
 * Core
 -------------------*/

const toggleDepositWindow = () => {
  showDepositWindow.value = !showDepositWindow.value;
};

const isKeyRingLocked = async (): Promise<boolean> => {
  return await sendToBackgroundFromAction({
    message: JSON.stringify({ method: InternalMethods.isLocked, params: [] }),
    provider: currentNetwork.value.provider,
    tabId: await domainState.getCurrentTabId(),
  }).then(res => JSON.parse(res.result || 'true'));
};

const init = async () => {
  // Fork (WP7): opening the popup or unlocking lands on the portfolio; an
  // init from inside a network's views (account added, renamed…) stays there.
  const open = {
    portfolio:
      !route.name ||
      route.name === 'intro-screen' ||
      route.name === 'lock-screen',
  };
  const curNetwork = await domainState.getSelectedNetWork(
    await domainState.getCurrentDomain(),
  );
  if (curNetwork) {
    const savedNetwork = await getNetworkByName(curNetwork);
    if (savedNetwork) setNetwork(savedNetwork, open);
    else setNetwork(defaultNetwork, open);
  } else {
    setNetwork(defaultNetwork, open);
  }
  await networksStore.setActiveNetworks();
  isLoading.value = false;
  if (open.portfolio) showFoundAccounts().catch(console.error);
};

/** goes up when a list of accounts is out of date, to load the view anew */
const viewVersion = ref(0);

// Fork: after the first unlock the scan for more Bitcoin-family accounts goes
// on by itself. What it finds appears without changing the view or network.
const showFoundAccounts = async () => {
  if (!(await waitForFoundAccounts())) return;
  const network = currentNetwork.value;
  const activeAccounts = await getAccountsByNetworkName(network.name);
  const inactiveAccounts = await kr.getAccounts(
    getOtherSigners(network.signer),
  );
  if (network !== currentNetwork.value) return;
  accountHeaderData.value = {
    ...accountHeaderData.value,
    activeAccounts,
    inactiveAccounts,
    activeBalances: activeAccounts.map(() => '~'),
  };
  if (route.name === 'portfolio') viewVersion.value++;
  await updateActiveBalances(network, activeAccounts);
};

const fetchAndSetRates = async () => {
  const rates = await fetch(
    'https://mainnet.mewwallet.dev/v2/prices/exchange-rates?includeImages=true',
  );
  const ratesJson = await rates.json();
  setCurrencyList(
    ratesJson.filter((currency: Currency) => {
      if (
        currency.fiat_currency !== 'XAG' &&
        currency.fiat_currency !== 'XAU' &&
        currency.fiat_currency !== 'XDR' &&
        currency.fiat_currency !== 'BTC'
      ) {
        return currency;
      }
    }),
  );
};

onMounted(async () => {
  geoRestricted.value = await isGeoRestricted();
  const isInitialized = await kr.isInitialized();
  isWalletInitialized.value = isInitialized;
  if (geoRestricted.value) return;
  if (isInitialized) {
    const _isLocked = await isKeyRingLocked();
    if (_isLocked) {
      router
        .push({ name: 'lock-screen' })
        .then(() => (isLoading.value = false));
    } else {
      init();
    }
    menuStore.init();
    fetchAndSetRates();
  } else {
    openOnboard().then(() => {
      window.close();
    });
  }
});

/**
 * Update the gradient of the app menu on the active network change
 */

// Fork (WP7): `open` picks where to land: the portfolio, or the network's
// assets with one token's detail open (`asset`, from a portfolio row).
const setNetwork = async (
  network: BaseNetwork,
  open: { portfolio?: boolean; asset?: string } = {},
) => {
  trackNetwork(NetworkChangeEvents.NetworkChangePopup, {
    provider: network.provider,
    network: network.name,
  });
  const activeAccounts = await getAccountsByNetworkName(network.name);
  const inactiveAccounts = await kr.getAccounts(
    getOtherSigners(network.signer),
  );

  const selectedAddress = await domainState.getSelectedAddress(
    await domainState.getCurrentDomain(),
  );

  let selectedAccount = activeAccounts[0];
  if (selectedAddress) {
    const found = activeAccounts.find(acc => acc.address === selectedAddress);
    if (found) selectedAccount = found;
  }

  accountHeaderData.value = {
    activeAccounts,
    inactiveAccounts,
    selectedAccount,
    activeBalances: activeAccounts.map(() => '~'),
  };

  currentNetwork.value = network;
  checkAddress(selectedAccount);
  if (open.portfolio) router.push({ name: 'portfolio' });
  else
    router.push({
      name: 'assets',
      params: { id: network.name },
      query: open.asset ? { asset: open.asset } : undefined,
    });
  const tabId = await domainState.getCurrentTabId();
  const curSavedNetwork = await domainState.getSelectedNetWork(
    await domainState.getCurrentDomain(),
  );

  if (
    curSavedNetwork !== network.name &&
    (currentNetwork.value as EvmNetwork).chainID
  ) {
    await sendToBackgroundFromAction({
      message: JSON.stringify({
        method: InternalMethods.changeNetwork,
        params: [currentNetwork.value.name],
      }),
      provider: currentNetwork.value.provider,
      tabId,
    });
    await sendToBackgroundFromAction({
      message: JSON.stringify({
        method: InternalMethods.sendToTab,
        params: [
          {
            method: MessageMethod.changeChainId,
            params: [(currentNetwork.value as EvmNetwork).chainID],
          },
        ],
      }),
      provider: currentNetwork.value.provider,
      tabId,
    });
  }
  // Fork: the tab's site follows the network picked here. It used to be told
  // to ask for the switch itself, which only a connected site may.
  if (network.provider === ProviderName.bitcoin)
    await sendToBackgroundFromAction({
      message: JSON.stringify({
        method: InternalMethods.changeNetwork,
        params: [network.name],
      }),
      provider: network.provider,
      tabId,
    });

  await sendToBackgroundFromAction({
    message: JSON.stringify({
      method: InternalMethods.sendToTab,
      params: [
        {
          method: EnkryptProviderEventMethods.chainChanged,
          params: [network.name],
        },
      ],
    }),
    provider: currentNetwork.value.provider,
    tabId,
  });
  domainState.setSelectedNetwork(
    network.name,
    await domainState.getCurrentDomain(),
  );

  await updateActiveBalances(network, activeAccounts);
};

const updateActiveBalances = async (
  network: BaseNetwork,
  activeAccounts: EnkryptAccount[],
) => {
  if (network.api) {
    try {
      const thisNetworkName = currentNetwork.value.name;
      const api = await network.api();
      const activeBalancePromises = activeAccounts.map(acc =>
        api.getBalance(acc.address),
      );
      Promise.all(activeBalancePromises)
        .then(balances => {
          if (thisNetworkName === currentNetwork.value.name)
            accountHeaderData.value.activeBalances = balances.map(bal =>
              fromBase(bal, network.decimals),
            );
        })
        .catch(console.error);
    } catch (e) {
      console.error(e);
    }
  }
};

// Fork (WP7): a portfolio row opens its network's assets for the row's
// account, with that token's detail (and so Send) already open.
const openPortfolioAsset = async (
  network: BaseNetwork,
  address: string,
  asset: string,
) => {
  await domainState.setSelectedAddress(
    address,
    await domainState.getCurrentDomain(),
  );
  await setNetwork(network, { asset });
};

const refreshActiveBalances = () =>
  updateActiveBalances(
    currentNetwork.value,
    accountHeaderData.value.activeAccounts,
  );

// Fork: the header balance stayed at its old value after a send, until the
// network was switched.
watch(
  () => route.name,
  (name, previous) => {
    if (previous === 'verify-transaction' && showNetworkMenu.value)
      refreshActiveBalances();
  },
);

const checkAddress = async (activeAccount: EnkryptAccount) => {
  isAddressRestricted.value = {
    isRestricted: false,
    address: '',
  };
  const isRestricted = await isWalletRestricted(
    currentNetwork.value.displayAddress(activeAccount.address),
  );
  if (isRestricted) {
    isAddressRestricted.value = {
      isRestricted,
      address: currentNetwork.value.displayAddress(activeAccount.address),
    };
  }
};

const onSelectedAddressChanged = async (newAccount: EnkryptAccount) => {
  accountHeaderData.value.selectedAccount = newAccount;
  await checkAddress(newAccount);
  if (!isAddressRestricted.value.isRestricted) {
    await domainState.setSelectedAddress(
      newAccount.address,
      await domainState.getCurrentDomain(),
    );
    await switchSiteAccount(currentNetwork.value, newAccount);
  }
};
const showNetworkMenu = computed(() => {
  const selected = route.params.id as string;
  return (
    !!selected &&
    (route.name == 'activity' ||
      route.name == 'assets' ||
      route.name == 'dapps')
  );
});

const switchToUnrestrictedAddress = () => {
  const newAccount = accountHeaderData.value.activeAccounts.find(
    aa =>
      currentNetwork.value.displayAddress(aa.address) !==
      isAddressRestricted.value.address,
  );
  if (newAccount) onSelectedAddressChanged(newAccount);
};

const isLocked = computed(() => {
  return route.name == 'lock-screen';
});

/** -------------------
 * Menu Actions
 * ------------------- */

const lockAction = async () => {
  sendToBackgroundFromAction({
    message: JSON.stringify({ method: InternalMethods.lock }),
    provider: currentNetwork.value.provider,
    tabId: await domainState.getCurrentTabId(),
  });
  router.push({ name: 'lock-screen' });
};
</script>

<style lang="less">
@import './styles/theme.less';
@import './styles/theme-vars.less';
@import './styles/roboto.less';

body {
  margin: 0;
  padding: 0;
  overflow: hidden;
  font-family: 'Roboto', sans-serif;
  background: @actionBg;
  color: @primaryLabel;
}

.collapsed {
  width: 516px;
}

.expanded {
  width: 800px;
}

.app {
  height: 600px;
  overflow: hidden;
  position: relative;
  -webkit-transition:
    width 0.3s ease-in,
    height 0.3s ease-in;
  -moz-transition:
    width 0.3s ease-in,
    height 0.3s ease-in;
  -ms-transition:
    width 0.3s ease-in,
    height 0.3s ease-in;
  -o-transition:
    width 0.3s ease-in,
    height 0.3s ease-in;
  transition:
    width 0.3s ease-in,
    height 0.3s ease-in;

  &__loading {
    height: 600px;
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: center;
    position: relative;
    background: @defaultGradient;

    svg {
      width: 132px;
      position: relative;
      z-index: 2;
    }
  }

  &__content {
    width: 460px;
    height: 600px;
    position: relative;

    &-expand {
      padding-left: 340px;
    }

    &-collapse {
      padding-left: 56px;
    }
  }
}

.slide-left-enter-active,
.slide-left-leave-active,
.slide-right-enter-active,
.slide-right-leave-active {
  transition-duration: 0.3s;
  transition-property: height, opacity, transform;
  transition-timing-function: cubic-bezier(0.55, 0, 0.1, 1);
  overflow: hidden;
}

.slide-left-enter,
.slide-right-leave-active {
  opacity: 0;
  transform: translate(2em, 0);
}

.slide-left-leave-active,
.slide-right-enter {
  opacity: 0;
  transform: translate(-2em, 0);
}

.restricted-container {
  width: 800px;
  height: 600px;
}
</style>
