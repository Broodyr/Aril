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
      <!-- DApp Request Header -->
      <div class="provider-verify-transaction__dapp-header">
        <img
          :src="Options.faviconURL"
          class="provider-verify-transaction__dapp-favicon"
        />
        <div class="provider-verify-transaction__dapp-text">
          <span class="provider-verify-transaction__dapp-label"
            >Request from</span
          >
          <h4 class="provider-verify-transaction__dapp-domain">
            {{ Options.site }}
          </h4>
        </div>
        <span v-if="shown" class="provider-verify-transaction__kind">{{
          shown.description.title
        }}</span>
      </div>

      <signing-status
        v-if="!shown"
        :error="loadError"
        loading="Loading transaction..."
        @retry="reload"
      />

      <!-- Main Content -->
      <div v-else class="provider-verify-transaction__main">
        <signing-notices v-if="topNotices.length" :notices="topNotices" />

        <!-- Amount Card -->
        <div
          v-if="shown.description.sends.length"
          class="provider-verify-transaction__amount-card"
        >
          <div class="provider-verify-transaction__amount-label">
            {{ shown.description.sendsLabel }}
          </div>
          <div
            v-for="(sent, index) in shown.description.sends"
            :key="index"
            class="provider-verify-transaction__amount-main"
          >
            <div
              v-if="sent.icon"
              class="provider-verify-transaction__amount-token"
            >
              <img :src="sent.icon" />
            </div>
            <div class="provider-verify-transaction__amount-info">
              <div class="provider-verify-transaction__amount-value">
                {{ sent.value }}
                <span>{{ sent.unit }}</span>
              </div>
              <div class="provider-verify-transaction__amount-fiat">
                {{ fiatOf(sent) }}
              </div>
            </div>
          </div>
        </div>

        <!-- Approval Notice -->
        <div
          v-if="shown.description.allowance"
          class="provider-verify-transaction__approval-notice"
        >
          <div class="provider-verify-transaction__approval-badge">
            <span>Approval</span>
          </div>
          <p>
            <strong>{{ Options.site }}</strong> asks you to
            {{ shown.description.allowance.before }}
            <span class="provider-verify-transaction__approval-amount">{{
              shown.description.allowance.amount
            }}</span>
            {{ shown.description.allowance.after }}
          </p>
        </div>

        <!-- Transaction Flow -->
        <div class="provider-verify-transaction__flow">
          <!-- From -->
          <div class="provider-verify-transaction__flow-card">
            <div class="provider-verify-transaction__flow-indicator from">
              <span>FROM</span>
            </div>
            <div class="provider-verify-transaction__flow-content">
              <img
                :src="identicon"
                class="provider-verify-transaction__flow-avatar"
              />
              <div class="provider-verify-transaction__flow-details">
                <h5>{{ account.name }}</h5>
                <p>{{ $filters.replaceWithEllipsis(account.address, 6, 4) }}</p>
              </div>
              <div class="provider-verify-transaction__flow-balance">
                <span>{{
                  TokenBalance == '~'
                    ? '~'
                    : $filters.formatFloatingPointValue(TokenBalance).value
                }}</span>
                <small>{{ network.currencyName }}</small>
              </div>
            </div>
          </div>

          <!-- Arrow -->
          <div class="provider-verify-transaction__flow-arrow">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M8 3L8 13M8 13L12 9M8 13L4 9"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </div>

          <!-- To -->
          <div class="provider-verify-transaction__flow-card">
            <div class="provider-verify-transaction__flow-indicator to">
              <span>{{ shown.description.target.label }}</span>
            </div>
            <div class="provider-verify-transaction__flow-content">
              <img
                :src="identiconTo"
                class="provider-verify-transaction__flow-avatar"
              />
              <div class="provider-verify-transaction__flow-details full">
                <p class="provider-verify-transaction__flow-address">
                  {{ shown.description.target.address }}
                </p>
              </div>
            </div>
          </div>
        </div>

        <signing-rows :rows="shown.description.rows" />

        <!-- Fee Section -->
        <div class="provider-verify-transaction__fee-card">
          <send-fee-select
            :in-swap="true"
            :selected="selectedFee"
            :fee="fees[selectedFee]"
            @open-popup="toggleSelectFee"
          />
        </div>

        <!-- Data Toggle -->
        <button
          class="provider-verify-transaction__data-btn"
          :class="{ open: isOpenData }"
          @click="toggleData"
        >
          <span>{{ isOpenData ? 'Hide' : 'View' }} transaction data</span>
          <right-chevron :class="{ rotated: isOpenData }" />
        </button>

        <div v-show="isOpenData" class="provider-verify-transaction__data-box">
          <code>{{ shown.description.data }}</code>
        </div>
      </div>

      <transaction-fee-view
        v-if="shown"
        v-model="isOpenSelectFee"
        :fees="fees"
        :selected="selectedFee"
        :is-header="true"
        is-popup
        @gas-type-changed="selectFee"
      />
    </template>

    <template #button-left>
      <base-button
        :title="isUnknown ? 'Close' : 'Decline'"
        :click="isUnknown ? close : deny"
        :no-background="true"
        :disabled="isProcessing || isBusy"
      />
    </template>

    <template #button-right>
      <base-button
        :title="isUnknown ? 'Send the same again' : 'Send'"
        :click="approve"
        :disabled="!canSend"
      />
    </template>
  </common-popup>
