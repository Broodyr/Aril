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
      <signing-notices
        v-if="unknownText"
        :notices="[{ level: 'warning', text: unknownText }]"
      />
      <div class="provider-verify-transaction__block">
        <div class="provider-verify-transaction__account">
          <img :src="identicon" />
          <div class="provider-verify-transaction__account-info">
            <h4>{{ account.name }}</h4>
            <div>
              <p>
                {{
                  TokenBalance == '~'
                    ? '~'
                    : $filters.formatFloatingPointValue(TokenBalance).value
                }}
                <span>{{ network.currencyName }}</span>
              </p>
              <p>
                {{
                  $filters.replaceWithEllipsis(
                    network.displayAddress(account.address),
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
          <img :src="Options.faviconURL || network.icon" />
          <div class="provider-verify-transaction__info-info">
            <h4>{{ Options.site }}</h4>
          </div>
        </div>
        <template v-if="shown?.changes">
          <div
            v-for="item in shown.changes"
            :key="item.mint ?? item.symbol"
            class="provider-verify-transaction__amount"
          >
            <img v-if="iconOf(item)" :src="iconOf(item)" />
            <div class="provider-verify-transaction__amount-info">
              <h4 :class="{ 'make-me-red': item.change < 0n }">
                {{ item.change < 0n ? '-' : '+' }}{{ item.amount }}
                <span>{{ item.symbol }}</span>
              </h4>
              <p :class="{ 'make-me-red': item.change < 0n }">
                {{ fiatOf(item) }}
              </p>
              <p v-if="item.mint" class="mint">
                {{ item.name }}: {{ item.mint }}
              </p>
            </div>
          </div>
          <p v-if="!shown.changes.length" class="no-changes">
            Your SOL, tokens and stake don't change.
          </p>
        </template>
      </div>

      <signing-status
        v-if="!shown"
        :error="loadError"
        loading="Working out what this transaction does..."
        @retry="reload"
      />
      <template v-else>
        <signing-notices :notices="notices" />
        <div v-if="!shown.changes" class="unknown">
          <label>
            <input v-model="isAccepted" type="checkbox" />
            Sign it anyway, without knowing what it does
          </label>
          <button type="button" @click="retry">Try again</button>
        </div>
        <signing-rows :rows="shown.rows" />
        <signing-rows :rows="feeRows" />

        <button
          type="button"
          class="data-toggle"
          @click="isDataOpen = !isDataOpen"
        >
          {{ isDataOpen ? 'Hide' : 'View' }} transaction data
        </button>
        <signing-rows v-if="isDataOpen" :rows="shown.instructions" />
      </template>
    </template>

    <template #button-left>
      <base-button
        :title="isUnknown ? 'Close' : 'Decline'"
        :click="isUnknown ? leaveIt : deny"
        :no-background="true"
        :disabled="isProcessing || isBusy"
      />
    </template>

    <template #button-right>
      <base-button
        :title="isUnknown ? 'Send the same again' : 'Send'"
        :click="approve"
        :disabled="!canSign"
      />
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
import { formatFloatingPointValue, formatWorth } from '@action/utils/filters';
import { worth } from '@/libs/market-data/prices';
import type { Price } from '@/libs/market-data/types';
import { toProviderError } from '@/libs/error';
import { WindowPromiseHandler } from '@/libs/window-promise';
import { DetailRow, Notice } from '@/libs/signing/types';
import { useDescription } from '@/libs/signing/use-description';
import {
  DEFAULT_SOLANA_NETWORK,
  getNetworkByName,
} from '@/libs/utils/networks';
import { ProviderRequestOptions } from '@/types/provider';
import { InternalOnMessageResponse } from '@/types/messenger';
import MarketData from '@/libs/market-data';
import { EnkryptAccount } from '@enkryptcom/types';
import { Activity, ActivityStatus, ActivityType } from '@/types/activity';
import ActivityState from '@/libs/activity-state';
import { fromBase, bufferToHex, hexToBuffer } from '@enkryptcom/utils';
import { trackSendEvents } from '@/libs/metrics';
import { SendEventType } from '@/libs/metrics/types';
import { SolanaNetwork } from '../types/sol-network';
import SolanaAPI from '@/providers/solana/libs/api';
import {
  PublicKey,
  SendOptions,
  VersionedTransaction,
  Transaction as LegacyTransaction,
  ComputeBudgetProgram,
} from '@solana/web3.js';
import { SolSignTransactionRequest } from './types';
import bs58 from 'bs58';
import {
  BalanceChange,
  describeTransaction,
  SolanaDescription,
} from '../libs/describe-transaction';
import { broadcastSolana, getLastValidHeight } from '../libs/broadcast';
import { useDelivery } from '@/providers/common/ui/verify-transaction/use-delivery';
import { TransactionSigner } from './libs/signer';
import getPrioritizationFees from './libs/get-priority-fees';

type SolanaTransaction = VersionedTransaction | LegacyTransaction;
interface Shown extends SolanaDescription {
  /** carries the signatures; `message` is what it was described from */
  transaction: SolanaTransaction;
}

const isProcessing = ref(false);
const { isUnknown, isBusy, unknownText, start, again } = useDelivery();
/** Fork: the site gets the transaction's ID, to follow it. Told of an error it
 * might ask for a second payment. */
let leaveIt = () => {};
const providerVerifyTransactionScrollRef = ref<ComponentPublicInstance>();
const TokenBalance = ref<string>('~');
/** USD per token, by mint; SOL's under '' */
const prices = ref<Record<string, Price>>({});
const isAccepted = ref(false);
const isDataOpen = ref(false);
const network = ref<SolanaNetwork>(DEFAULT_SOLANA_NETWORK);
const account = ref<EnkryptAccount>({
  name: '',
  address: '',
} as EnkryptAccount);
const identicon = ref<string>('');
const windowPromise = WindowPromiseHandler(5);
const Options = ref<ProviderRequestOptions>({
  origin: '',
  site: '',
  faviconURL: '',
  title: '',
  url: '',
  tabId: 0,
});
defineExpose({ providerVerifyTransactionScrollRef });

const getApi = async () => (await network.value.api()).api as SolanaAPI;

/** The transaction with everything the wallet adds to it already in it. */
const readTransaction = async (hex: string): Promise<SolanaTransaction> => {
  const { web3 } = await getApi();
  const versioned = VersionedTransaction.deserialize(hexToBuffer(hex));
  if (versioned.version !== 'legacy') {
    if (!versioned.message.recentBlockhash)
      versioned.message.recentBlockhash = (
        await web3.getLatestBlockhash()
      ).blockhash;
    return versioned;
  }
  const tx = LegacyTransaction.from(hexToBuffer(hex));
  const hasPriorityFee = tx.instructions.some(({ programId }) =>
    programId.equals(ComputeBudgetProgram.programId),
  );
  // Fork: adding an instruction would void signatures already on it.
  const isSigned = tx.signatures.some(s => !!s.signature);
  if (!hasPriorityFee && !isSigned) {
    const { high } = await getPrioritizationFees(
      network.value as SolanaNetwork,
    );
    if (high)
      tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: high }));
  }
  if (!tx.recentBlockhash)
    tx.recentBlockhash = (await web3.getLatestBlockhash()).blockhash;
  return tx;
};

