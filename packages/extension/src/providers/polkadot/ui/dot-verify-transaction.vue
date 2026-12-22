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
          <img :src="network.identicon(account.address)" />
          <div class="provider-verify-transaction__account-info">
            <h4>{{ account.name }}</h4>
            <div>
              <p v-if="shown?.balance !== undefined">
                {{ format(shown.balance) }}
                <span> {{ network.currencyName }} </span>
              </p>
              <p v-else>~</p>
              <p>
                {{
                  $filters.replaceWithEllipsis(
                    account.address
                      ? network.displayAddress(account.address)
                      : '',
                    4,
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
          <img :src="network.icon" />
          <div class="provider-verify-transaction__info-info">
            <h4>{{ network.name_long }}</h4>
            <p>{{ Options.url }}</p>
          </div>
        </div>
      </div>

      <signing-status
        v-if="!shown"
        :error="loadError"
        loading="Reading the transaction..."
        @retry="reload"
      />
      <template v-else>
        <signing-notices :notices="shown.notices" />
        <div
          v-for="(transfer, index) in shown.transfers"
          :key="index"
          class="provider-verify-transaction__block"
        >
          <div class="provider-verify-transaction__amount">
            <img :src="network.icon" />
            <div class="provider-verify-transaction__amount-info">
              <h4 class="amount">
                {{ transfer.amount }} <span>{{ transfer.symbol }}</span>
              </h4>
              <p v-if="transfer.note">{{ transfer.note }}</p>
              <p class="to">
                To {{ names[transfer.to] ? `${names[transfer.to]}, ` : ''
                }}{{ transfer.to }}
              </p>
            </div>
          </div>
        </div>
        <send-alert
          v-if="shortage"
          style="margin: 0 0 8px"
          :alert-type="AlertType.ERROR"
          :message="shortage"
        />
        <signing-rows :rows="shown.rows" />
        <signing-rows :rows="feeRows" />

        <div class="provider-verify-transaction__data">
          <a
            class="provider-verify-transaction__data-link"
            :class="{ open: isOpenData }"
            @click="toggleData"
            ><span>{{ isOpenData ? 'Hide' : 'Show' }} data</span>
            <right-chevron
          /></a>
          <signing-rows v-if="isOpenData" :rows="shown.details" />
        </div>
      </template>
    </template>

    <template #button-left>
      <base-button
        title="Decline"
        :click="deny"
        :no-background="true"
        :disabled="isSigning"
      />
    </template>

    <template #button-right>
      <base-button
        title="Sign"
        :click="approve"
        :disabled="!shown || isSigning"
      />
    </template>
  </common-popup>
</template>

<script setup lang="ts">
import { computed, onBeforeMount, ref } from 'vue';
import SignLogo from '@action/icons/common/sign-logo.vue';
import CommonPopup from '@action/views/common-popup/index.vue';
import SigningNotices from '@action/views/common-popup/signing-notices.vue';
import SigningRows from '@action/views/common-popup/signing-rows.vue';
import SigningStatus from '@action/views/common-popup/signing-status.vue';
import RightChevron from '@action/icons/common/right-chevron.vue';
import BaseButton from '@action/components/base-button/index.vue';
import SendAlert from './send-transaction/components/send-alert.vue';
import { formatFloatingPointValue } from '@action/utils/filters';
import { AlertType } from './types';
import { WindowPromiseHandler } from '@/libs/window-promise';
import { DetailRow } from '@/libs/signing/types';
import { useDescription } from '@/libs/signing/use-description';
import { SignerPayloadJSON } from '@polkadot/types/types';
import { SubstrateNetwork } from '../types/substrate-network';
import { ProviderRequestOptions } from '@/types/provider';
import { EnkryptAccount } from '@enkryptcom/types';
import { TransactionSigner } from './libs/signer';
import { Activity, ActivityStatus, ActivityType } from '@/types/activity';
import { ApiPromise } from '@polkadot/api';
import { u8aToHex } from '@polkadot/util';
import { fromBase, polkadotEncodeAddress } from '@enkryptcom/utils';
import ActivityState from '@/libs/activity-state';
import PublicKeyRing from '@/libs/keyring/public-keyring';
import Polkadot from '@/providers/polkadot/networks/polkadot';
import { findChain } from '../libs/built-in-chains';
import { describePayload, PayloadDescription } from '../libs/describe-payload';
import { trackNetwork, trackSendEvents } from '@/libs/metrics';
import { NetworkChangeEvents, SendEventType } from '@/libs/metrics/types';

const windowPromise = WindowPromiseHandler(2);

const providerVerifyTransactionScrollRef = ref(null);
const isOpenData = ref(false);
const network = ref<SubstrateNetwork>(Polkadot);
const account = ref({ name: '', address: '' } as EnkryptAccount);
/** the wallet's names for the recipients that are its own accounts */
const names = ref<Record<string, string>>({});
const Options = ref<ProviderRequestOptions>({
  origin: '',
  site: '',
  faviconURL: '',
  title: '',
  url: '',
  tabId: 0,
});
const isSigning = ref(false);
defineExpose({ providerVerifyTransactionScrollRef });

const getPayload = async () =>
  (await windowPromise).Request.value.params![0] as SignerPayloadJSON;
const getApi = async () => (await network.value.api()).api as ApiPromise;

const {
  description: shown,
  loadError,
  reload,
  refusal,
} = useDescription<PayloadDescription>(async () => {
  const { Request, options } = await windowPromise;
  Options.value = options;
  const payload = await getPayload();
  const chain = findChain(payload.genesisHash);
  if (!chain) throw new Error('The wallet has no such chain');
  network.value = chain;
  trackNetwork(NetworkChangeEvents.NetworkChangeAPI, {
    provider: chain.provider,
    network: chain.name,
  });
  account.value = Request.value.params![1] as EnkryptAccount;
  const described = await describePayload(payload, {
    api: await getApi(),
    network: chain,
  });
  isOpenData.value = described.isUnknown;
  loadNames(described);
  return described;
});
onBeforeMount(reload);

const loadNames = ({ transfers }: PayloadDescription) => {
  const keyring = new PublicKeyRing();
  transfers.forEach(({ to }) =>
    keyring
      .getAccount(polkadotEncodeAddress(to))
      .then(({ name }) => (names.value = { ...names.value, [to]: name }))
      // not one of the wallet's
      .catch(() => null),
  );
};

const format = (amount: bigint) =>
  formatFloatingPointValue(fromBase(amount.toString(), network.value.decimals))
    .value;
const feeRows = computed<DetailRow[]>(() => {
  if (!shown.value) return [];
  const { fee, tip } = shown.value;
  const { currencyName } = network.value;
  return [
    {
      label: 'Network fee',
      value:
        fee === undefined
          ? "Couldn't be estimated"
          : `${format(fee + tip)} ${currencyName}`,
      note: tip && fee !== undefined ? 'Tip included' : undefined,
    },
    ...(tip
      ? [
          {
            label: 'Tip (set by the site)',
            value: `${format(tip)} ${currencyName}`,
          },
        ]
      : []),
  ];
});
const shortage = computed(() => {
  if (!shown.value) return '';
  const { balance, fee, tip, spends } = shown.value;
  if (balance === undefined || fee === undefined) return '';
  // Native transfers spend their amount too; other calls only the fee.
  const missing = spends + fee + tip - balance;
  if (missing <= 0n) return '';
  const { currencyName } = network.value;
  const purpose = spends
    ? 'this transfer and its network fee'
    : 'the network fee';
  return `Not enough ${currencyName} for ${purpose}: ${format(missing)} ${currencyName} short.`;
});

const toggleData = () => {
  isOpenData.value = !isOpenData.value;
};

const approve = async () => {
  if (!shown.value || isSigning.value) return;
  isSigning.value = true;
  const { payload } = shown.value;
  const { name } = network.value;
  const { Resolve } = await windowPromise;
  trackSendEvents(SendEventType.SendAPIApprove, { network: name });
  try {
    const res = await TransactionSigner({
      account: account.value,
      network: network.value,
      payload: payload as any,
    });
    if (res.error) throw res;
    await saveActivity(JSON.parse(res.result as string)).catch(console.error);
    trackSendEvents(SendEventType.SendAPIComplete, { network: name });
    Resolve.value(res);
  } catch (e: any) {
    trackSendEvents(SendEventType.SendAPIFailed, {
      network: name,
      error: e?.error,
    });
    Resolve.value(e);
  }
};
const saveActivity = async (signature: `0x${string}`) => {
  const payload = await getPayload();
  const signed = (await getApi())
    .createType('Extrinsic', payload, { version: payload.version })
    .addSignature(account.value.address, signature, payload);
  const address = network.value.displayAddress(account.value.address);
  const activity: Activity = {
    from: address,
    to: address,
    isIncoming: false,
    network: network.value.name,
    status: ActivityStatus.pending,
    timestamp: new Date().getTime(),
    token: {
      decimals: network.value.decimals,
      icon: network.value.icon,
      name: network.value.name,
      symbol: network.value.currencyName,
      price: null,
    },
    type: ActivityType.transaction,
    value: '0x0',
    transactionHash: u8aToHex(signed.hash),
  };
  await new ActivityState().addActivities([activity], {
    address,
    network: network.value.name,
  });
};
const deny = async () => {
  trackSendEvents(SendEventType.SendAPIDecline, {
    network: network.value.name,
  });
  const { Resolve } = await windowPromise;
  Resolve.value(refusal());
};
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';
@import '@/providers/ethereum/ui/styles/common-popup.less';
@import './styles/verify-transaction.less';

.amount,
.to {
  overflow-wrap: anywhere;
}
</style>
