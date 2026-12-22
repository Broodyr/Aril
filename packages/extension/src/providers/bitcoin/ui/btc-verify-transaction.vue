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
      <h2>Verify transaction</h2>
      <div class="provider-verify-transaction__block">
        <div class="provider-verify-transaction__account">
          <img :src="identicon" />
          <div class="provider-verify-transaction__account-info">
            <h4>{{ account.name }}</h4>
            <div>
              <p>
                {{ TokenBalance === '~' ? '~' : format(TokenBalance) }}
                <span>{{ network.currencyName }}</span>
              </p>
              <p>
                {{
                  $filters.replaceWithEllipsis(
                    account.address
                      ? network.displayAddress(account.address)
                      : '',
                    6,
                    4,
                  )
                }}
              </p>
            </div>
          </div>
        </div>
      </div>
      <div class="provider-verify-transaction__block">
        <div class="provider-verify-transaction__info">
          <img :src="Options.faviconURL" />
          <div class="provider-verify-transaction__info-info">
            <h4>{{ Options.title }}</h4>
            <p>{{ Options.site }}</p>
          </div>
        </div>

        <div
          v-if="shown && !shown.refusal"
          class="provider-verify-transaction__amount"
        >
          <img :src="network.icon" />

          <div class="provider-verify-transaction__amount-info">
            <p>
              {{ shown.spent < 0 ? 'You receive' : 'You spend, fee included' }}
            </p>
            <h4>
              {{ format(Math.abs(shown.spent)) }}
              <span>{{ network.currencyName }}</span>
            </h4>
            <p>{{ fiatOf(Math.abs(shown.spent)) }}</p>
          </div>
        </div>
      </div>

      <signing-status
        v-if="!shown"
        :error="loadError"
        loading="Loading transaction..."
        @retry="reload"
      />
      <template v-else>
        <signing-notices :notices="warnings" />
        <h3 class="provider-verify-transaction__list">Comes from</h3>
        <signing-rows :rows="shown.inputs" />
        <h3 class="provider-verify-transaction__list">Goes to</h3>
        <signing-rows :rows="shown.outputs" />
        <signing-rows :rows="feeRows" />
        <signing-notices :notices="notes" />
      </template>
    </template>

    <template #button-left>
      <base-button
        title="Decline"
        :click="deny"
        :no-background="true"
        :disabled="isProcessing"
      />
    </template>

    <template #button-right>
      <base-button title="Sign" :click="approve" :disabled="!canSign" />
    </template>
  </common-popup>
</template>

<script setup lang="ts">
import { ref, computed, ComponentPublicInstance, onBeforeMount } from 'vue';
import SignLogo from '@action/icons/common/sign-logo.vue';
import BaseButton from '@action/components/base-button/index.vue';
import CommonPopup from '@action/views/common-popup/index.vue';
import SigningNotices from '@action/views/common-popup/signing-notices.vue';
import SigningRows from '@action/views/common-popup/signing-rows.vue';
import SigningStatus from '@action/views/common-popup/signing-status.vue';
import { formatFloatingPointValue, parseCurrency } from '@action/utils/filters';
import { WindowPromiseHandler } from '@/libs/window-promise';
import { DEFAULT_BTC_NETWORK, getNetworkByName } from '@/libs/utils/networks';
import { fromBase } from '@enkryptcom/utils';
import { ProviderRequestOptions } from '@/types/provider';
import MarketData from '@/libs/market-data';
import { EnkryptAccount } from '@enkryptcom/types';
import { PSBTSigner } from './libs/signer';
import { recordExposedKey } from '@/libs/exposed-keys';
import {
  dappAccountKey,
  getDappAccount,
  isDappAccount,
} from '@/libs/dapp-accounts';
import { DetailRow, Notice } from '@/libs/signing/types';
import { useDescription } from '@/libs/signing/use-description';
import { describePsbt } from '../libs/describe-psbt';
import type BitcoinAPI from '../libs/api';
import { BitcoinNetwork } from '../types/bitcoin-network';
import { SignPSBTOptions } from '../types';
import { Transaction } from 'bitcoinjs-lib';
import BigNumber from 'bignumber.js';
import { trackSendEvents } from '@/libs/metrics';
import { SendEventType } from '@/libs/metrics/types';

const isProcessing = ref(false);
const providerVerifyTransactionScrollRef = ref<ComponentPublicInstance>();
const TokenBalance = ref<string>('~');
const nativePrice = ref<number>();
const network = ref<BitcoinNetwork>(DEFAULT_BTC_NETWORK);
const account = ref<EnkryptAccount>({
  name: '',
  address: '',
} as EnkryptAccount);
const identicon = ref<string>('');
const windowPromise = WindowPromiseHandler(4);
const Options = ref<ProviderRequestOptions>({
  origin: '',
  site: '',
  faviconURL: '',
  title: '',
  url: '',
  tabId: 0,
});
// Fork (WP12): sites only know the account's first address, so their PSBTs
// usually send change back to it: the address whose key signing publishes.
// The account set aside for dApps expects this; no note there.
const isDappAccountSigning = ref(false);