</template>

<script setup lang="ts">
import { ref, computed, ComponentPublicInstance, onBeforeMount } from 'vue';
import SignLogo from '@action/icons/common/sign-logo.vue';
import RightChevron from '@action/icons/common/right-chevron.vue';
import BaseButton from '@action/components/base-button/index.vue';
import CommonPopup from '@action/views/common-popup/index.vue';
import SigningNotices from '@action/views/common-popup/signing-notices.vue';
import SigningRows from '@action/views/common-popup/signing-rows.vue';
import SigningStatus from '@action/views/common-popup/signing-status.vue';
import SendFeeSelect from '@/providers/common/ui/send-transaction/send-fee-select.vue';
import TransactionFeeView from '@action/views/transaction-fee/index.vue';
import { getCustomError, toProviderError } from '@/libs/error';
import { WindowPromiseHandler } from '@/libs/window-promise';
import { DEFAULT_EVM_NETWORK, getNetworkByName } from '@/libs/utils/networks';
import { formatWorth } from '@action/utils/filters';
import { worth } from '@/libs/market-data/prices';
import type { Price } from '@/libs/market-data/types';
import { toFeeInfo } from '@/providers/common/libs/fee-info';
import { useDescription } from '@/libs/signing/use-description';
import { Notice } from '@/libs/signing/types';
import { EthereumTransaction, GasCosts } from '../libs/transaction/types';
import Transaction from '@/providers/ethereum/libs/transaction';
import Web3Eth from 'web3-eth';
import { EvmNetwork } from '../types/evm-network';
import { getPrice } from '../libs/transaction/decoder';
import {
  describeTransaction,
  SentAmount,
  TransactionDescription,
} from '../libs/transaction/describe';
import {
  FRESH_FOR,
  PreparedTransaction,
  stillStands,
} from '../libs/transaction/prepared';
import { lookUpToken } from '../libs/transaction/token-info';
import { ProviderRequestOptions } from '@/types/provider';
import { InternalOnMessageResponse } from '@/types/messenger';
import { GasFeeType, GasPriceTypes } from '@/providers/common/types';
import { defaultGasCostVals } from '@/providers/common/libs/default-vals';
import { EnkryptAccount } from '@enkryptcom/types';
import { TransactionSigner } from './libs/signer';
import { isSelfSend } from '../libs/activity-handlers/is-self-send';
import { Activity, ActivityType } from '@/types/activity';
import { generateAddress, bigIntToBytes } from '@ethereumjs/util';
import { bigIntToHex, fromBase, bufferToHex } from '@enkryptcom/utils';
import { broadcastEvm } from '../libs/broadcast';
import { useDelivery } from '@/providers/common/ui/verify-transaction/use-delivery';
import { trackSendEvents } from '@/libs/metrics';
import { SendEventType } from '@/libs/metrics/types';