const {
  description: shown,
  loadError,
  reload,
  refusal,
} = useDescription<Shown>(async () => {
  const { Request, options } = await windowPromise;
  Options.value = options;
  const [, request, , signer, networkName] = Request.value.params!;
  network.value = (await getNetworkByName(networkName)) as SolanaNetwork;
  account.value = signer as EnkryptAccount;
  identicon.value = network.value.identicon(
    network.value.displayAddress(account.value.address),
  );
  loadBalance();
  const { hex } = JSON.parse(request) as SolSignTransactionRequest;
  const transaction = await readTransaction(hex);
  const api = await getApi();
  const described = await describeTransaction(
    transaction instanceof VersionedTransaction
      ? transaction.message.serialize()
      : transaction.serializeMessage(),
    {
      connection: api.web3,
      account: new PublicKey(hexToBuffer(account.value.address)),
      getTokenInfo: mint => api.getTokenInfo(mint),
    },
  );
  isDataOpen.value = !described.changes;
  loadPrices(described.changes ?? []);
  return { ...described, transaction };
});
onBeforeMount(reload);
const retry = () => {
  isAccepted.value = false;
  reload();
};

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
const loadPrices = async (changes: BalanceChange[]) => {
  const { coingeckoID, coingeckoPlatform } = network.value;
  const mints = changes.flatMap(({ mint }) => mint ?? []);
  const market = new MarketData();
  (coingeckoID ? market.getTokenPrice(coingeckoID) : Promise.resolve(null))
    .catch(() => null)
    .then(price => (prices.value = { ...prices.value, '': price }));
  if (mints.length)
    market
      .getMarketInfoByContracts(mints, coingeckoPlatform)
      .catch(() => ({}) as Record<string, null>)
      .then(found => {
        const tokens = mints.map(mint => [
          mint,
          found[mint]?.current_price ?? null,
        ]);
        prices.value = { ...prices.value, ...Object.fromEntries(tokens) };
      });
};