defineExpose({ providerVerifyTransactionScrollRef });

const {
  description: shown,
  loadError,
  reload,
  refusal,
} = useDescription(async () => {
  const { Request, options } = await windowPromise;
  Options.value = options;
  network.value = (await getNetworkByName(
    Request.value.params![3],
  )) as BitcoinNetwork;
  account.value = Request.value.params![2] as EnkryptAccount;
  identicon.value = network.value.identicon(account.value.address);
  loadBalanceAndPrice();
  const dappKey = dappAccountKey(network.value);
  isDappAccountSigning.value =
    !!dappKey &&
    isDappAccount(await getDappAccount(dappKey), account.value.address);
  return describePsbt(Request.value.params![0], {
    network: network.value,
    account: account.value,
    getTransaction: async txid =>
      ((await network.value.api()) as BitcoinAPI).getTransaction(txid),
  });
});
onBeforeMount(reload);

// Nice to have: neither is waited for, and both can fail.
const loadBalanceAndPrice = () => {
  network.value
    .api()
    .then(api => api.getBalance(account.value.address))
    .then(balance => (TokenBalance.value = balance))
    .catch(console.error);
  if (network.value.coingeckoID)
    new MarketData()
      .getMarketData([network.value.coingeckoID])
      .then(([market]) => {
        nativePrice.value = market?.current_price ?? undefined;
      })
      .catch(console.error);
};

const canSign = computed(
  () => !!shown.value && !shown.value.refusal && !isProcessing.value,
);
const format = (amount: number | string) =>
  formatFloatingPointValue(fromBase(amount.toString(), network.value.decimals))
    .value;
const fiatOf = (amount: number) =>
  nativePrice.value === undefined
    ? '~'
    : parseCurrency(
        new BigNumber(fromBase(amount.toString(), network.value.decimals))
          .times(nativePrice.value)
          .toFixed(2),
      );
const feeRows = computed<DetailRow[]>(() => {
  const fee = shown.value?.fee;
  return [
    {
      label: 'Network fee',
      value:
        fee === undefined || fee < 0
          ? 'Unknown'
          : `${format(fee)} ${network.value.currencyName}`,
      note: fee && fee > 0 ? fiatOf(fee) : undefined,
    },
  ];
});
/** what may keep you from signing, above everything else */
const warnings = computed<Notice[]>(() => {
  if (!shown.value) return [];
  const { refusal: why, notices } = shown.value;
  return [
    ...(why ? [{ level: 'danger' as const, text: why }] : []),
    ...notices.filter(({ level }) => level !== 'info'),
  ];
});
/** what is good to know, below the coins */
const notes = computed<Notice[]>(() => {
  if (!shown.value || shown.value.refusal) return [];
  const { notices, change, spent } = shown.value;
  const found = notices.filter(({ level }) => level === 'info');
  if (!change || spent + change <= 0 || isDappAccountSigning.value)
    return found;
  return [
    ...found,
    {
      level: 'warning',
      text: `${format(change)} ${network.value.currencyName} goes back to ${network.value.displayAddress(account.value.address)}, the address this transaction spends from. Its public key is out once you sign, so that change sits behind a published key. Afterwards, move it from the ${network.value.name_long} assets view: Move to a fresh address.`,
    },
  ];
});

const approve = async () => {
  if (!canSign.value) return;
  isProcessing.value = true;
  const { psbt, toSign } = shown.value!;
  trackSendEvents(SendEventType.SendAPIApprove, {
    network: network.value.name,
  });
  const { Request, Resolve } = await windowPromise;
  const { autoFinalized } = Request.value.params![1] as SignPSBTOptions;
  const signer = PSBTSigner(account.value, network.value as BitcoinNetwork);
  try {
    for (const i of toSign) {
      await psbt.signInputAsync(i, signer, [Transaction.SIGHASH_ALL]);
      if (autoFinalized) psbt.finalizeInput(i);
    }
    trackSendEvents(SendEventType.SendAPIComplete, {
      network: network.value.name,
    });
    // Fork (WP12): the site holds a signature with this key whether or not it
    // ever broadcasts the transaction (WP4-G counts it)
    await recordExposedKey(
      network.value.displayAddress(account.value.address),
      'psbt',
      Options.value.site,
    );
    Resolve.value({
      result: JSON.stringify(psbt.toHex()),
    });
  } catch (e: any) {
    trackSendEvents(SendEventType.SendAPIComplete, {
      network: network.value.name,
      error: e.error,
    });
    Resolve.value(e);
  }
};
const deny = async () => {
  trackSendEvents(SendEventType.SendAPIDecline, {
    network: network.value.name,
  });
  const { Resolve } = await windowPromise;
  Resolve.value(refusal());
};
</script>

<style lang="less">
@import '@action/styles/theme.less';
@import './styles/verify-transaction.less';
</style>
<style lang="less" scoped>
@import '@action/styles/theme.less';

.provider-verify-transaction__list {
  width: 100%;
  margin: 4px 0 -4px;
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
  color: @secondaryLabel;
}
</style>