/** What is on screen, and the very transactions it was read from. */
interface Shown {
  prepared: PreparedTransaction;
  description: TransactionDescription;
}

const isProcessing = ref(false);
const { isUnknown, isBusy, unknownText, start, again } = useDelivery();
/** what the site gets if the user leaves it at that */
let unknownAnswer: InternalOnMessageResponse | undefined;
const isOpenSelectFee = ref(false);
const providerVerifyTransactionScrollRef = ref<ComponentPublicInstance>();
const isOpenData = ref(false);
const TokenBalance = ref<string>('~');
const nativePrice = ref<Price>();
const tokenPrice = ref<Price>();
const feeNotice = ref('');
const network = ref<EvmNetwork>(DEFAULT_EVM_NETWORK);
const account = ref<EnkryptAccount>({
  name: '',
  address: '',
} as EnkryptAccount);
const identicon = ref<string>('');
const windowPromise = WindowPromiseHandler(3);
const Options = ref<ProviderRequestOptions>({
  origin: '',
  site: '',
  faviconURL: '',
  title: '',
  url: '',
  tabId: 0,
});
const selectedFee = ref<keyof GasCosts>(GasPriceTypes.REGULAR);

defineExpose({ providerVerifyTransactionScrollRef });

const getRequest = async () =>
  (await windowPromise).Request.value.params![0] as EthereumTransaction;

const prepare = async (): Promise<PreparedTransaction> =>
  new Transaction(
    { ...(await getRequest()) },
    new Web3Eth(network.value.node),
  ).prepareTiers();

const describe = async (prepared: PreparedTransaction): Promise<Shown> => ({
  prepared,
  // the tiers only differ in their fee
  description: await describeTransaction(
    prepared.tiers[GasPriceTypes.REGULAR].transaction,
    {
      network: network.value,
      from: account.value.address,
      lookUpToken: contract =>
        lookUpToken(network.value as EvmNetwork, contract),
      nextNonce: prepared.nextNonce,
      isNonceFromSite: (await getRequest()).nonce !== undefined,
    },
  ),
});

const {
  description: shown,
  loadError,
  reload,
  show,
  fail,
  refusal,
} = useDescription<Shown>(async () => {
  const { Request, options } = await windowPromise;
  Options.value = options;
  network.value = (await getNetworkByName(
    Request.value.params![2],
  )) as EvmNetwork;
  account.value = Request.value.params![1] as EnkryptAccount;
  identicon.value = network.value.identicon(account.value.address);
  loadBalance();
  const loaded = await describe(await prepare());
  isOpenData.value = loaded.description.isDataOpen;
  loadPrices(loaded.description);
  return loaded;
});
onBeforeMount(reload);

// Nice to have: neither is waited for, and both can fail.
const loadBalance = async () => {
  try {
    const api = await network.value.api();
    const balance = await api.getBalance(account.value.address);
    TokenBalance.value = fromBase(balance, network.value.decimals);
  } catch (e) {
    console.error(e);
  }
};
const loadPrices = ({ token }: TransactionDescription) => {
  const net = network.value as EvmNetwork;
  getPrice(net).then(price => (nativePrice.value = price));
  if (token)
    getPrice(net, token.contract).then(price => (tokenPrice.value = price));
};

const identiconTo = computed(() =>
  network.value.identicon(
    shown.value?.description.target.address.toLowerCase() ?? '',
  ),
);
const topNotices = computed<Notice[]>(() => {
  if (!shown.value) return [];
  const { notices, refusal: why } = shown.value.description;
  return [
    ...(unknownText.value
      ? [{ level: 'warning' as const, text: unknownText.value }]
      : []),
    ...(why ? [{ level: 'danger' as const, text: why }] : []),
    ...(feeNotice.value
      ? [{ level: 'warning' as const, text: feeNotice.value }]
      : []),
    ...notices,
  ];
});
const canSend = computed(
  () =>
    !!shown.value &&
    !shown.value.description.refusal &&
    !isProcessing.value &&
    !isBusy.value,
);