const iconOf = ({ mint, icon }: BalanceChange) =>
  mint ? icon : network.value.icon;
const toFiat = (base: bigint, decimals: number, mint = ''): string =>
  formatWorth(worth(fromBase(base.toString(), decimals), prices.value[mint]));
const fiatOf = ({ change, decimals, mint }: BalanceChange) =>
  toFiat(change < 0n ? -change : change, decimals, mint);

const feeRows = computed<DetailRow[]>(() => {
  const fee = shown.value?.fee;
  const { decimals, currencyName } = network.value;
  return [
    {
      label: 'Network fee',
      value:
        fee === undefined
          ? "Couldn't be estimated"
          : `${formatFloatingPointValue(fromBase(fee.toString(), decimals)).value} ${currencyName}`,
      note: fee === undefined ? undefined : toFiat(fee, decimals),
    },
  ];
});
const notices = computed<Notice[]>(() => {
  if (!shown.value) return [];
  const { changes, unknownBecause, notices: found } = shown.value;
  if (changes) return found;
  return [
    {
      level: 'danger',
      text: `Couldn't work out what this transaction does. ${unknownBecause}. A site can make it look this way on purpose, to hide what you lose.`,
    },
    ...found,
  ];
});
const canSign = computed(
  () =>
    !!shown.value &&
    (!!shown.value.changes || isAccepted.value) &&
    !isProcessing.value &&
    !isBusy.value,
);

const approve = async () => {
  if (!canSign.value) return;
  if (isUnknown.value) return again();
  isProcessing.value = true;
  const { Resolve } = await windowPromise;
  trackSendEvents(SendEventType.SendAPIApprove, {
    network: network.value.name,
  });
  try {
    const result = await signRequest(shown.value!);
    trackSendEvents(SendEventType.SendAPIComplete, {
      network: network.value.name,
    });
    Resolve.value(result);
  } catch (e) {
    // Fork: the site was left waiting forever by some of these.
    trackSendEvents(SendEventType.SendAPIFailed, {
      network: network.value.name,
    });
    Resolve.value({ error: toProviderError(e) });
  }
};
/** The transaction's ID: the fee payer's signature. None yet when that is
 * another party who signs later. */