const fiatOf = ({ base, token }: SentAmount): string => {
  const price = token ? tokenPrice.value : nativePrice.value;
  const decimals = token ? token.decimals : network.value.decimals;
  if (decimals === undefined) return formatWorth(null);
  return formatWorth(worth(fromBase(base.toString(), decimals), price));
};
const fees = computed<GasFeeType>(() => {
  if (!shown.value) return defaultGasCostVals;
  const { tiers } = shown.value.prepared;
  const read = (type: keyof GasCosts) =>
    toFeeInfo(
      fromBase(tiers[type].fee.toString(), network.value.decimals),
      network.value.currencyName,
      nativePrice.value,
    );
  return {
    [GasPriceTypes.ECONOMY]: read(GasPriceTypes.ECONOMY),
    [GasPriceTypes.REGULAR]: read(GasPriceTypes.REGULAR),
    [GasPriceTypes.FAST]: read(GasPriceTypes.FAST),
    [GasPriceTypes.FASTEST]: read(GasPriceTypes.FASTEST),
  };
});

/**
 * Whether what is on screen can still be signed as it is. After a while the
 * network is asked again; if the transaction wouldn't do any more, the new one
 * goes on screen instead and waits for another Send.
 */
const isCurrent = async (
  { prepared }: Shown,
  type: keyof GasCosts,
): Promise<boolean> => {
  if (Date.now() - prepared.preparedAt < FRESH_FOR) return true;
  const now = await prepare();
  if (stillStands(prepared, type, now)) return true;
  show(await describe(now));
  feeNotice.value =
    'The network has moved on since this was shown, so the fee is a new one. Check it, then press Send again.';
  // the second half of a double click must not land on the new one
  await new Promise(resolve => setTimeout(resolve, 1000));
  return false;
};

const approve = async () => {
  if (!canSend.value) return;
  if (isUnknown.value) return again();
  const approved = shown.value!;
  const type = selectedFee.value;
  isProcessing.value = true;
  feeNotice.value = '';
  try {
    if (!(await isCurrent(approved, type))) {
      isProcessing.value = false;
      return;
    }
  } catch (e) {
    fail(e);
    isProcessing.value = false;
    return;
  }
  trackSendEvents(SendEventType.SendAPIApprove, {
    network: network.value.name,
  });
  const { Resolve, IfClosed } = await windowPromise;
  const { transaction } = approved.prepared.tiers[type];
  try {
    const signed = await TransactionSigner({
      account: account.value,
      network: network.value,
      payload: transaction,
    });
    const rawTx = bufferToHex(signed.serialize());
    const { sends, token } = approved.description;
    const [sent] = sends;
    const listed = sent ? sent.token : token;
    if (
      signed.getSenderAddress().toString().toLowerCase() !==
      account.value.address.toLowerCase()
    )
      throw new Error("The signature isn't this account's");
    const txActivity: Omit<Activity, 'transactionHash' | 'status'> = {
      from: account.value.address,
      to: signed.to
        ? signed.to.toString()
        : bufferToHex(
            generateAddress(
              signed.getSenderAddress().toBytes(),
              bigIntToBytes(signed.nonce),
            ),
          ),
      // Fork: a send to yourself reads "Moving to yourself".
      isIncoming: false,
      isSelfTransfer: isSelfSend(
        account.value.address,
        signed.to?.toString(),
        account.value.address,
      ),
      network: network.value.name,
      timestamp: new Date().getTime(),
      token: listed
        ? {
            decimals: listed.decimals ?? 0,
            icon: listed.icon ?? network.value.icon,
            name: listed.name,
            symbol: listed.symbol || 'UNKNWN',
            price: tokenPrice.value,
          }
        : {
            decimals: network.value.decimals,
            icon: network.value.icon,
            name: network.value.currencyName,
            symbol: network.value.currencyName,
            price: nativePrice.value,
          },
      type: ActivityType.transaction,
      value: bigIntToHex(sent?.base ?? 0n),
    };
    const hash = bufferToHex(signed.hash());
    const answer = { result: JSON.stringify(hash) };
    await start(
      {
        hash,
        broadcast: mayBeOut => {
          IfClosed(answer);
          return broadcastEvm(network.value, rawTx, hash, mayBeOut);
        },
      },
      {
        ...txActivity,
        nonce: bigIntToHex(transaction.nonce),
        // Fork: so Speed up and Cancel can rebuild it.
        signedTx: rawTx,
      },
      { address: txActivity.from, network: network.value.name },
      outcome => {
        if (outcome.kind === 'accepted') {
          trackSendEvents(SendEventType.SendAPIComplete, {
            network: network.value.name,
          });
          Resolve.value(answer);
          return;
        }
        trackSendEvents(SendEventType.SendAPIFailed, {
          network: network.value.name,
          error: outcome.reason,
        });
        if (outcome.kind === 'refused')
          Resolve.value({
            error: toProviderError(
              outcome.error ?? getCustomError(outcome.reason),
            ),
          });
        // it stays open: the site hears of it when the user is done here
        else onUnknown(answer);
      },
    );
    isProcessing.value = false;
  } catch (err: any) {
    trackSendEvents(SendEventType.SendAPIFailed, {
      network: network.value.name,
      error: err?.error,
    });
    Resolve.value(err);
  }
};
const onUnknown = (answer: InternalOnMessageResponse) => {
  unknownAnswer = answer;
  document
    .querySelector('.provider-verify-transaction__main')
    ?.scrollIntoView?.();
};
/** Fork: the site gets the transaction's hash, to follow it. Told of an error
 * it might ask for a second payment. */
const close = async () => {
  const { Resolve } = await windowPromise;
  Resolve.value(unknownAnswer!);
};
const deny = async () => {
  trackSendEvents(SendEventType.SendAPIDecline, {
    network: network.value.name,
  });
  const { Resolve } = await windowPromise;
  Resolve.value(refusal());
};

const toggleSelectFee = () => {
  if (!isProcessing.value && !isUnknown.value)
    isOpenSelectFee.value = !isOpenSelectFee.value;
};
const selectFee = (type: GasPriceTypes) => {
  selectedFee.value = type as keyof GasCosts;
  isOpenSelectFee.value = false;
};
const toggleData = () => {
  isOpenData.value = !isOpenData.value;
};
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.provider-verify-transaction {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;

  // Main Content
  &__main {
    width: 100%;
    animation: fadeIn 0.3s ease;
  }

  @keyframes fadeIn {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  // DApp Header
  &__dapp-header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
    background: linear-gradient(
      135deg,
      rgba(117, 89, 209, 0.08) 0%,
      rgba(117, 89, 209, 0.03) 100%
    );
    border-radius: 10px;
    width: 100%;
    box-sizing: border-box;
    margin-bottom: 16px;
  }

  &__dapp-favicon {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  }

  &__dapp-text {
    flex: 1;
  }

  &__dapp-label {
    font-size: 11px;
    color: @secondaryLabel;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  &__dapp-domain {
    font-size: 14px;
    font-weight: 600;
    color: @primaryLabel;
    margin: 0;
    // whole, since the end is what tells sites apart
    overflow-wrap: anywhere;
  }

  &__kind {
    flex-shrink: 0;
    max-width: 45%;
    padding: 3px 8px;
    border-radius: 6px;
    background: @primaryBg;
    border: 1px solid @gray02;
    font-size: 12px;
    line-height: 16px;
    font-weight: 500;
    color: @primaryLabel;
    text-align: center;
  }

  // Amount Card
  &__amount-card {
    width: 100%;
    background: linear-gradient(135deg, #7c3aed 0%, #6366f1 50%, #8b5cf6 100%);
    border-radius: 16px;
    padding: 16px;
    margin-bottom: 14px;
    box-sizing: border-box;
    box-shadow: 0 4px 20px rgba(124, 58, 237, 0.25);
  }

  &__amount-label {
    font-size: 11px;
    font-weight: 500;
    color: rgba(255, 255, 255, 0.7);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin-bottom: 10px;
  }

  &__amount-main {
    display: flex;
    align-items: center;
    gap: 12px;

    & + & {
      margin-top: 12px;
    }
  }

  &__amount-token {
    width: 48px;
    height: 48px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.15);
    padding: 4px;
    box-sizing: border-box;
    flex-shrink: 0;

    img {
      width: 100%;
      height: 100%;
      border-radius: 50%;
    }
  }

  &__amount-info {
    flex: 1;
    min-width: 0;
  }

  &__amount-value {
    font-size: 24px;
    font-weight: 700;
    color: white;
    line-height: 1.2;
    overflow-wrap: anywhere;
    display: flex;
    align-items: baseline;
    gap: 6px;
    flex-wrap: wrap;

    span {
      font-size: 14px;
      font-weight: 600;
      opacity: 0.85;
    }
  }

  &__amount-fiat {
    font-size: 13px;
    color: rgba(255, 255, 255, 0.75);
    margin-top: 2px;
  }

  // Approval Hero
  &__approval-notice {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 14px;
    background: rgba(245, 158, 11, 0.06);
    border: 1px solid rgba(245, 158, 11, 0.15);
    border-radius: 10px;
    margin-bottom: 14px;
    box-sizing: border-box;

    p {
      font-size: 13px;
      line-height: 1.4;
      color: @primaryLabel;
      margin: 0;
      flex: 1;

      strong {
        font-weight: 600;
      }
    }
  }

  &__approval-badge {
    display: inline-flex;
    align-items: center;
    padding: 4px 8px;
    background: linear-gradient(135deg, #f59e0b 0%, #fbbf24 100%);
    border-radius: 6px;
    flex-shrink: 0;

    span {
      font-size: 10px;
      font-weight: 700;
      color: @black;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
  }

  &__approval-amount {
    font-weight: 600;
    color: @warningText;
  }

  // Transaction Flow
  &__flow {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 0;
  }

  &__flow-card {
    background: @primaryBg;
    border: 1px solid @gray01;
    border-radius: 12px;
    padding: 12px;
    position: relative;
    transition: all 0.2s ease;

    &:hover {
      border-color: @gray02;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
    }
  }

  &__flow-indicator {
    position: absolute;
    top: -8px;
    left: 12px;
    padding: 2px 8px;
    border-radius: 4px;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.05em;

    &.from {
      background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%);
      color: white;
    }

    &.to {
      background: linear-gradient(135deg, #10b981 0%, #34d399 100%);
      color: white;
    }
  }

  &__flow-content {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 4px;
  }

  &__flow-avatar {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  &__flow-details {
    flex: 1;
    min-width: 0;

    h5 {
      font-size: 14px;
      font-weight: 600;
      color: @primaryLabel;
      margin: 0;
    }

    p {
      font-size: 12px;
      color: @secondaryLabel;
      margin: 0;
    }

    &.full {
      flex: 1;
    }
  }

  &__flow-address {
    font-family: 'Roboto Mono', monospace;
    font-size: 11px !important;
    word-break: break-all;
    line-height: 1.4;
  }

  &__flow-balance {
    text-align: right;

    span {
      display: block;
      font-size: 14px;
      font-weight: 600;
      color: @primaryLabel;
    }

    small {
      font-size: 10px;
      color: @secondaryLabel;
      text-transform: uppercase;
    }
  }

  &__flow-arrow {
    display: flex;
    justify-content: center;
    padding: 6px 0;
    color: @gray02;
  }

  // Fee Card
  &__fee-card {
    width: 100%;
    margin-top: 12px;

    .send-fee-select {
      background: @primaryBg;
      border: 1px solid @gray01;
      border-radius: 10px;
      padding: 10px 12px;
      height: auto;
      transition: all 0.2s ease;

      &:hover {
        border-color: @primary;
        box-shadow: 0 0 0 3px rgba(117, 89, 209, 0.08);
      }
    }
  }

  // Data Button
  &__data-btn {
    width: 100%;
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 6px;
    background: none;
    border: none;
    padding: 10px 0 4px;
    cursor: pointer;
    color: @secondaryLabel;
    font-size: 12px;
    font-weight: 500;
    transition: color 0.2s ease;

    &:hover {
      color: @primary;
    }

    svg {
      width: 10px;
      height: 10px;
      transition: transform 0.2s ease;

      &.rotated {
        transform: rotate(90deg);
      }
    }
  }

  &__data-box {
    width: 100%;
    background: @lightBg;
    border-radius: 8px;
    padding: 10px;
    margin-top: 6px;
    max-height: 140px;
    overflow-y: auto;
    box-sizing: border-box;

    code {
      font-family: 'Roboto Mono', monospace;
      font-size: 10px;
      color: @secondaryLabel;
      word-break: break-all;
      line-height: 1.4;
    }
  }
}

.common-popup {
  padding: 0 !important;

  &__header {
    padding: 12px 20px !important;
    display: flex !important;
    flex-direction: row !important;
    align-items: center !important;
    justify-content: space-between !important;
    width: 100% !important;
    box-sizing: border-box !important;
  }

  &__content {
    max-width: 100% !important;
  }

  &__logo {
    width: 70px !important;
    height: auto !important;
  }

  &__network {
    position: static !important;
    display: flex !important;
    align-items: center !important;
    padding: 6px 10px !important;
    background: @lightBg !important;
    border-radius: 20px !important;

    img {
      width: 16px !important;
      height: 16px !important;
      margin-right: 6px !important;
    }

    p {
      font-size: 11px !important;
      line-height: 14px !important;
      font-weight: 600 !important;
      color: @primaryLabel !important;
    }
  }

  &__buttons {
    padding: 12px 20px !important;
    gap: 12px !important;
    background: @primaryBg !important;
    border-top: 1px solid @gray01 !important;

    &-cancel,
    &-send {
      width: auto !important;
      flex: 1 !important;
    }

    .button {
      height: 44px !important;
      line-height: 44px !important;
      border-radius: 12px !important;
      font-size: 14px !important;
      font-weight: 600 !important;
    }
  }
}

// Transaction Fee Popup Fixes
.popup {
  position: fixed !important;
  top: 0 !important;
  left: 0 !important;
  right: 0 !important;
  bottom: 0 !important;
  width: 100% !important;
  height: 100% !important;
  max-height: 600px !important;
  overflow: hidden !important;
  padding: 0 !important;
  box-sizing: border-box !important;
  display: none !important;

  &.show {
    display: flex !important;
    align-items: flex-end !important;
  }
}

.transaction-fee {
  &__wrap {
    max-height: 480px !important;
    overflow-y: auto !important;
  }

  &__as-popup {
    width: 100% !important;
    max-width: 100% !important;
    left: 0 !important;
    right: 0 !important;
    bottom: 0 !important;
    max-height: 520px !important;
    border-radius: 16px 16px 0 0 !important;
    margin: 0 !important;
    box-sizing: border-box !important;
  }

  &__header {
    h3 {
      font-size: 18px !important;
      line-height: 24px !important;
    }
  }

  &__info {
    padding: 0 16px !important;

    &-amount {
      &-fiat {
        font-size: 18px !important;
        line-height: 24px !important;
      }

      &-crypto {
        font-size: 14px !important;
        line-height: 20px !important;
      }
    }

    &-text {
      font-size: 12px !important;
      line-height: 18px !important;
    }

    &-time {
      span {
        font-size: 14px !important;
        line-height: 20px !important;
      }
    }
  }
}

.transaction-fee-item {
  padding: 12px 16px !important;

  &__type {
    h5 {
      font-size: 14px !important;
      line-height: 20px !important;
    }

    p {
      font-size: 12px !important;
      line-height: 16px !important;
    }
  }

  &__amount {
    font-size: 12px !important;
  }
}
</style>