const getTransactionId = (tx: SolanaTransaction): string | null => {
  const signature =
    tx instanceof VersionedTransaction
      ? tx.signatures[0]
      : tx.signatures[0].signature;
  return signature?.some(byte => byte !== 0) ? bs58.encode(signature) : null;
};
const activityOf = (): Omit<Activity, 'transactionHash' | 'status'> => {
  const [moved] = shown.value?.changes ?? [];
  const from = network.value.displayAddress(account.value.address);
  const to = !moved ? from : (moved.mint ?? '11111111111111111111111111111111');
  return {
    from,
    to,
    isIncoming: from === to,
    network: network.value.name,
    timestamp: new Date().getTime(),
    token: {
      decimals: moved ? moved.decimals : network.value.decimals,
      icon: (moved && iconOf(moved)) || network.value.icon,
      name: moved ? moved.name : network.value.currencyNameLong,
      symbol: moved ? moved.symbol : network.value.currencyName,
      price: prices.value[moved?.mint ?? ''],
    },
    type: ActivityType.transaction,
    value: moved ? moved.change.toString().replace('-', '') : '0',
  };
};
const saveActivity = (activity: Activity) =>
  new ActivityState().addActivities([activity], {
    address: activity.from,
    network: network.value.name,
  });

/** Signs, sends if asked to, and returns what the site gets. */
const signRequest = async ({
  message,
  transaction,
}: Shown): Promise<InternalOnMessageResponse> => {
  const { Request, IfClosed } = await windowPromise;
  const [method, , sendOptions] = Request.value.params!;
  const signature = await TransactionSigner({
    account: account.value,
    network: network.value,
    transaction: Buffer.from(message),
  });
  transaction.addSignature(
    new PublicKey(network.value.displayAddress(account.value.address)),
    signature,
  );
  const isSending = method === 'sol_signAndSendTransaction';
  // Fork: when only signing, another party may sign after this wallet. A
  // versioned transaction is serialized without this check anyway.
  const signedTx =
    transaction instanceof VersionedTransaction
      ? transaction.serialize()
      : transaction.serialize({ requireAllSignatures: isSending });
  const transactionId = getTransactionId(transaction);
  if (!isSending) {
    if (transactionId)
      await saveActivity({
        ...activityOf(),
        transactionHash: transactionId,
        status: ActivityStatus.pending,
      }).catch(console.error);
    return { result: JSON.stringify(bufferToHex(signedTx)) };
  }
  if (!transactionId)
    throw new Error('Someone else has to sign this transaction first');
  const { web3 } = await getApi();
  const answer = {
    result: JSON.stringify(bufferToHex(bs58.decode(transactionId))),
  };
  const lastValidHeight = getLastValidHeight(transaction, web3);
  return new Promise((resolve, reject) => {
    const activity = activityOf();
    start(
      {
        hash: transactionId,
        broadcast: async mayBeOut => {
          IfClosed(answer);
          return broadcastSolana(
            web3,
            {
              raw: signedTx,
              signature: transactionId,
              // only a repeat needs it
              lastValidHeight: mayBeOut ? await lastValidHeight : Infinity,
              options: JSON.parse(sendOptions) as SendOptions,
            },
            mayBeOut,
          );
        },
      },
      activity,
      { address: activity.from, network: network.value.name },
      outcome => {
        if (outcome.kind === 'accepted') return resolve(answer);
        if (outcome.kind === 'refused')
          return reject(outcome.error ?? new Error(outcome.reason));
        // it stays open: the site hears of it when the user is done here
        isProcessing.value = false;
        leaveIt = () => resolve(answer);
        document
          .querySelector('.provider-verify-transaction__block')
          ?.scrollIntoView?.();
      },
    ).catch(reject);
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
@import '@/providers/common/ui/styles/verify-transaction.less';
.make-me-red {
  color: #f0580c !important;
}
.mint,
.no-changes {
  margin: 0;
  font-size: 12px;
  line-height: 16px;
  color: @secondaryLabel;
  overflow-wrap: anywhere;
}
.no-changes {
  margin-top: 8px;
  font-size: 14px;
  line-height: 20px;
}
.unknown {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  margin-bottom: 12px;

  label {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    line-height: 20px;
    color: @primaryLabel;
    cursor: pointer;
  }
}
.unknown button,
.data-toggle {
  border: 0;
  background: none;
  padding: 6px 0;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  color: @primaryText;
  cursor: pointer;
}
</style>
